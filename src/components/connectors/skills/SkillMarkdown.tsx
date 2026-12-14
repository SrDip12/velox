import { Fragment, useMemo, useState, type ReactNode } from "react";
import { Check, Code2, Copy, FileText, Files } from "lucide-react";
import { t, useT } from "../../../i18n";
import { safeExternalUrl } from "../../../lib/connectors";
import type { SkillContent } from "../../../lib/skillsTypes";
import { Badge } from "../../ui";
import { parseSkillMarkdown } from "./skillsHelpers";

/** Renders safe inline Markdown spans (`**bold**`, `` `code` ``, `[text](https://...)`). */
function InlineMarkdown({ text }: { text: string }) {
  const parts = useMemo(() => {
    const out: ReactNode[] = [];
    const re = /(\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)]+)\))/g;
    let last = 0;
    let key = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      if (m.index > last) out.push(<Fragment key={key++}>{text.slice(last, m.index)}</Fragment>);
      if (m[2] !== undefined) {
        out.push(
          <strong key={key++} className="font-semibold text-[var(--velox-ink)]">
            {m[2]}
          </strong>,
        );
      } else if (m[3] !== undefined) {
        out.push(
          <code
            key={key++}
            className="px-1 py-0.5 rounded bg-[var(--velox-tint)] text-[length:var(--velox-text-xs)] font-mono text-[var(--velox-ink)]"
          >
            {m[3]}
          </code>,
        );
      } else if (m[4] !== undefined && m[5] !== undefined) {
        const href = safeExternalUrl(m[5]);
        if (href) {
          out.push(
            <a
              key={key++}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[var(--velox-accent-soft)] hover:underline"
            >
              {m[4]}
            </a>,
          );
        } else {
          out.push(<Fragment key={key++}>{m[4]}</Fragment>);
        }
      }
      last = re.lastIndex;
    }
    if (last < text.length) out.push(<Fragment key={key++}>{text.slice(last)}</Fragment>);
    return out;
  }, [text]);

  return <>{parts}</>;
}

/** Displays parsed `SKILL.md` frontmatter, companion files and formatted or raw Markdown with Copy. */
export function SkillMarkdown({ content }: { content: SkillContent }) {
  useT();
  const [rawMode, setRawMode] = useState(false);
  const [copied, setCopied] = useState(false);

  const blocks = useMemo(() => parseSkillMarkdown(content.body || content.raw), [content.body, content.raw]);
  const metaEntries = useMemo(() => Object.entries(content.frontmatter ?? {}), [content.frontmatter]);

  const copyRaw = async () => {
    try {
      await navigator.clipboard.writeText(content.raw);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failures in restricted environments.
    }
  };

  return (
    <section className="rounded-[var(--velox-radius-lg)] border border-[var(--velox-border-subtle)] bg-[var(--velox-elevated)] overflow-hidden flex flex-col">
      {/* Viewer toolbar */}
      <div className="flex items-center gap-2 px-4 py-2.5 border-b border-[var(--velox-border-subtle)] bg-[var(--velox-tint-subtle)] flex-wrap">
        <span className="flex items-center gap-1.5 text-[length:var(--velox-text-sm)] font-medium text-[var(--velox-ink)]">
          <FileText className="w-3.5 h-3.5 text-[var(--velox-accent-soft)]" />
          SKILL.md
        </span>
        {content.files.length > 1 && (
          <Badge outline icon={<Files />}>
            {t("skillsHub.detail.filesCount", { count: content.files.length })}
          </Badge>
        )}
        <div className="flex-1" />
        <button
          type="button"
          onClick={() => setRawMode((v) => !v)}
          className="h-6 px-2 inline-flex items-center gap-1 rounded-[var(--velox-radius-sm)] border border-[var(--velox-border)] text-[length:var(--velox-text-xs)] text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)] hover:bg-[var(--velox-hover)] transition-colors cursor-pointer"
        >
          <Code2 className="w-3 h-3" />
          {rawMode ? t("skillsHub.viewer.formatted") : t("skillsHub.viewer.raw")}
        </button>
        <button
          type="button"
          onClick={() => void copyRaw()}
          className="h-6 px-2 inline-flex items-center gap-1 rounded-[var(--velox-radius-sm)] border border-[var(--velox-border)] text-[length:var(--velox-text-xs)] text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)] hover:bg-[var(--velox-hover)] transition-colors cursor-pointer"
        >
          {copied ? <Check className="w-3 h-3 text-[var(--velox-success-text)]" /> : <Copy className="w-3 h-3" />}
          {copied ? t("connectorsHub.copied") : t("connectorsHub.copy")}
        </button>
      </div>

      {/* Frontmatter strip */}
      {!rawMode && metaEntries.length > 0 && (
        <div className="px-4 py-2.5 border-b border-[var(--velox-border-subtle)] bg-[var(--velox-canvas)] flex flex-col gap-1.5">
          <span className="text-[length:var(--velox-text-xs)] font-medium uppercase tracking-[0.06em] text-[var(--velox-ink-faint)]">
            {t("skillsHub.viewer.frontmatter")}
          </span>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[length:var(--velox-text-xs)]">
            {metaEntries.map(([k, v]) => (
              <Fragment key={k}>
                <dt className="font-mono text-[var(--velox-accent-soft)]">{k}</dt>
                <dd className="text-[var(--velox-ink-secondary)] break-words select-text">{v}</dd>
              </Fragment>
            ))}
          </dl>
        </div>
      )}

      {/* Content body */}
      <div className="p-4 select-text">
        {rawMode ? (
          <pre className="text-[length:var(--velox-text-xs)] font-mono leading-relaxed text-[var(--velox-ink-secondary)] whitespace-pre-wrap break-words bg-[var(--velox-canvas)] border border-[var(--velox-border-subtle)] rounded-[var(--velox-radius-md)] p-3.5 overflow-x-auto">
            {content.raw}
          </pre>
        ) : (
          <div className="flex flex-col gap-3 text-[length:var(--velox-text-sm)] leading-relaxed text-[var(--velox-ink-secondary)]">
            {blocks.map((b, i) => {
              if (b.kind === "heading") {
                if (b.level === 1) {
                  return (
                    <h4 key={i} className="text-[length:var(--velox-text-lg)] font-semibold text-[var(--velox-ink)] mt-1">
                      <InlineMarkdown text={b.text} />
                    </h4>
                  );
                }
                if (b.level === 2) {
                  return (
                    <h5
                      key={i}
                      className="text-[length:var(--velox-text-md)] font-semibold text-[var(--velox-ink)] mt-1.5 pb-1 border-b border-[var(--velox-border-subtle)]"
                    >
                      <InlineMarkdown text={b.text} />
                    </h5>
                  );
                }
                return (
                  <h6 key={i} className="text-[length:var(--velox-text-sm)] font-semibold text-[var(--velox-ink)] mt-1">
                    <InlineMarkdown text={b.text} />
                  </h6>
                );
              }
              if (b.kind === "code") {
                return (
                  <pre
                    key={i}
                    className="rounded-[var(--velox-radius-md)] border border-[var(--velox-border-subtle)] bg-[var(--velox-canvas)] px-3.5 py-2.5 text-[length:var(--velox-text-xs)] font-mono text-[var(--velox-ink)] overflow-x-auto"
                  >
                    <code>{b.text}</code>
                  </pre>
                );
              }
              if (b.kind === "quote") {
                return (
                  <blockquote
                    key={i}
                    className="border-l-2 border-[var(--velox-accent)] pl-3 py-0.5 text-[var(--velox-ink-muted)] italic"
                  >
                    <InlineMarkdown text={b.text} />
                  </blockquote>
                );
              }
              if (b.kind === "list") {
                const Tag = b.ordered ? "ol" : "ul";
                return (
                  <Tag
                    key={i}
                    className={`flex flex-col gap-1 pl-5 ${b.ordered ? "list-decimal" : "list-disc"}`}
                  >
                    {b.items.map((item, idx) => (
                      <li key={idx}>
                        <InlineMarkdown text={item} />
                      </li>
                    ))}
                  </Tag>
                );
              }
              return (
                <p key={i}>
                  <InlineMarkdown text={b.text} />
                </p>
              );
            })}
          </div>
        )}
      </div>

      {/* Companion files list when present */}
      {content.files.length > 1 && (
        <div className="px-4 py-2.5 border-t border-[var(--velox-border-subtle)] bg-[var(--velox-tint-subtle)] flex items-center gap-1.5 flex-wrap">
          <span className="text-[length:var(--velox-text-xs)] text-[var(--velox-ink-faint)] mr-1">
            {t("skillsHub.viewer.filesLabel")}:
          </span>
          {content.files.map((file) => (
            <Badge key={file} outline mono size="xs">
              {file}
            </Badge>
          ))}
        </div>
      )}
    </section>
  );
}
