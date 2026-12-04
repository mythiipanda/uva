import { beforeEach, describe, expect, it } from "vitest";
import {
  OVERLAY_MACHINE_IDLE,
  overlayCloseResumesGame,
  reduceOverlayMachine,
  type OpenOverlayKind,
  type OverlayMachineState,
} from "../src/lib/overlay-state";
import { useInterfaceStore } from "../src/lib/store";

function open(state: OverlayMachineState, overlay: OpenOverlayKind): OverlayMachineState {
  return reduceOverlayMachine(state, { type: "open", overlay });
}

function closeCurrent(state: OverlayMachineState): OverlayMachineState {
  return reduceOverlayMachine(state, { type: "close-current" });
}

describe("pause overlay state machine", () => {
  it.each(["settings", "customize"] as const)(
    "pause -> %s -> close returns to the visible pause overlay",
    (overlay) => {
      let state = open(OVERLAY_MACHINE_IDLE, "pause");
      expect(state).toEqual({ overlay: "pause", pauseOverlaySession: "pause-open" });

      state = open(state, overlay);
      expect(state).toEqual({ overlay, pauseOverlaySession: "nested-from-pause" });
      expect(overlayCloseResumesGame(state)).toBe(false);

      state = closeCurrent(state);
      expect(state).toEqual({ overlay: "pause", pauseOverlaySession: "pause-open" });
      expect(overlayCloseResumesGame(state)).toBe(true);
    },
  );

  it("an explicit pause close produces exactly one resume edge", () => {
    let state = open(OVERLAY_MACHINE_IDLE, "pause");
    const resumeEdges: string[] = [];

    if (overlayCloseResumesGame(state)) resumeEdges.push("resume");
    state = closeCurrent(state);
    if (overlayCloseResumesGame(state)) resumeEdges.push("resume");

    expect(resumeEdges).toEqual(["resume"]);
    expect(state).toEqual(OVERLAY_MACHINE_IDLE);
  });

  it.each(["settings", "customize"] as const)(
    "direct %s opens and closes without entering a pause session",
    (overlay) => {
      let state = open(OVERLAY_MACHINE_IDLE, overlay);
      expect(state).toEqual({ overlay, pauseOverlaySession: "inactive" });
      expect(overlayCloseResumesGame(state)).toBe(false);

      state = closeCurrent(state);
      expect(state).toEqual(OVERLAY_MACHINE_IDLE);
    },
  );

  it("ending a pause session clears nested overlay state", () => {
    let state = open(OVERLAY_MACHINE_IDLE, "pause");
    state = open(state, "settings");
    state = reduceOverlayMachine(state, { type: "end-session" });
    expect(state).toEqual(OVERLAY_MACHINE_IDLE);
  });
});

describe("interface store pause overlay integration", () => {
  beforeEach(() => {
    useInterfaceStore.setState({
      phase: "game",
      overlay: null,
      pauseOverlaySession: "inactive",
    });
  });

  it("pause -> customize -> close returns to pause instead of a hidden paused game", () => {
    const store = () => useInterfaceStore.getState();

    store().openOverlay("pause");
    store().openOverlay("customize");
    expect(store().overlay).toBe("customize");
    expect(store().pauseOverlaySession).toBe("nested-from-pause");

    store().closeOverlay();
    expect(store().overlay).toBe("pause");
    expect(store().pauseOverlaySession).toBe("pause-open");

    store().closeOverlay();
    expect(store().overlay).toBeNull();
    expect(store().pauseOverlaySession).toBe("inactive");
  });

  it("direct settings close still leaves the overlay stack empty", () => {
    const store = () => useInterfaceStore.getState();

    store().openOverlay("settings");
    expect(store().pauseOverlaySession).toBe("inactive");
    store().closeOverlay();

    expect(store().overlay).toBeNull();
    expect(store().pauseOverlaySession).toBe("inactive");
  });
});
