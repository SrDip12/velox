import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";

export type IconButtonSize = "md" | "sm";
export type IconButtonTone = "default" | "accent" | "danger";

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  /** Accessible name; also shown as the native tooltip unless `title` is given. */
  label: string;
  /** The icon (lucide at w-4 h-4 for md, w-3.5 h-3.5 for sm). */
  children: ReactNode;
  size?: IconButtonSize;
  tone?: IconButtonTone;
  /** Pressed / toggled-on look (also sets aria-pressed). */
  active?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

const SIZE: Record<IconButtonSize, string> = {
  md: "h-[var(--velox-control-md)] w-[var(--velox-control-md)]",
  sm: "h-[var(--velox-control-sm)] w-[var(--velox-control-sm)]",
};

const TONE: Record<IconButtonTone, string> = {
  default: "text-[var(--velox-ink-soft)] hover:text-[var(--velox-ink)] hover:bg-[var(--velox-hover)]",
  accent: "text-[var(--velox-accent-soft)] hover:bg-[var(--velox-accent)]/14",
  danger: "text-[var(--velox-ink-soft)] hover:text-[var(--velox-danger-text)] hover:bg-[var(--velox-danger-bg)]",
};

/** Square icon-only button: the one size/radius/hover language for every toolbar and modal header. */
export function IconButton({
  label,
  title,
  children,
  size = "md",
  tone = "default",
  active,
  className = "",
  type = "button",
  ref,
  ...rest
}: IconButtonProps) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={title ?? label}
      aria-pressed={active === undefined ? undefined : active}
      className={`inline-flex shrink-0 items-center justify-center rounded-[var(--velox-radius-md)] transition-colors duration-[var(--velox-dur-fast)] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${SIZE[size]} ${
        active ? "bg-[var(--velox-active)] text-[var(--velox-ink)]" : TONE[tone]
      } ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
