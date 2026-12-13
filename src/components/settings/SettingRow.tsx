// == Lane S == Unified row, section header, and switch primitives for SettingsModal.
import type { ReactNode } from "react";
import { RotateCcw } from "lucide-react";

export type SettingIconTone = "accent" | "default" | "muted";

const ICON_TONE: Record<SettingIconTone, string> = {
  accent: "bg-[var(--velox-accent)]/14 border-[var(--velox-accent)]/30 text-[var(--velox-accent-soft)]",
  default: "bg-[var(--velox-canvas)] border-[var(--velox-border)] text-[var(--velox-ink-secondary)]",
  muted: "bg-[var(--velox-tint-subtle)] border-[var(--velox-border-subtle)] text-[var(--velox-ink-muted)]",
};

export interface SettingRowProps {
  /** Stable id matching SETTINGS_INDEX so search results can scroll & highlight this row. */
  settingId?: string;
  /** Brief accent ring shown right after jumping from the search bar. */
  highlighted?: boolean;
  /** Leading 16px lucide icon rendered inside a uniform 32x32 boxed container. */
  icon: ReactNode;
  iconTone?: SettingIconTone;
  title: ReactNode;
  /** Optional inline metadata next to the title (e.g. Badge count or current value). */
  titleMeta?: ReactNode;
  description?: ReactNode;
  /** Optional "Applies after restarting Velox" (or similar) subtle note. */
  restartNote?: string;
  /** Right-aligned primary control (switch, segmented picker, stepper, button...). */
  control?: ReactNode;
  /** Optional stacked content below the header line (radio options, inputs, lists...). */
  children?: ReactNode;
  className?: string;
}

/**
 * Single visual language for every setting row: boxed 32px icon, title + description,
 * right-aligned control, optional restart note, and optional body slot below.
 */
export function SettingRow({
  settingId,
  highlighted = false,
  icon,
  iconTone = "default",
  title,
  titleMeta,
  description,
  restartNote,
  control,
  children,
  className = "",
}: SettingRowProps) {
  return (
    <div
      data-setting-id={settingId}
      className={`rounded-[var(--velox-radius-md)] border px-3.5 py-3 transition-all duration-[var(--velox-dur-base)] ${
        highlighted
          ? "bg-[var(--velox-accent)]/8 border-[var(--velox-accent)]/55 ring-1 ring-[var(--velox-accent)]/35"
          : "bg-[var(--velox-canvas)]/75 border-[var(--velox-border-subtle)]"
      } ${className}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <span
            aria-hidden="true"
            className={`mt-0.5 h-8 w-8 shrink-0 rounded-[var(--velox-radius-md)] border flex items-center justify-center [&>svg]:w-4 [&>svg]:h-4 ${ICON_TONE[iconTone]}`}
          >
            {icon}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center flex-wrap gap-2 min-h-[20px]">
              <div className="text-[length:var(--velox-text-md)] font-medium text-[var(--velox-ink)] leading-snug">
                {title}
              </div>
              {titleMeta}
            </div>
            {description && (
              <p className="mt-0.5 text-[length:var(--velox-text-xs)] text-[var(--velox-ink-soft)] leading-relaxed">
                {description}
              </p>
            )}
            {restartNote && (
              <div className="mt-1 inline-flex items-center gap-1 text-[10.5px] text-[var(--velox-ink-muted)]">
                <RotateCcw className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span>{restartNote}</span>
              </div>
            )}
          </div>
        </div>
        {control && <div className="shrink-0 flex items-center gap-2 self-center">{control}</div>}
      </div>
      {children && <div className="mt-3">{children}</div>}
    </div>
  );
}

export interface SettingSectionHeaderProps {
  icon: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}

/** Consistent top header for every Settings section: boxed icon, title, and one-line summary. */
export function SettingSectionHeader({
  icon,
  title,
  description,
  actions,
}: SettingSectionHeaderProps) {
  return (
    <div className="flex items-start justify-between gap-3 pb-3.5 border-b border-[var(--velox-border-subtle)]">
      <div className="flex items-start gap-3 min-w-0">
        <span
          aria-hidden="true"
          className="mt-0.5 h-8 w-8 shrink-0 rounded-[var(--velox-radius-md)] border border-[var(--velox-accent)]/30 bg-[var(--velox-accent)]/12 text-[var(--velox-accent-soft)] flex items-center justify-center [&>svg]:w-4 [&>svg]:h-4"
        >
          {icon}
        </span>
        <div className="min-w-0">
          <h3 className="text-[length:var(--velox-text-lg)] font-semibold text-[var(--velox-ink)] leading-tight">
            {title}
          </h3>
          {description && (
            <p className="mt-0.5 text-[length:var(--velox-text-xs)] text-[var(--velox-ink-soft)] leading-snug">
              {description}
            </p>
          )}
        </div>
      </div>
      {actions && <div className="shrink-0 flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function ToggleSwitch({
  checked,
  onChange,
  ariaLabel,
  disabled = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors duration-[var(--velox-dur-base)] cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--velox-accent)]/60 ${
        checked
          ? "bg-[var(--velox-accent)] border-[var(--velox-accent)]"
          : "bg-[var(--velox-elevated)] border-[var(--velox-border-strong)]"
      }`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform duration-[var(--velox-dur-base)] ${
          checked ? "translate-x-[18px]" : "translate-x-[2px]"
        }`}
      />
    </button>
  );
}
