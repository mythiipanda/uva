import { describe, expect, it } from "vitest";
import { BOOT_MIN_MS, bootCanComplete, bootProgressAt } from "../src/ui/boot-progress";

describe("boot progress timing", () => {
  it("cannot complete before the minimum display time", () => {
    expect(
      bootCanComplete({ elapsedMs: BOOT_MIN_MS - 0.1, worldReady: true, worldError: false }),
    ).toBe(false);
    expect(bootCanComplete({ elapsedMs: BOOT_MIN_MS, worldReady: true, worldError: false })).toBe(true);
  });

  it("requires world data even after the minimum display time", () => {
    expect(
      bootCanComplete({ elapsedMs: BOOT_MIN_MS * 2, worldReady: false, worldError: false }),
    ).toBe(false);
  });

  it("keeps progress monotonic across irregular wall-clock samples and readiness", () => {
    const samples = [
      { elapsedMs: 0, fetchFraction: 0, worldReady: false },
      { elapsedMs: 37, fetchFraction: 0.1, worldReady: false },
      { elapsedMs: 211, fetchFraction: 0.35, worldReady: false },
      { elapsedMs: 489, fetchFraction: 0.7, worldReady: false },
      { elapsedMs: 830, fetchFraction: 1, worldReady: false },
      { elapsedMs: 1031, fetchFraction: 1, worldReady: true },
      { elapsedMs: BOOT_MIN_MS, fetchFraction: 1, worldReady: true },
    ];
    let previous = -1;
    for (const sample of samples) {
      const progress = bootProgressAt(sample);
      expect(progress).toBeGreaterThanOrEqual(previous);
      previous = progress;
    }
  });

  it("computes the same progress at the same wall-clock time regardless of frame cadence", () => {
    const sampleCadence = (stepMs: number) => {
      const samples: number[] = [];
      for (let elapsedMs = stepMs; elapsedMs <= BOOT_MIN_MS; elapsedMs += stepMs) {
        const progress = bootProgressAt({ elapsedMs, fetchFraction: 1, worldReady: true });
        if (elapsedMs % 250 === 0) samples.push(progress);
      }
      return samples;
    };
    expect(sampleCadence(250)).toEqual(sampleCadence(10));
    expect(bootCanComplete({ elapsedMs: BOOT_MIN_MS, worldReady: true, worldError: false })).toBe(true);
  });

  it("caps the loading bar before readiness and reaches full progress at the minimum when ready", () => {
    expect(bootProgressAt({ elapsedMs: BOOT_MIN_MS * 2, fetchFraction: 1, worldReady: false })).toBe(0.94);
    expect(bootProgressAt({ elapsedMs: BOOT_MIN_MS, fetchFraction: 1, worldReady: true })).toBe(1);
  });

  it("keeps error frozen out of completion and starts a retry attempt from zero", () => {
    expect(
      bootCanComplete({ elapsedMs: BOOT_MIN_MS * 2, worldReady: true, worldError: true }),
    ).toBe(false);
    expect(
      bootCanComplete({ elapsedMs: BOOT_MIN_MS * 2, worldReady: true, worldError: false }),
    ).toBe(true);
    const beforeRetry = bootProgressAt({ elapsedMs: 1000, fetchFraction: 0.8, worldReady: false });
    const retryStart = bootProgressAt({ elapsedMs: 0, fetchFraction: 0, worldReady: false });
    expect(beforeRetry).toBeGreaterThan(retryStart);
    expect(retryStart).toBe(0);
  });
});
