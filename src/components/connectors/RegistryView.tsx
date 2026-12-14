import { memo, useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ExternalLink,
  Globe,
  KeyRound,
  Loader2,
  MousePointerClick,
  Plus,
  RefreshCw,
  Search,
  SearchX,
  ShieldAlert,
  Sparkles,
  WifiOff,
  X,
  Zap,
} from "lucide-react";
import { getLocale, t, useT } from "../../i18n";
import { veloxApi } from "../../lib/tauri";
import { errorText } from "../../lib/sharedMcp";
import {
  defaultInstallOption,
  formatRegistryDate,
  mergeRegistryPages,
  registryOptionLabel,
  safeExternalUrl,
} from "../../lib/connectors";
import type { RegistryInstallOption, RegistryServer } from "../../lib/connectorsTypes";
import { Badge, IconButton } from "../ui";
import { HubEmpty } from "./hubBits";
import { primaryButton, secondaryButton } from "./styles";

const DEBOUNCE_MS = 280;
const REGISTRY_GRID = "grid gap-3 grid-cols-[repeat(auto-fill,minmax(340px,1fr))]";

function OptionAuthHint({ opt }: { opt: RegistryInstallOption }) {
  if (opt.auth === "oauth") {
    return (
      <Badge outline icon={<MousePointerClick />}>
        {t("connectorsHub.setup.oneClick")}
      </Badge>
    );
  }
  if (opt.auth === "token" || opt.fields.some((f) => f.kind === "secret" && f.required)) {
    return (
      <Badge outline icon={<KeyRound />}>
        {t("connectorsHub.setup.token")}
      </Badge>
    );
  }
  return (
    <Badge outline icon={<Zap />}>
      {t("connectorsHub.setup.none")}
    </Badge>
  );
}

const RegistryCard = memo(function RegistryCard({
  server,
  onOpenCurated,
  onOpenAdded,
  onAddedNew,
}: {
  server: RegistryServer;
  onOpenCurated: (curatedId: string) => void;
  onOpenAdded: (addedId: string) => void;
  onAddedNew: (id: string) => Promise<void>;
}) {
  useT();
  const locale = getLocale();
  const [optionIdx, setOptionIdx] = useState(() => defaultInstallOption(server));
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const selected = optionIdx >= 0 ? server.options[optionIdx] : undefined;
  const repoHref = safeExternalUrl(server.repositoryUrl);
  const webHref = safeExternalUrl(server.websiteUrl);
  const linkHref = repoHref ?? webHref;
  const updated = formatRegistryDate(server.updatedAt, locale);

  const handleAdd = async () => {
    if (!selected || !selected.supported) return;
    setAdding(true);
    setAddError(null);
    try {
      const id = await veloxApi.addRegistryConnector(server.name, server.version, optionIdx);
      await onAddedNew(id);
    } catch (err) {
      setAddError(errorText(err));
    } finally {
      setAdding(false);
    }
  };

  return (
    <article className="flex flex-col gap-3 rounded-[var(--velox-radius-lg)] border border-[var(--velox-border-subtle)] bg-[var(--velox-elevated)] p-4 transition-[border-color,box-shadow] duration-[var(--velox-dur-base)] hover:border-[var(--velox-border-strong)] hover:shadow-[var(--velox-shadow-popover)]">
      {/* Header */}
      <div className="flex items-start justify-between gap-2 min-w-0">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <h4 className="text-[length:var(--velox-text-md)] font-semibold text-[var(--velox-ink)] truncate">
              {server.title || server.name}
            </h4>
            <Badge mono outline size="xs">
              v{server.version}
            </Badge>
            {server.curatedId && (
              <Badge tone="accent" size="xs" icon={<Sparkles />}>
                {t("connectorsHub.registry.inCatalog")}
              </Badge>
            )}
            {!server.curatedId && server.addedId && (
              <Badge tone="success" size="xs" icon={<Check />}>
                {t("connectorsHub.registry.added")}
              </Badge>
            )}
          </div>
          <div className="mt-0.5 flex items-center gap-2 min-w-0 text-[length:var(--velox-text-xs)] text-[var(--velox-ink-faint)]">
            <span className="font-mono truncate select-text">{server.name}</span>
            {updated && <span className="shrink-0">· {updated}</span>}
          </div>
        </div>
        {linkHref && (
          <a
            href={linkHref}
            target="_blank"
            rel="noopener noreferrer"
            title={linkHref}
            aria-label={repoHref ? t("connectorsHub.registry.repo") : t("connectorsHub.registry.website")}
            className="h-7 w-7 shrink-0 flex items-center justify-center rounded-[var(--velox-radius-md)] text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)] hover:bg-[var(--velox-hover)] transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        )}
      </div>

      {/* Description */}
      <p className="text-[length:var(--velox-text-sm)] leading-[1.45] text-[var(--velox-ink-muted)] line-clamp-2">
        {server.description}
      </p>

      {/* Install options */}
      {server.options.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            {server.options.map((opt, i) => {
              const active = i === optionIdx;
              return (
                <button
                  key={`${opt.kind}-${i}`}
                  type="button"
                  onClick={() => {
                    setOptionIdx(i);
                    setAddError(null);
                  }}
                  title={opt.supported ? opt.commandLine : (opt.unsupportedReason ?? t("connectorsHub.registry.unsupported"))}
                  className={`h-6 px-2 rounded-[var(--velox-radius-sm)] border text-[length:var(--velox-text-xs)] inline-flex items-center gap-1 transition-colors cursor-pointer ${
                    active
                      ? opt.supported
                        ? "border-[var(--velox-accent)] bg-[var(--velox-active)] text-[var(--velox-ink)] font-medium"
                        : "border-[var(--velox-warning-border)] bg-[var(--velox-warning-bg)] text-[var(--velox-warning-text)] font-medium"
                      : "border-[var(--velox-border-subtle)] bg-[var(--velox-canvas)] text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)] hover:border-[var(--velox-border)]"
                  } ${!opt.supported ? "opacity-75" : ""}`}
                >
                  <span>{registryOptionLabel(opt.kind)}</span>
                  {!opt.supported && <AlertTriangle className="w-3 h-3 text-[var(--velox-warning-text)]" />}
                </button>
              );
            })}
            {selected && (
              <span className="ml-auto">
                <OptionAuthHint opt={selected} />
              </span>
            )}
          </div>

          {selected && (
            <code
              title={selected.commandLine}
              className="block px-2.5 py-1.5 rounded-[var(--velox-radius-sm)] bg-[var(--velox-canvas)] border border-[var(--velox-border-subtle)] text-[length:var(--velox-text-xs)] font-mono text-[var(--velox-ink-secondary)] truncate select-text"
            >
              {selected.commandLine}
            </code>
          )}

          {selected && !selected.supported && (
            <p className="text-[length:var(--velox-text-xs)] text-[var(--velox-warning-text)] flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>{selected.unsupportedReason || t("connectorsHub.registry.unsupported")}</span>
            </p>
          )}
        </div>
      )}

      {addError && (
        <p className="text-[length:var(--velox-text-xs)] text-[var(--velox-danger-text)] break-words">{addError}</p>
      )}

      {/* Footer action */}
      <div className="mt-auto pt-1 flex items-center justify-between gap-2">
        <span className="text-[length:var(--velox-text-xs)] text-[var(--velox-ink-faint)] truncate">
          {selected && selected.fields.length > 0
            ? selected.fields.length === 1
              ? t("connectorsHub.registry.fieldsOne")
              : t("connectorsHub.registry.fieldsMany", { count: selected.fields.length })
            : ""}
        </span>
        {server.curatedId ? (
          <button
            type="button"
            onClick={() => onOpenCurated(server.curatedId!)}
            className={`${secondaryButton} h-7 px-3 border-[color-mix(in_srgb,var(--velox-accent)_38%,transparent)] text-[var(--velox-accent-soft)]`}
          >
            {t("connectorsHub.registry.openCatalog")}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        ) : server.addedId ? (
          <button type="button" onClick={() => onOpenAdded(server.addedId!)} className={`${secondaryButton} h-7 px-3`}>
            {t("connectorsHub.card.open")}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void handleAdd()}
            disabled={adding || !selected || !selected.supported}
            className={`${primaryButton} h-7 px-3`}
          >
            {adding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
            {adding ? t("connectorsHub.registry.adding") : t("connectorsHub.registry.add")}
          </button>
        )}
      </div>
    </article>
  );
});

const pulse = "animate-pulse motion-reduce:animate-none rounded bg-[var(--velox-tint)]";

function RegistrySkeleton() {
  return (
    <div aria-hidden="true" className="h-[208px] p-4 flex flex-col gap-3 rounded-[var(--velox-radius-lg)] border border-[var(--velox-border-subtle)] bg-[var(--velox-elevated)]">
      <div className="flex items-center gap-2">
        <div className={`${pulse} h-4 w-36`} />
        <div className={`${pulse} h-4 w-12`} />
      </div>
      <div className={`${pulse} h-2.5 w-44`} />
      <div className={`${pulse} h-3 w-full`} />
      <div className={`${pulse} h-3 w-4/5`} />
      <div className={`${pulse} h-7 w-full rounded-[var(--velox-radius-sm)]`} />
      <div className="mt-auto flex justify-end">
        <div className={`${pulse} h-7 w-20 rounded-[var(--velox-radius-md)]`} />
      </div>
    </div>
  );
}

/**
 * Official MCP Registry browser: debounced search, infinite scroll via `nextCursor`, install
 * option selector (npm/pypi/remote/docker), community warning, offline cache banner, and
 * one-click add (opens the new connector straight in Settings).
 */
export function RegistryView({
  initialQuery = "",
  onOpenCurated,
  onOpenAdded,
  onAddedNew,
}: {
  initialQuery?: string;
  onOpenCurated: (curatedId: string) => void;
  onOpenAdded: (addedId: string) => void;
  onAddedNew: (id: string) => Promise<void>;
}) {
  useT();
  const [query, setQuery] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery);
  const [servers, setServers] = useState<RegistryServer[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [source, setSource] = useState<"live" | "cache" | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const requestIdRef = useRef(0);
  const sentinelRef = useRef<HTMLDivElement>(null);

  // Sync if the user jumped here again from global search with a new query.
  useEffect(() => {
    setQuery(initialQuery);
    setDebouncedQuery(initialQuery);
  }, [initialQuery]);

  // Debounce user typing inside the Registry search bar.
  useEffect(() => {
    if (query === debouncedQuery) return;
    const id = setTimeout(() => setDebouncedQuery(query), DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [query, debouncedQuery]);

  // Fetch first page whenever debouncedQuery or reloadNonce changes.
  useEffect(() => {
    const reqId = ++requestIdRef.current;
    setLoading(true);
    setError(null);
    veloxApi
      .searchConnectorRegistry(debouncedQuery.trim(), null)
      .then((res) => {
        if (requestIdRef.current !== reqId) return;
        setServers(res.servers);
        setNextCursor(res.nextCursor);
        setSource(res.source);
      })
      .catch((err) => {
        if (requestIdRef.current !== reqId) return;
        setError(errorText(err));
      })
      .finally(() => {
        if (requestIdRef.current === reqId) setLoading(false);
      });
  }, [debouncedQuery, reloadNonce]);

  const loadMore = useCallback(async () => {
    if (!nextCursor || loading || loadingMore) return;
    const reqId = requestIdRef.current;
    setLoadingMore(true);
    try {
      const res = await veloxApi.searchConnectorRegistry(debouncedQuery.trim(), nextCursor);
      if (requestIdRef.current !== reqId) return;
      setServers((prev) => mergeRegistryPages(prev, res.servers));
      setNextCursor(res.nextCursor);
      setSource(res.source);
    } catch (err) {
      if (requestIdRef.current !== reqId) return;
      setError(errorText(err));
    } finally {
      if (requestIdRef.current === reqId) setLoadingMore(false);
    }
  }, [nextCursor, loading, loadingMore, debouncedQuery]);

  // Infinite scroll via IntersectionObserver (no timers).
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !nextCursor || loading || loadingMore || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadMore();
      },
      { rootMargin: "200px" },
    );
    io.observe(node);
    return () => io.disconnect();
  }, [nextCursor, loading, loadingMore, loadMore]);

  return (
    <section className="flex flex-col gap-4">
      <header className="flex items-end justify-between gap-4 flex-wrap">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-[length:var(--velox-text-lg)] font-semibold text-[var(--velox-ink)]">
            <Globe className="w-4 h-4 text-[var(--velox-accent-soft)] shrink-0" />
            {t("connectorsHub.nav.registry")}
          </h3>
          <p className="mt-0.5 text-[length:var(--velox-text-sm)] text-[var(--velox-ink-muted)]">
            {t("connectorsHub.registry.subtitle")}
          </p>
        </div>
        <label className="flex items-center gap-2 h-8 w-full sm:w-[320px] pl-2.5 pr-1 rounded-[var(--velox-radius-md)] border border-[var(--velox-border)] bg-[var(--velox-canvas)] focus-within:border-[var(--velox-accent)] transition-colors">
          <Search className="w-3.5 h-3.5 shrink-0 text-[var(--velox-ink-faint)]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("connectorsHub.registry.searchPlaceholder")}
            aria-label={t("connectorsHub.registry.searchPlaceholder")}
            spellCheck={false}
            className="flex-1 min-w-0 bg-transparent outline-none focus-visible:outline-none text-[length:var(--velox-text-sm)] text-[var(--velox-ink)] placeholder:text-[var(--velox-ink-faint)]"
          />
          {query && (
            <IconButton label={t("connectorsHub.search.clear")} size="sm" onClick={() => setQuery("")}>
              <X className="w-3.5 h-3.5" />
            </IconButton>
          )}
        </label>
      </header>

      {/* Community warning */}
      <div className="flex items-start gap-2.5 rounded-[var(--velox-radius-md)] border border-[var(--velox-warning-border)] bg-[var(--velox-warning-bg)] px-3.5 py-2.5 text-[length:var(--velox-text-sm)] text-[var(--velox-ink-secondary)]">
        <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-[var(--velox-warning-text)]" />
        <span>{t("connectorsHub.registry.communityWarning")}</span>
      </div>

      {/* Offline / cache indicator */}
      {source === "cache" && (
        <div
          role="status"
          className="flex items-center gap-2.5 rounded-[var(--velox-radius-md)] border border-[var(--velox-info-border)] bg-[var(--velox-info-bg)] px-3.5 py-2 text-[length:var(--velox-text-sm)] text-[var(--velox-ink-secondary)]"
        >
          <WifiOff className="w-4 h-4 shrink-0 text-[var(--velox-info-text)]" />
          <span className="flex-1 min-w-0">{t("connectorsHub.registry.offlineNotice")}</span>
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className={`${secondaryButton} h-7 px-2.5`}
          >
            <RefreshCw className="w-3 h-3" />
            {t("connectorsHub.retry")}
          </button>
        </div>
      )}

      {/* Main body */}
      {loading ? (
        <div className={REGISTRY_GRID} aria-busy="true">
          {Array.from({ length: 6 }, (_, i) => (
            <RegistrySkeleton key={i} />
          ))}
        </div>
      ) : error && servers.length === 0 ? (
        <HubEmpty icon={AlertTriangle} title={t("connectorsHub.registry.loadError", { error })}>
          <button type="button" onClick={() => setReloadNonce((n) => n + 1)} className={secondaryButton}>
            {t("connectorsHub.retry")}
          </button>
        </HubEmpty>
      ) : servers.length === 0 ? (
        <HubEmpty
          icon={SearchX}
          title={
            debouncedQuery.trim()
              ? t("connectorsHub.registry.emptySearch", { query: debouncedQuery.trim() })
              : t("connectorsHub.registry.empty")
          }
          hint={t("connectorsHub.registry.emptyHint")}
        >
          {query && (
            <button type="button" onClick={() => setQuery("")} className={secondaryButton}>
              {t("connectorsHub.search.clear")}
            </button>
          )}
        </HubEmpty>
      ) : (
        <>
          <div className={REGISTRY_GRID}>
            {servers.map((server) => (
              <RegistryCard
                key={server.name}
                server={server}
                onOpenCurated={onOpenCurated}
                onOpenAdded={onOpenAdded}
                onAddedNew={onAddedNew}
              />
            ))}
          </div>

          {error && (
            <p className="text-[length:var(--velox-text-sm)] text-[var(--velox-danger-text)] text-center">{error}</p>
          )}

          {nextCursor && (
            <div ref={sentinelRef} className="flex justify-center py-3">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void loadMore()}
                className={secondaryButton}
              >
                {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {loadingMore ? t("connectorsHub.registry.loadingMore") : t("connectorsHub.registry.loadMore")}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
