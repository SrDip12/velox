import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { t } from "../../i18n";
import { IconButton } from "../ui";

/**
 * A titled, horizontally scrolling row (Featured, Packs). Prev/next buttons and edge fades
 * follow the scroll position; they are recomputed on scroll/resize only (no timers).
 */
export function HubRow({
  title,
  subtitle,
  icon,
  children,
}: {
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  children: ReactNode;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  const update = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const left = el.scrollLeft > 2;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setEdges((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro?.disconnect();
    };
  }, [update]);

  const page = (dir: -1 | 1) => {
    const el = scroller.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(240, el.clientWidth * 0.8), behavior: "smooth" });
  };

  const mask =
    edges.left && edges.right
      ? "linear-gradient(to right, transparent, black 32px, black calc(100% - 48px), transparent)"
      : edges.right
        ? "linear-gradient(to right, black calc(100% - 48px), transparent)"
        : edges.left
          ? "linear-gradient(to right, transparent, black 32px)"
          : undefined;

  return (
    <section className="flex flex-col gap-3">
      <header className="flex items-end gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="flex items-center gap-2 text-[length:var(--velox-text-lg)] font-semibold text-[var(--velox-ink)]">
            {icon && <span className="text-[var(--velox-accent-soft)] [&>svg]:w-4 [&>svg]:h-4">{icon}</span>}
            {title}
          </h3>
          {subtitle && (
            <p className="mt-0.5 text-[length:var(--velox-text-sm)] text-[var(--velox-ink-muted)] truncate">{subtitle}</p>
          )}
        </div>
        {(edges.left || edges.right) && (
          <div className="flex items-center gap-1 shrink-0">
            <IconButton label={t("connectorsHub.row.prev")} size="sm" disabled={!edges.left} onClick={() => page(-1)}>
              <ChevronLeft className="w-4 h-4" />
            </IconButton>
            <IconButton label={t("connectorsHub.row.next")} size="sm" disabled={!edges.right} onClick={() => page(1)}>
              <ChevronRight className="w-4 h-4" />
            </IconButton>
          </div>
        )}
      </header>
      <div
        ref={scroller}
        className="flex gap-3 overflow-x-auto snap-x snap-mandatory scroll-px-1 px-1 -mx-1 pt-1 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
      >
        {children}
      </div>
    </section>
  );
}
