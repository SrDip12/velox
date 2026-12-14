import { useMemo, useState } from "react";
import { AlertTriangle, ArrowLeft, Check, FolderGit2, FolderOpen, Loader2 } from "lucide-react";
import { t, useT } from "../../../i18n";
import { veloxApi } from "../../../lib/tauri";
import { errorText } from "../../../lib/sharedMcp";
import { getSkillsApi } from "../../../lib/skillsApi";
import { parseGithubSkillUrl, type SkillsOverview, type SkillTarget } from "../../../lib/skillsTypes";
import { Badge, IconButton } from "../../ui";
import { inputClass, primaryButton, secondaryButton } from "../styles";
import { skillTargetLabel } from "./SkillBits";

export type InstallSkillMode = "github" | "folder";

/**
 * In-hub overlay to install a skill from a GitHub URL (with live `parseGithubSkillUrl` validation)
 * or from a local folder (`veloxApi.pickDirectory` + manual path input).
 */
export function InstallSkillDialog({
  initialMode,
  targets,
  onClose,
  onInstalled,
}: {
  initialMode: InstallSkillMode;
  targets: readonly SkillTarget[];
  onClose: () => void;
  onInstalled: (skillId: string, overview: SkillsOverview) => void;
}) {
  useT();
  const [mode, setMode] = useState<InstallSkillMode>(initialMode);
  const [url, setUrl] = useState("");
  const [folderPath, setFolderPath] = useState("");
  const [chosen, setChosen] = useState<string[]>(() => targets.map((tg) => tg.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsedGithub = useMemo(() => (url.trim() ? parseGithubSkillUrl(url) : null), [url]);
  const urlInvalid = mode === "github" && url.trim() !== "" && !parsedGithub;
  const canSubmit =
    !busy &&
    chosen.length > 0 &&
    (mode === "github" ? parsedGithub !== null : folderPath.trim() !== "");

  const toggleTarget = (id: string) =>
    setChosen((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const pickFolder = async () => {
    try {
      const picked = await veloxApi.pickDirectory(folderPath.trim() || undefined);
      if (picked) {
        setFolderPath(picked);
        setError(null);
      }
    } catch (err) {
      setError(errorText(err));
    }
  };

  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      const api = getSkillsApi();
      const res =
        mode === "github"
          ? await api.installSkillFromGithub(url.trim(), chosen)
          : await api.installSkillFromFolder(folderPath.trim(), chosen);
      onInstalled(res.skillId, res.overview);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="absolute inset-0 z-[var(--velox-z-raised)] bg-[var(--velox-modal-bg)] flex flex-col animate-velox-fade-in">
      <header className="shrink-0 px-6 py-4 border-b border-[var(--velox-border-subtle)] flex items-start gap-3">
        <IconButton label={t("skillsHub.detail.back")} onClick={onClose} className="-ml-1.5 mt-0.5">
          <ArrowLeft className="w-4 h-4" />
        </IconButton>
        <div className="min-w-0">
          <h3 className="text-[length:var(--velox-text-lg)] font-semibold text-[var(--velox-ink)]">
            {mode === "github" ? t("skillsHub.install.githubTitle") : t("skillsHub.install.folderTitle")}
          </h3>
          <p className="mt-0.5 text-[length:var(--velox-text-sm)] text-[var(--velox-ink-muted)]">
            {mode === "github" ? t("skillsHub.install.githubIntro") : t("skillsHub.install.folderIntro")}
          </p>
        </div>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5">
        <div className="max-w-[680px] mx-auto flex flex-col gap-5">
          {/* Mode switcher */}
          <div
            role="tablist"
            className="inline-flex self-start rounded-[var(--velox-radius-md)] border border-[var(--velox-border)] bg-[var(--velox-canvas)] p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === "github"}
              onClick={() => {
                setMode("github");
                setError(null);
              }}
              className={`h-7 px-3 inline-flex items-center gap-1.5 rounded-[var(--velox-radius-sm)] text-[length:var(--velox-text-sm)] transition-colors cursor-pointer ${
                mode === "github"
                  ? "bg-[var(--velox-active)] text-[var(--velox-ink)] font-medium"
                  : "text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)]"
              }`}
            >
              <FolderGit2 className="w-3.5 h-3.5" />
              {t("skillsHub.install.fromGithub")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "folder"}
              onClick={() => {
                setMode("folder");
                setError(null);
              }}
              className={`h-7 px-3 inline-flex items-center gap-1.5 rounded-[var(--velox-radius-sm)] text-[length:var(--velox-text-sm)] transition-colors cursor-pointer ${
                mode === "folder"
                  ? "bg-[var(--velox-active)] text-[var(--velox-ink)] font-medium"
                  : "text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)]"
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5" />
              {t("skillsHub.install.fromFolder")}
            </button>
          </div>

          {mode === "github" ? (
            <section className="rounded-[var(--velox-radius-lg)] border border-[var(--velox-border-subtle)] bg-[var(--velox-elevated)] p-4 flex flex-col gap-2.5">
              <label htmlFor="skill-github-url" className="text-[length:var(--velox-text-sm)] font-medium text-[var(--velox-ink-secondary)]">
                {t("skillsHub.install.urlLabel")}
              </label>
              <input
                id="skill-github-url"
                type="url"
                spellCheck={false}
                autoFocus
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="https://github.com/anthropics/skills/tree/main/skills/frontend-design"
                className={inputClass}
              />
              {parsedGithub ? (
                <div className="flex items-center gap-2 flex-wrap text-[length:var(--velox-text-xs)] text-[var(--velox-success-text)]">
                  <Badge tone="success" size="sm" icon={<Check />}>
                    {parsedGithub.suggestedName}
                  </Badge>
                  <span className="font-mono text-[var(--velox-ink-muted)]">
                    {parsedGithub.owner}/{parsedGithub.repo}
                    {parsedGithub.ref ? `@${parsedGithub.ref}` : ""}
                    {parsedGithub.subpath ? `/${parsedGithub.subpath}` : ""}
                  </span>
                </div>
              ) : urlInvalid ? (
                <p className="text-[length:var(--velox-text-xs)] text-[var(--velox-danger-text)]">
                  {t("skillsHub.install.urlInvalid")}
                </p>
              ) : (
                <p className="text-[length:var(--velox-text-xs)] text-[var(--velox-ink-faint)]">
                  {t("skillsHub.install.urlHint")}
                </p>
              )}
            </section>
          ) : (
            <section className="rounded-[var(--velox-radius-lg)] border border-[var(--velox-border-subtle)] bg-[var(--velox-elevated)] p-4 flex flex-col gap-2.5">
              <label htmlFor="skill-folder-path" className="text-[length:var(--velox-text-sm)] font-medium text-[var(--velox-ink-secondary)]">
                {t("skillsHub.install.folderLabel")}
              </label>
              <div className="flex gap-2">
                <input
                  id="skill-folder-path"
                  type="text"
                  spellCheck={false}
                  autoFocus
                  value={folderPath}
                  onChange={(e) => {
                    setFolderPath(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder={t("skillsHub.install.folderPlaceholder")}
                  className={inputClass}
                />
                <button type="button" onClick={() => void pickFolder()} className={secondaryButton}>
                  <FolderOpen className="w-3.5 h-3.5" />
                  {t("connectors.dialog.chooseFolder")}
                </button>
              </div>
              <p className="text-[length:var(--velox-text-xs)] text-[var(--velox-ink-faint)]">
                {t("skillsHub.install.folderHint")}
              </p>
            </section>
          )}

          {/* Target agents */}
          <section className="rounded-[var(--velox-radius-lg)] border border-[var(--velox-border-subtle)] bg-[var(--velox-elevated)] p-4 flex flex-col gap-2">
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-[length:var(--velox-text-sm)] font-medium text-[var(--velox-ink-secondary)]">
                {t("skillsHub.detail.agentsHeading")}
              </legend>
              {targets.length === 0 ? (
                <p className="text-[length:var(--velox-text-sm)] text-[var(--velox-ink-muted)]">
                  {t("connectors.noAgents")}
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {targets.map((target) => {
                    const on = chosen.includes(target.id);
                    return (
                      <label
                        key={target.id}
                        title={target.skillsDir}
                        className={`h-8 px-2.5 rounded-[var(--velox-radius-md)] border text-[length:var(--velox-text-sm)] inline-flex items-center gap-2 cursor-pointer transition-colors ${
                          on
                            ? "border-[var(--velox-accent)] bg-[var(--velox-tint)] text-[var(--velox-ink)]"
                            : "border-[var(--velox-border)] text-[var(--velox-ink-muted)] hover:bg-[var(--velox-hover)]"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() => toggleTarget(target.id)}
                          className="accent-[var(--velox-accent)]"
                        />
                        {skillTargetLabel(target)}
                      </label>
                    );
                  })}
                </div>
              )}
            </fieldset>
          </section>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[var(--velox-radius-md)] border border-[var(--velox-danger-border)] bg-[var(--velox-danger-bg)] px-3.5 py-2.5 text-[length:var(--velox-text-sm)] text-[var(--velox-danger-text)]"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="break-words">{error}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2">
            <button type="button" onClick={onClose} disabled={busy} className={secondaryButton}>
              {t("connectorsHub.tools.cancel")}
            </button>
            <button type="button" onClick={() => void submit()} disabled={!canSubmit} className={primaryButton}>
              {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {busy ? t("skillsHub.installing") : t("skillsHub.install.submit")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
