import { describe, expect, it } from "vitest";
import { parseServerRealtimeMessage } from "../src/types/realtime";
import { emptyWorldSnapshot, validateWorldSnapshot } from "../scripts/lib/world-schema";

describe("world contract", () => {
  it("creates a valid empty placeholder snapshot", () => {
    expect(validateWorldSnapshot(emptyWorldSnapshot())).toEqual([]);
  });
});

describe("realtime contract", () => {
  it("rejects non-object messages", () => {
    expect(parseServerRealtimeMessage(null)).toBeNull();
    expect(parseServerRealtimeMessage("chat")).toBeNull();
  });

  it("accepts a typed object shape at the boundary", () => {
    expect(parseServerRealtimeMessage({ type: "welcome", id: "a", onlineCount: 1 })?.type).toBe("welcome");
  });
});
