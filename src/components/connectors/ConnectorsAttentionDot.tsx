import { useEffect } from "react";
import { primeConnectorsAttention, useConnectorsAttentionCount } from "./attentionStore";

/**
 * Red dot for the title-bar Connectors button when some connector needs attention. Render it
 * inside a `relative` button.
 */
export function ConnectorsAttentionDot() {
  const count = useConnectorsAttentionCount();
  useEffect(() => primeConnectorsAttention(), []);
  if (count === 0) return null;
  return (
    <span
      aria-hidden="true"
      data-testid="connectors-attention-dot"
      className="pointer-events-none absolute top-[3px] right-[3px] w-[6px] h-[6px] rounded-full bg-[var(--velox-danger)] shadow-[0_0_5px_var(--velox-danger)] animate-velox-pop-in"
    />
  );
}
