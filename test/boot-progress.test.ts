import { describe, expect, it } from "vitest";
import { BOOT_MIN_MS, bootCanComplete } from "../src/ui/boot-progress";

describe("boot completion timing", () => {
  it("cannot complete before the minimum display time", () => {
    expect(
      bootCanComplete({ elapsedMs: BOOT_MIN_MS - 0.1, worldDataReady: true, worldError: false }),
    ).toBe(false);
    expect(bootCanComplete({ elapsedMs: BOOT_MIN_MS, worldDataReady: true, worldError: false })).toBe(true);
  });

  it("requires world data even after the minimum display time", () => {
    expect(
      bootCanComplete({ elapsedMs: BOOT_MIN_MS * 2, worldDataReady: false, worldError: false }),
    ).toBe(false);
  });

  it("never completes through a world loading error", () => {
    expect(
      bootCanComplete({ elapsedMs: BOOT_MIN_MS * 2, worldDataReady: true, worldError: true }),
    ).toBe(false);
    expect(
      bootCanComplete({ elapsedMs: BOOT_MIN_MS * 2, worldDataReady: false, worldError: true }),
    ).toBe(false);
  });
});
