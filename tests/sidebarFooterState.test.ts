import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { summarizeLocalMessages } from "../src/lib/sidebarFooterState.ts";

describe("summarizeLocalMessages", () => {
  it("counts delivered messages with success tone", () => {
    assert.deepEqual(
      summarizeLocalMessages([{ status: "delivered" }, { status: "delivered" }]),
      { total: 2, queued: 0, failed: 0, tone: "success" },
    );
  });

  it("prioritizes warning tone when any message is queued", () => {
    assert.deepEqual(
      summarizeLocalMessages([{ status: "delivered" }, { status: "queued" }]),
      { total: 2, queued: 1, failed: 0, tone: "warning" },
    );
  });

  it("prioritizes danger tone when any message failed", () => {
    assert.deepEqual(
      summarizeLocalMessages([
        { status: "queued" },
        { status: "failed" },
        { status: "delivered" },
      ]),
      { total: 3, queued: 1, failed: 1, tone: "danger" },
    );
  });

  it("handles empty arrays cleanly", () => {
    assert.deepEqual(summarizeLocalMessages([]), {
      total: 0,
      queued: 0,
      failed: 0,
      tone: "success",
    });
  });
});
