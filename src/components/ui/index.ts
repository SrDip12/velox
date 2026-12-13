/* Velox UI primitives (lane T, round 5). Use these instead of hand-rolled modal cards,
 * pills and icon buttons so every surface shares radii, heights, shadows and focus.
 *
 *   <ModalShell open onClose title subtitle icon headerActions footer width="md|lg|...">
 *   <Badge tone="accent|success|warning|danger|info|neutral|profileWork|profileOther" size="xs|sm" icon mono title maxWidth>
 *   <IconButton label size="md|sm" tone="default|accent|danger" active>
 *
 * Stacking: z-[var(--velox-z-raised|panel|toast|modal|popover|menu)] (see styles/tokens.css).
 */
export { ModalShell, type ModalShellProps, type ModalWidth } from "./ModalShell";
export { Badge, type BadgeProps, type BadgeTone, type BadgeSize } from "./Badge";
export { IconButton, type IconButtonProps, type IconButtonSize, type IconButtonTone } from "./IconButton";
