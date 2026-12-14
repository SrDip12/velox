import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Download,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Info,
  Loader2,
  Lock,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { getLocale, t, useT } from "../../../i18n";
import { localized, safeExternalUrl } from "../../../lib/connectors";
import { errorText } from "../../../lib/sharedMcp";
import { getSkillsApi } from "../../../lib/skillsApi";
import type {
  SkillContent,
  SkillInfo,
  SkillsOverview,
  SkillTarget,
  SkillTargetResult,
} from "../../../lib/skillsTypes";
import { Badge, IconButton } from "../../ui";
import { HubEmpty } from "../hubBits";
import { dangerButton, primaryButton, secondaryButton } from "../styles";
import {
  SkillAuthorLine,
  SkillOriginBadge,
  SkillStatusBadge,
  SkillTile,
  skillCategoryLabel,
  skillTargetLabel,
} from "./SkillBits";
import { SkillMarkdown } from "./SkillMarkdown";
import { defaultSkillTargets, formatBytes } from "./skillsHelpers";

interface SkillNotice {
  tone: "ok" | "warning" | "error";
  lines: string[];
}

function summarizeTargetFailures(
  results: readonly SkillTargetResult[],
  targets: readonly SkillTarget[],
): string[] {
  return results
    .filter((r) => !r.ok)
    .map((r) => {
      const target = targets.find((tg) => tg.id === r.target);
      return t("connectors.result.targetFailed", {
        target: target ? skillTargetLabel(target) : r.target,
        error: r.error ?? "",
      });
    });
}

/**
 * In-hub detail view for one Skill: header with origin & actions, live per-agent checkboxes
 * (`setSkillTargets`), manual-skill protection notice, and formatted `SKILL.md` viewer.
 */
export function SkillDetailView({
  skill,
  targets,
  onClose,
  onOverview,
  onRemoved,
}: {
  skill: SkillInfo;
  targets: readonly SkillTarget[];
  onClose: () => void;
  onOverview: (next: SkillsOverview) => void;
  onRemoved: () => void;
}) {
  useT();
  const locale = getLocale();
  const [chosen, setChosen] = useState<string[]>(() => defaultSkillTargets(skill, targets));
  const [busy, setBusy] = useState<null | "install" | "targets" | "remove">(null);
  const [notice, setNotice] = useState<SkillNotice | null>(null);

  const [content, setContent] = useState<SkillContent | null>(null);
  const [contentLoading, setContentLoading] = useState(true);
  const [contentError, setContentError] = useState<string | null>(null);

  // Sync checked agents whenever the underlying skill record updates (e.g. after install/toggle).
  useEffect(() => {
    setChosen(defaultSkillTargets(skill, targets));
  }, [skill.id, skill.installed, skill.installedIn, targets]);

  const loadContent = useCallback(async () => {
    setContentLoading(true);
    setContentError(null);
    try {
      setContent(await getSkillsApi().readSkillContent(skill.id));
    } catch (err) {
      setContentError(errorText(err));
    } finally {
      setContentLoading(false);
    }
  }, [skill.id]);

  useEffect(() => {
    void loadContent();
  }, [loadContent]);

  const sourceHref = safeExternalUrl(skill.sourceUrl);
  const isManual = !skill.removable && skill.installed;

  const handleInstall = async () => {
    setBusy("install");
    setNotice(null);
    try {
      const res = await getSkillsApi().installCatalogSkill(skill.id, chosen);
      onOverview(res.overview);
      const failures = summarizeTargetFailures(res.targets, targets);
      setNotice({
        tone: failures.length > 0 ? "warning" : "ok",
        lines: [t("skillsHub.detail.installedNotice", { count: res.targets.filter((r) => r.ok).length }), ...failures],
      });
    } catch (err) {
      setNotice({ tone: "error", lines: [errorText(err)] });
    } finally {
      setBusy(null);
    }
  };

  const handleToggleTarget = async (targetId: string) => {
    if (!skill.managed && skill.installed) return; // Manual discovered skills are read-only.
    const next = chosen.includes(targetId)
      ? chosen.filter((id) => id !== targetId)
      : [...chosen, targetId];
    setChosen(next);

    // Before installation, checkboxes just customize the initial target set.
    if (!skill.installed) return;

    setBusy("targets");
    setNotice(null);
    try {
      const res = await getSkillsApi().setSkillTargets(skill.id, next);
      onOverview(res.overview);
      const failures = summarizeTargetFailures(res.targets, targets);
      if (failures.length > 0) {
        setNotice({
          tone: "warning",
          lines: [t("skillsHub.detail.targetsPartial"), ...failures],
        });
      }
    } catch (err) {
      setChosen(defaultSkillTargets(skill, targets));
      setNotice({ tone: "error", lines: [errorText(err)] });
    } finally {
      setBusy(null);
    }
  };

  const handleRemove = async () => {
    if (!skill.removable) return;
    setBusy("remove");
    setNotice(null);
    try {
      const next = await getSkillsApi().removeSkill(skill.id);
      onOverview(next);
      // Catalog skills stay visible (now uninstalled); github/local skills disappear from the list.
      if (next.skills.some((s) => s.id === skill.id)) {
        setNotice({ tone: "ok", lines: [t("skillsHub.detail.removedNotice")] });
      } else {
        onRemoved();
      }
    } catch (err) {
      setNotice({ tone: "error", lines: [errorText(err)] });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="absolute inset-0 z-[var(--velox-z-raised)] bg-[var(--velox-modal-bg)] flex flex-col animate-velox-fade-in">
      {/* Detail header */}
      <header className="shrink-0 px-6 pt-4 pb-3 border-b border-[var(--velox-border-subtle)] flex items-center gap-3.5 flex-wrap">
        <IconButton label={t("skillsHub.detail.back")} onClick={onClose} className="-ml-1.5">
          <ArrowLeft className="w-4 h-4" />
        </IconButton>

        <SkillTile skill={skill} size={48} />

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-[length:var(--velox-text-lg)] font-semibold text-[var(--velox-ink)] truncate">
              {skill.name}
            </h3>
            <SkillStatusBadge skill={skill} />
            {skill.origin !== "discovered" && <SkillOriginBadge origin={skill.origin} />}
            <Badge outline>{skillCategoryLabel(skill.category)}</Badge>
          </div>
          <SkillAuthorLine skill={skill} className="mt-1" />
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {sourceHref && (
            <a
              href={sourceHref}
              target="_blank"
              rel="noopener noreferrer"
              title={sourceHref}
              className={secondaryButton}
            >
              <ExternalLink className="w-3.5 h-3.5" />
              {t("skillsHub.detail.source")}
            </a>
          )}
          {!skill.installed ? (
            <button
              type="button"
              onClick={() => void handleInstall()}
              disabled={busy !== null || chosen.length === 0}
              className={primaryButton}
            >
              {busy === "install" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              {busy === "install" ? t("skillsHub.installing") : t("skillsHub.card.install")}
            </button>
          ) : skill.removable ? (
            <button
              type="button"
              onClick={() => void handleRemove()}
              disabled={busy !== null}
              className={dangerButton}
            >
              {busy === "remove" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
              {busy === "remove" ? t("skillsHub.detail.removing") : t("skillsHub.detail.uninstall")}
            </button>
          ) : (
            <span
              title={t("skillsHub.detail.manualProtected")}
              className="h-8 px-3 inline-flex items-center gap-1.5 rounded-[var(--velox-radius-md)] border border-[var(--velox-warning-border)] bg-[var(--velox-warning-bg)] text-[length:var(--velox-text-xs)] font-medium text-[var(--velox-warning-text)] select-none"
            >
              <Lock className="w-3.5 h-3.5" />
              {t("skillsHub.detail.notRemovable")}
            </span>
          )}
        </div>
      </header>

      {/* Notice banner */}
      {notice && (
        <div
          role="status"
          className={`shrink-0 mx-6 mt-4 flex items-start gap-2.5 text-[length:var(--velox-text-sm)] rounded-[var(--velox-radius-md)] border px-3.5 py-2.5 animate-velox-fade-in ${
            notice.tone === "ok"
              ? "border-[var(--velox-success-border)] bg-[var(--velox-success-bg)] text-[var(--velox-success-text)]"
              : notice.tone === "warning"
                ? "border-[var(--velox-warning-border)] bg-[var(--velox-warning-bg)] text-[var(--velox-warning-text)]"
                : "border-[var(--velox-danger-border)] bg-[var(--velox-danger-bg)] text-[var(--velox-danger-text)]"
          }`}
        >
          {notice.tone === "ok" ? (
            <Check className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <div className="flex-1 flex flex-col gap-0.5 min-w-0 break-words">
            {notice.lines.map((line, i) => (
              <span key={i}>{line}</span>
            ))}
          </div>
          <IconButton label={t("common.close")} size="sm" onClick={() => setNotice(null)} className="-mr-1 -mt-0.5">
            <X className="w-3.5 h-3.5" />
          </IconButton>
        </div>
      )}

      {/* Scrollable body */}
      <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5">
        <div className="max-w-[920px] flex flex-col gap-5">
          {/* Manual skill protection callout */}
          {isManual && (
            <div className="flex items-start gap-2.5 rounded-[var(--velox-radius-md)] border border-[var(--velox-warning-border)] bg-[var(--velox-warning-bg)] px-3.5 py-2.5 text-[length:var(--velox-text-sm)] text-[var(--velox-ink-secondary)]">
              <Info className="w-4 h-4 shrink-0 mt-0.5 text-[var(--velox-warning-text)]" />
              <div className="min-w-0 flex-1 flex flex-col gap-1">
                <span>{t("skillsHub.detail.manualProtected")}</span>
                {skill.sourcePath && (
                  <code className="text-[length:var(--velox-text-xs)] font-mono text-[var(--velox-ink-muted)] break-all select-text">
                    {skill.sourcePath}
                  </code>
                )}
              </div>
            </div>
          )}

          {/* Description + metadata strip */}
          <section className="flex flex-col gap-2.5">
            <p className="text-[length:var(--velox-text-md)] leading-relaxed text-[var(--velox-ink-secondary)]">
              {localized(skill.description, locale)}
            </p>
            <div className="flex items-center gap-2 flex-wrap">
              {skill.installed && skill.fileCount > 0 && (
                <Badge outline icon={<HardDrive />}>
                  {skill.fileCount === 1
                    ? t("skillsHub.detail.fileAndSizeOne", { size: formatBytes(skill.sizeBytes) })
                    : t("skillsHub.detail.filesAndSize", {
                        count: skill.fileCount,
                        size: formatBytes(skill.sizeBytes),
                      })}
                </Badge>
              )}
              {skill.sourcePath && !isManual && (
                <Badge outline mono icon={<FolderOpen />} title={skill.sourcePath} maxWidth="360px">
                  {skill.sourcePath}
                </Badge>
              )}
              {skill.tags.map((tag) => (
                <Badge key={tag} outline icon={<Tag />}>
                  {tag}
                </Badge>
              ))}
            </div>
          </section>

          {/* Active agents section */}
          <section className="rounded-[var(--velox-radius-lg)] border border-[var(--velox-border-subtle)] bg-[var(--velox-elevated)] p-4 flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[length:var(--velox-text-sm)] font-medium text-[var(--velox-ink-secondary)]">
                {t("skillsHub.detail.agentsHeading")}
              </span>
              {busy === "targets" && (
                <span className="inline-flex items-center gap-1.5 text-[length:var(--velox-text-xs)] text-[var(--velox-ink-muted)]">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  {t("skillsHub.detail.syncingAgents")}
                </span>
              )}
            </div>
            {targets.length === 0 ? (
              <p className="text-[length:var(--velox-text-sm)] text-[var(--velox-ink-muted)]">
                {t("connectors.noAgents")}
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {targets.map((target) => {
                  const on = chosen.includes(target.id);
                  const locked = isManual;
                  return (
                    <label
                      key={target.id}
                      title={target.skillsDir}
                      className={`h-8 px-2.5 rounded-[var(--velox-radius-md)] border text-[length:var(--velox-text-sm)] inline-flex items-center gap-2 transition-colors ${
                        locked ? "cursor-default opacity-80" : "cursor-pointer"
                      } ${
                        on
                          ? "border-[var(--velox-accent)] bg-[var(--velox-tint)] text-[var(--velox-ink)]"
                          : "border-[var(--velox-border)] text-[var(--velox-ink-muted)] hover:bg-[var(--velox-hover)]"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={on}
                        disabled={locked || busy !== null}
                        onChange={() => void handleToggleTarget(target.id)}
                        className="accent-[var(--velox-accent)]"
                      />
                      <span>{skillTargetLabel(target)}</span>
                    </label>
                  );
                })}
              </div>
            )}
            <p className="text-[length:var(--velox-text-xs)] text-[var(--velox-ink-faint)]">
              {isManual
                ? t("skillsHub.detail.agentsManualHint")
                : skill.installed
                  ? t("skillsHub.detail.agentsLiveHint")
                  : t("skillsHub.detail.agentsPreInstallHint")}
            </p>
          </section>

          {/* SKILL.md Viewer */}
          {contentLoading ? (
            <div
              aria-busy="true"
              className="h-[240px] rounded-[var(--velox-radius-lg)] border border-[var(--velox-border-subtle)] bg-[var(--velox-elevated)] p-4 flex flex-col gap-3 animate-pulse motion-reduce:animate-none"
            >
              <div className="h-4 w-32 rounded bg-[var(--velox-tint)]" />
              <div className="h-3 w-full rounded bg-[var(--velox-tint)]" />
              <div className="h-3 w-5/6 rounded bg-[var(--velox-tint)]" />
              <div className="h-3 w-2/3 rounded bg-[var(--velox-tint)]" />
            </div>
          ) : contentError ? (
            <HubEmpty icon={AlertTriangle} title={t("skillsHub.viewer.loadError", { error: contentError })}>
              <button type="button" onClick={() => void loadContent()} className={secondaryButton}>
                {t("connectorsHub.retry")}
              </button>
            </HubEmpty>
          ) : content ? (
            <SkillMarkdown content={content} />
          ) : null}
        </div>
      </div>
    </div>
  );
}
