import { describe, expect, it } from "vitest";
import {
  BOOT_VEIL_FADE_MS,
  BOOT_VEIL_REMOVAL_MS,
  reduceBootVeilLifecycle,
} from "../src/ui/boot-veil-lifecycle";

describe("boot veil lifecycle", () => {
  it("bounds removal independently of animation completion", () => {
    expect(BOOT_VEIL_REMOVAL_MS).toBeGreaterThanOrEqual(BOOT_VEIL_FADE_MS);
    expect(BOOT_VEIL_REMOVAL_MS).toBeLessThanOrEqual(1000);
  });

  it("moves from active to exiting when boot completes with motion enabled", () => {
    expect(
      reduceBootVeilLifecycle({ state: "active", bootActive: false, reducedMotion: false }),
    ).toBe("exiting");
    expect(
      reduceBootVeilLifecycle({ state: "exiting", bootActive: false, reducedMotion: false }),
    ).toBe("exiting");
  });

  it("detaches immediately for reduced motion", () => {
    expect(
      reduceBootVeilLifecycle({ state: "active", bootActive: false, reducedMotion: true }),
    ).toBe("detached");
    expect(
      reduceBootVeilLifecycle({ state: "exiting", bootActive: false, reducedMotion: true }),
    ).toBe("detached");
  });

  it("does not resurrect a detached veil outside boot", () => {
    expect(
      reduceBootVeilLifecycle({ state: "detached", bootActive: false, reducedMotion: false }),
    ).toBe("detached");
    expect(
      reduceBootVeilLifecycle({ state: "detached", bootActive: true, reducedMotion: false }),
    ).toBe("active");
  });
});
