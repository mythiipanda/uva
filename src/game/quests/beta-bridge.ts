import { BETA_BRIDGE_PAINTS, DRY_SECONDS, PAINT_SECONDS } from "./catalog";
import type { BridgePaintPhase, GameplayEvent } from "./types";

export interface PaintTracker {
  readonly phase: BridgePaintPhase;
  readonly index: number;
  /** Local repaint request; ignored while painting or drying. */
  begin(): GameplayEvent[];
  tick(dtSeconds: number): GameplayEvent[];
  /** A repaint that arrived over the wire applies immediately. */
  applyRemote(index: number): GameplayEvent[];
  restore(index: number): void;
}

/**
 * Beta Bridge paint state machine: set -> painting -> drying -> set.
 * Each completed local repaint advances the paint catalog by one.
 */
export function createPaintTracker(initialIndex: number): PaintTracker {
  let phase: BridgePaintPhase = "set";
  let index = normalizeIndex(initialIndex);
  let timer = 0;

  function normalizeIndex(value: number): number {
    const count = BETA_BRIDGE_PAINTS.length;
    return ((Math.trunc(value) % count) + count) % count;
  }

  function paintEvent(remote: boolean): GameplayEvent {
    const paint = BETA_BRIDGE_PAINTS[index];
    return { type: "paint-applied", index, name: paint?.name ?? "Fresh coat", remote };
  }

  return {
    get phase() {
      return phase;
    },
    get index() {
      return index;
    },
    begin() {
      if (phase !== "set") return [];
      phase = "painting";
      timer = PAINT_SECONDS;
      return [{ type: "paint-started", index: (index + 1) % BETA_BRIDGE_PAINTS.length }];
    },
    tick(dtSeconds) {
      if (phase === "set") return [];
      timer -= dtSeconds;
      if (timer > 0) return [];
      if (phase === "painting") {
        phase = "drying";
        timer = DRY_SECONDS;
        return [];
      }
      phase = "set";
      index = (index + 1) % BETA_BRIDGE_PAINTS.length;
      return [paintEvent(false)];
    },
    applyRemote(remoteIndex) {
      index = normalizeIndex(remoteIndex);
      phase = "set";
      timer = 0;
      return [paintEvent(true)];
    },
    restore(savedIndex) {
      index = normalizeIndex(savedIndex);
      phase = "set";
      timer = 0;
    },
  };
}
