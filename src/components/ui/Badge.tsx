import type { CSSProperties, ReactNode } from "react";

export type BadgeTone =
  | "neutral"
  | "accent"
  | "success"
  | "warning"
  | "danger"
  | "info"
  | "profileWork"
  | "profileOther";

export type BadgeSize = "xs" | "sm";

export interface BadgeProps {
  children?: ReactNode;
  tone?: BadgeTone;
  size?: BadgeSize;
  /** Leading icon (lucide at w-3 h-3). */
  icon?: ReactNode;
  /** Full text for the native tooltip, e.g. the untruncated branch name. */
  title?: string;
  /** Monospace label (branches, paths, counts). */
  mono?: boolean;
  /** Outlined instead of filled. */
  outline?: boolean;
  /** Max width before the label truncates with an ellipsis (CSS length, default none). */
  maxWidth?: string;
  className?: string;
  style?: CSSProperties;
}

const TONE: Record<BadgeTone, { fg: string; bg: string; border: string }> = {
  neutral: { fg: "var(--velox-ink-secondary)", bg: "var(--velox-tint)", border: "var(--velox-border)" },
  accent: {
    fg: "var(--velox-accent-text, var(--velox-accent-soft))",
    bg: "color-mix(in srgb, var(--velox-accent) 14%, transparent)",
    border: "color-mix(in srgb, var(--velox-accent) 34%, transparent)",
  },
  success: { fg: "var(--velox-success-text)", bg: "var(--velox-success-bg)", border: "var(--velox-success-border)" },
  warning: { fg: "var(--velox-warning-text)", bg: "var(--velox-warning-bg)", border: "var(--velox-warning-border)" },
  danger: { fg: "var(--velox-danger-text)", bg: "var(--velox-danger-bg)", border: "var(--velox-danger-border)" },
  info: { fg: "var(--velox-info-text)", bg: "var(--velox-info-bg)", border: "var(--velox-info-border)" },
  profileWork: { fg: "var(--velox-profile-work)", bg: "var(--velox-profile-work-bg)", border: "transparent" },
  profileOther: { fg: "var(--velox-profile-other)", bg: "var(--velox-profile-other-bg)", border: "transparent" },
};

const SIZE: Record<BadgeSize, string> = {
  xs: "min-h-[16px] px-1.5 py-[1px] gap-1 text-[10px]",
  sm: "min-h-[20px] px-2 py-[2px] gap-1 text-[length:var(--velox-text-xs)]",
};

/** Small status / meta pill. One height, radius and padding everywhere. */
export function Badge({
  children,
  tone = "neutral",
  size = "xs",
  icon,
  title,
  mono,
  outline,
  maxWidth,
  className = "",
  style,
}: BadgeProps) {
  const c = TONE[tone];
  return (
    <span
      title={title}
      className={`inline-flex shrink-0 min-w-0 items-center rounded-[var(--velox-radius-sm)] border font-medium leading-[1.2] whitespace-nowrap ${SIZE[size]} ${
        mono ? "font-mono" : ""
      } ${className}`}
      style={{
        color: c.fg,
        backgroundColor: outline ? "transparent" : c.bg,
        borderColor: c.border,
        maxWidth,
        ...style,
      }}
    >
      {icon && <span className="shrink-0 flex items-center [&>svg]:w-3 [&>svg]:h-3">{icon}</span>}
      {children !== undefined && children !== null && <span className="truncate min-w-0">{children}</span>}
    </span>
  );
}
