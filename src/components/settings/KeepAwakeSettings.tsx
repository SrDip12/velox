// == Lane S == Settings -> Sessions & memory: the sessions pinned as always awake.
import { memo } from "react";
import { Coffee } from "lucide-react";
import type { SessionRecord } from "../../types/ipc";
import { useT } from "../../i18n";
import { useSessionMemoryMb } from "../../hooks/useSystemTelemetry";
import { setKeepAwake } from "../../lib/keepAwake";
import { isSessionAwake, pinnedAwakeMemoryMb, pinnedSessions } from "../../lib/keepAwakeModel";
import { getFolderBasename } from "../../lib/workspaces";
import { AgentIcon } from "../icons/AgentIcons";
import { Badge } from "../ui";
import { SettingRow } from "./SettingRow";

const PinnedRow = memo(function PinnedRow({ session }: { session: SessionRecord }) {
  const t = useT();
  const awake = isSessionAwake(session);
  const memoryMb = useSessionMemoryMb(session.id, session.memoryMb, !awake);
  const kind = session.activeAgent ?? session.agentKind;
  return (
    <li className="flex items-center gap-3 px-3 py-2">
      <AgentIcon kind={kind} className="w-4 h-4 shrink-0" active={awake} />
      <div className="flex-1 min-w-0">
        <div className="truncate text-[length:var(--velox-text-sm)] font-medium text-[var(--velox-ink)]">
          {session.title}
        </div>
        <div
          className="truncate text-[length:var(--velox-text-xs)] font-mono text-[var(--velox-ink-muted)]"
          title={session.cwd}
        >
          {getFolderBasename(session.cwd)}
        </div>
      </div>
      <Badge tone={awake ? "success" : "neutral"} mono={awake}>
        {awake ? `${memoryMb} MB` : t("session.state.sleeping")}
      </Badge>
      <button
        type="button"
        onClick={() => void setKeepAwake(session.id, false)}
        aria-label={t("keepAwake.settings.removeAria", { title: session.title })}
        title={t("keepAwake.settings.removeAria", { title: session.title })}
        className="shrink-0 h-7 px-2.5 rounded-[var(--velox-radius-md)] text-[length:var(--velox-text-xs)] border border-[var(--velox-border)] bg-[var(--velox-elevated)] text-[var(--velox-ink-secondary)] hover:text-[var(--velox-ink)] hover:bg-[var(--velox-hover)] transition-colors duration-[var(--velox-dur-fast)] cursor-pointer"
      >
        {t("keepAwake.settings.remove")}
      </button>
    </li>
  );
});

export function KeepAwakeSettings({
  sessions,
  highlighted = false,
}: {
  sessions: readonly SessionRecord[];
  highlighted?: boolean;
}) {
  const t = useT();
  const pinned = pinnedSessions(sessions);
  const ramMb = pinnedAwakeMemoryMb(pinned);

  return (
    <SettingRow
      settingId="sessions-keep-awake"
      highlighted={highlighted}
      icon={<Coffee />}
      iconTone={pinned.length > 0 ? "accent" : "default"}
      title={t("keepAwake.settings.title")}
      titleMeta={
        <>
          {pinned.length > 0 && <Badge tone="accent">{pinned.length}</Badge>}
          {ramMb > 0 && (
            <Badge tone="neutral">{t("keepAwake.settings.ramNow", { mb: ramMb })}</Badge>
          )}
        </>
      }
      description={t("keepAwake.settings.desc")}
    >
      {pinned.length === 0 ? (
        <p className="px-3 py-2.5 rounded-[var(--velox-radius-md)] border border-dashed border-[var(--velox-border)] text-[length:var(--velox-text-xs)] text-[var(--velox-ink-muted)]">
          {t("keepAwake.settings.empty")}
        </p>
      ) : (
        <ul className="rounded-[var(--velox-radius-md)] bg-[var(--velox-modal-bg)]/60 border border-[var(--velox-border-subtle)] divide-y divide-[var(--velox-border-subtle)]">
          {pinned.map((s) => (
            <PinnedRow key={s.id} session={s} />
          ))}
        </ul>
      )}
    </SettingRow>
  );
}
