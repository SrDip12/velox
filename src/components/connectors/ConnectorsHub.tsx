import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { AlertTriangle, Plug, Search, X } from "lucide-react";
import { getLocale, t, useT } from "../../i18n";
import { veloxApi } from "../../lib/tauri";
import { errorText } from "../../lib/sharedMcp";
import {
  advancePackRun,
  applyRuntimeEvent,
  extraRegistryCount,
  isHubSearchShortcut,
  nextCardIndex,
  searchConnectors,
  startPackRun,
  type DetailTab,
  type PackRun,
} from "../../lib/connectors";
import type { ConnectorPack, ConnectorsOverview } from "../../lib/connectorsTypes";
import { getSkillsApi } from "../../lib/skillsApi";
import type { SkillsOverview } from "../../lib/skillsTypes";
import { IconButton, ModalShell } from "../ui";
import { publishConnectors } from "./attentionStore";
import { ConnectorDetail } from "./ConnectorDetail";
import { CustomConnectorForm } from "./CustomConnectorForm";
import { categoryLabel } from "./hubBits";
import type { OpenConnector, OpenIntent } from "./HubCards";
import { HubNav, type HubSection } from "./HubNav";
import { PackRunBar } from "./HubPacks";
import {
  CategoryView,
  ConnectedView,
  DiscoverView,
  LoadErrorView,
  LoadingView,
  SearchView,
  type RegistrySearchHint,
} from "./HubViews";
import { ImportFromClaude } from "./ImportFromClaude";
import { RegistryView } from "./RegistryView";
import { InstallSkillDialog, type InstallSkillMode } from "./skills/InstallSkillDialog";
import { SkillDetailView } from "./skills/SkillDetailView";
import { skillCounts } from "./skills/skillsHelpers";
import { SkillsView } from "./skills/SkillsView";

const ARROWS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);
const NO_PACKS: ConnectorPack[] = [];

function inTextField(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable;
}

/**
 * The Connectors hub: a near full-screen window with a section sidebar (Discover, Connected,
 * categories, MCP Registry), an always-visible search, and the setup screen of one connector
 * on top of the content area. Escape steps back one layer at a time.
 */
export function ConnectorsHub({ onClose }: { onClose: () => void }) {
  useT();
  const [overview, setOverview] = useState<ConnectorsOverview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [skillsOverview, setSkillsOverview] = useState<SkillsOverview | null>(null);
  const [skillsError, setSkillsError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [registryInitialQuery, setRegistryInitialQuery] = useState("");
  const [registryHint, setRegistryHint] = useState<RegistrySearchHint | null>(null);
  const [section, setSection] = useState<HubSection>({ kind: "discover" });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedSkillId, setSelectedSkillId] = useState<string | null>(null);
  const [skillInstallMode, setSkillInstallMode] = useState<InstallSkillMode | null>(null);
  const [openIntent, setOpenIntent] = useState<OpenIntent>("open");
  const [forcedTab, setForcedTab] = useState<DetailTab | undefined>(undefined);
  const [overlay, setOverlay] = useState<"custom" | "import" | null>(null);
  const [run, setRun] = useState<PackRun | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    setLoadError(null);
    try {
      setOverview(await veloxApi.listConnectors());
    } catch (err) {
      setLoadError(errorText(err));
    }
  }, []);

  const refreshSkills = useCallback(async () => {
    setSkillsError(null);
    try {
      setSkillsOverview(await getSkillsApi().listSkills());
    } catch (err) {
      setSkillsError(errorText(err));
    }
  }, []);

  useEffect(() => {
    void refresh();
    void refreshSkills();
    // After ModalShell has moved focus into the card.
    const id = requestAnimationFrame(() => searchRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [refresh, refreshSkills]);

  // Keeps the title-bar attention dot in sync with what the hub just learned.
  useEffect(() => {
    if (overview) publishConnectors(overview.connectors);
  }, [overview]);

  // Live runtime updates without reloading the entire connector catalog.
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | null = null;
    void veloxApi
      .onConnectorRuntime((ev) => {
        if (!active) return;
        setOverview((prev) => (prev ? applyRuntimeEvent(prev, ev) : prev));
      })
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      })
      .catch(() => {
        // Older backends do not emit live runtime events.
      });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  // Debounced MCP Registry peek while searching connectors globally, for "N more results in MCP Registry ->".
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed || section.kind === "skills") {
      setRegistryHint(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      veloxApi
        .searchConnectorRegistry(trimmed, null)
        .then((res) => {
          if (!cancelled) setRegistryHint(extraRegistryCount(res));
        })
        .catch(() => {
          if (!cancelled) setRegistryHint(null);
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  const closeDetail = useCallback(() => {
    setSelectedId(null);
    setSelectedSkillId(null);
    setForcedTab(undefined);
    setRun(null);
  }, []);

  // Escape: detail screen (and pack run) → custom/import/install-skill → search text → the hub.
  // "/" and Ctrl+F focus the search while browsing.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (selectedId || selectedSkillId) closeDetail();
        else if (overlay) setOverlay(null);
        else if (skillInstallMode) setSkillInstallMode(null);
        else if (query) {
          setQuery("");
          searchRef.current?.focus();
        } else onClose();
        return;
      }
      if (!selectedId && !selectedSkillId && !overlay && !skillInstallMode && isHubSearchShortcut(e, inTextField(e.target))) {
        e.preventDefault();
        e.stopPropagation();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [selectedId, selectedSkillId, overlay, skillInstallMode, query, onClose, closeDetail]);

  // New section or new search: start from the top.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [section, query]);

  const openConnector = useCallback<OpenConnector>((id, intent) => {
    setOverlay(null);
    setSkillInstallMode(null);
    setSelectedSkillId(null);
    setForcedTab(undefined);
    setOpenIntent(intent);
    setSelectedId(id);
  }, []);

  const openSkill = useCallback((id: string) => {
    setOverlay(null);
    setSkillInstallMode(null);
    setSelectedId(null);
    setForcedTab(undefined);
    setRun(null);
    setSelectedSkillId(id);
  }, []);

  const goSection = useCallback((s: HubSection) => {
    setSection(s);
    setQuery("");
    if (s.kind !== "registry") setRegistryInitialQuery("");
    setOverlay(null);
    setSkillInstallMode(null);
    setSelectedId(null);
    setSelectedSkillId(null);
    setForcedTab(undefined);
    setRun(null);
  }, []);

  const jumpToRegistrySearch = useCallback((term: string) => {
    setRegistryInitialQuery(term.trim());
    setSection({ kind: "registry" });
    setQuery("");
    setOverlay(null);
    setSkillInstallMode(null);
    setSelectedId(null);
    setSelectedSkillId(null);
    setForcedTab(undefined);
    setRun(null);
  }, []);

  const startPack = useCallback(
    (pack: ConnectorPack) => {
      if (!overview) return;
      const next = startPackRun(pack, overview.connectors);
      if (!next) return;
      setOverlay(null);
      setRun(next);
      setOpenIntent("connect");
      setSelectedId(next.queue[0]);
    },
    [overview],
  );

  const nextInRun = useCallback(() => {
    if (!run) return;
    const next = advancePackRun(run);
    setRun(next);
    setOpenIntent("connect");
    setSelectedId(next ? next.queue[next.index] : null);
  }, [run]);

  // A new custom, imported or registry connector opens straight in its setup screen.
  const openNew = useCallback(
    async (id: string, tab?: DetailTab) => {
      await refresh();
      setOverlay(null);
      setQuery("");
      setOpenIntent("connect");
      setForcedTab(tab);
      setSelectedId(id);
    },
    [refresh],
  );

  const onSearch = (value: string) => {
    setQuery(value);
    // Typing a search leaves whatever screen was on top of the results.
    if (selectedId || selectedSkillId || overlay || skillInstallMode) {
      closeDetail();
      setOverlay(null);
      setSkillInstallMode(null);
    }
  };

  // Arrow keys move between cards by geometry (rows wrap differently at each width).
  const onGridKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!ARROWS.has(e.key)) return;
    const target = e.target as HTMLElement;
    if (!target.matches("[data-hub-card]") || !scrollRef.current) return;
    const cards = [...scrollRef.current.querySelectorAll<HTMLElement>("[data-hub-card]")];
    const current = cards.indexOf(target);
    const rects = cards.map((c) => (c.closest("article") ?? c).getBoundingClientRect());
    const next = nextCardIndex(rects, current, e.key as Parameters<typeof nextCardIndex>[2]);
    if (next === current) return;
    e.preventDefault();
    cards[next].focus({ preventScroll: true });
    (cards[next].closest("article") ?? cards[next]).scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  const connectors = overview?.connectors ?? null;
  const packs = overview?.packs ?? NO_PACKS;
  const locale = getLocale();
  const inSkills = section.kind === "skills";
  const skillsInstalledCount = useMemo(
    () => (skillsOverview ? skillCounts(skillsOverview.skills).installed : null),
    [skillsOverview],
  );
  const results = useMemo(
    () => (!inSkills && connectors && query.trim() ? searchConnectors(connectors, query, categoryLabel) : null),
    [inSkills, connectors, query, locale],
  );
  const selected = connectors?.find((c) => c.id === selectedId) ?? null;
  const selectedSkill = skillsOverview?.skills.find((s) => s.id === selectedSkillId) ?? null;
  const runPack = run ? packs.find((p) => p.id === run.packId) : undefined;

  let content;
  if (inSkills)
    content = (
      <SkillsView
        overview={skillsOverview}
        loadError={skillsError}
        query={query}
        onRetry={() => void refreshSkills()}
        onOverview={setSkillsOverview}
        onOpenSkill={openSkill}
        onInstallMode={(mode) => {
          closeDetail();
          setOverlay(null);
          setSkillInstallMode(mode);
        }}
        onClearSearch={() => onSearch("")}
      />
    );
  else if (loadError) content = <LoadErrorView error={loadError} onRetry={() => void refresh()} />;
  else if (!connectors) content = <LoadingView />;
  else if (results)
    content = (
      <SearchView
        query={query}
        results={results}
        registryHint={registryHint}
        onOpen={openConnector}
        onClear={() => onSearch("")}
        onCustom={() => setOverlay("custom")}
        onOpenRegistry={() => jumpToRegistrySearch(query)}
      />
    );
  else if (section.kind === "discover")
    content = <DiscoverView connectors={connectors} packs={packs} onOpen={openConnector} onStartPack={startPack} />;
  else if (section.kind === "connected")
    content = <ConnectedView connectors={connectors} onOpen={openConnector} onDiscover={() => goSection({ kind: "discover" })} />;
  else if (section.kind === "category")
    content = <CategoryView category={section.category} connectors={connectors} onOpen={openConnector} />;
  else
    content = (
      <RegistryView
        initialQuery={registryInitialQuery}
        onOpenCurated={(id) => openConnector(id, "open")}
        onOpenAdded={(id) => openConnector(id, "open")}
        onAddedNew={(id) => openNew(id, "settings")}
      />
    );

  const searchPlaceholder = inSkills
    ? skillsOverview
      ? t("skillsHub.search", { count: skillsOverview.skills.length })
      : t("skillsHub.searchFallback")
    : connectors
      ? t("connectorsHub.search", { count: connectors.length })
      : t("connectors.search");

  const searchField = (
    <label className="flex items-center gap-2 h-8 w-[clamp(220px,30vw,420px)] pl-2.5 pr-1 rounded-[var(--velox-radius-md)] border border-[var(--velox-border)] bg-[var(--velox-canvas)] focus-within:border-[var(--velox-accent)] transition-colors duration-[var(--velox-dur-fast)]">
      <Search className="w-3.5 h-3.5 shrink-0 text-[var(--velox-ink-faint)]" />
      <input
        ref={searchRef}
        value={query}
        onChange={(e) => onSearch(e.target.value)}
        placeholder={searchPlaceholder}
        aria-label={inSkills ? t("skillsHub.searchFallback") : t("connectors.search")}
        spellCheck={false}
        className="flex-1 min-w-0 bg-transparent outline-none focus-visible:outline-none text-[length:var(--velox-text-md)] text-[var(--velox-ink)] placeholder:text-[var(--velox-ink-faint)]"
      />
      {query ? (
        <IconButton label={t("connectorsHub.search.clear")} size="sm" onClick={() => onSearch("")}>
          <X className="w-3.5 h-3.5" />
        </IconButton>
      ) : (
        <kbd className="velox-kbd mr-1" title={t("connectorsHub.search.hint")}>
          /
        </kbd>
      )}
    </label>
  );

  return (
    <ModalShell
      open
      onClose={onClose}
      closeOnEscape={false}
      title={t("connectors.title")}
      subtitle={t("connectors.subtitle")}
      icon={<Plug />}
      headerActions={searchField}
      width="xl"
      padded={false}
      className="max-w-[min(1560px,calc(100vw-32px))]! h-[min(1000px,calc(100vh-32px))] max-h-[calc(100vh-32px)]!"
      bodyClassName="overflow-hidden! flex"
    >
      <HubNav
        connectors={connectors}
        skillsInstalledCount={skillsInstalledCount}
        section={section}
        searching={!!results}
        onSection={goSection}
        onCustom={() => {
          closeDetail();
          setSkillInstallMode(null);
          setOverlay("custom");
        }}
        onImport={() => {
          closeDetail();
          setSkillInstallMode(null);
          setOverlay("import");
        }}
      />
      <main className="relative flex-1 min-w-0 flex flex-col">
        {run && connectors && selected && (
          <PackRunBar run={run} pack={runPack} connectors={connectors} onNext={nextInRun} onStop={closeDetail} />
        )}
        <div className="relative flex-1 min-h-0">
          <div ref={scrollRef} onKeyDown={onGridKeyDown} className="absolute inset-0 overflow-y-auto px-6 py-5">
            {overview && overview.targets.length === 0 && (
              <p className="mb-5 flex gap-2 text-[length:var(--velox-text-sm)] rounded-[var(--velox-radius-md)] border border-[var(--velox-warning-border)] bg-[var(--velox-warning-bg)] px-3 py-2 text-[var(--velox-ink-secondary)]">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-px text-[var(--velox-warning-text)]" />
                {t("connectors.noAgents")}
              </p>
            )}
            {content}
          </div>
          {overlay === "custom" && !selected && !selectedSkill && (
            <CustomConnectorForm onClose={() => setOverlay(null)} onCreated={(id) => void openNew(id)} />
          )}
          {overlay === "import" && !selected && !selectedSkill && (
            <ImportFromClaude onClose={() => setOverlay(null)} onImported={(id) => void openNew(id)} />
          )}
          {skillInstallMode && !selected && !selectedSkill && skillsOverview && (
            <InstallSkillDialog
              key={skillInstallMode}
              initialMode={skillInstallMode}
              targets={skillsOverview.targets}
              onClose={() => setSkillInstallMode(null)}
              onInstalled={(skillId, nextOverview) => {
                setSkillsOverview(nextOverview);
                setSkillInstallMode(null);
                setSelectedSkillId(skillId);
              }}
            />
          )}
          {selected && overview && (
            <ConnectorDetail
              key={selected.id}
              connector={selected}
              targets={overview.targets}
              intent={openIntent}
              initialTab={forcedTab}
              onClose={closeDetail}
              onOverview={setOverview}
              onRemoved={closeDetail}
            />
          )}
          {selectedSkill && skillsOverview && (
            <SkillDetailView
              key={selectedSkill.id}
              skill={selectedSkill}
              targets={skillsOverview.targets}
              onClose={closeDetail}
              onOverview={setSkillsOverview}
              onRemoved={closeDetail}
            />
          )}
        </div>
      </main>
    </ModalShell>
  );
}
