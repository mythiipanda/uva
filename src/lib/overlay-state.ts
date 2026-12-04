export type OverlayKind = "settings" | "customize" | "map" | "pause" | null;
export type OpenOverlayKind = Exclude<OverlayKind, null>;
export type PauseOverlaySession = "inactive" | "pause-open" | "nested-from-pause";

export interface OverlayMachineState {
  overlay: OverlayKind;
  pauseOverlaySession: PauseOverlaySession;
}

export type OverlayMachineAction =
  | { type: "open"; overlay: OpenOverlayKind }
  | { type: "close-current" }
  | { type: "end-session" };

export const OVERLAY_MACHINE_IDLE: OverlayMachineState = {
  overlay: null,
  pauseOverlaySession: "inactive",
};

export function reduceOverlayMachine(
  state: OverlayMachineState,
  action: OverlayMachineAction,
): OverlayMachineState {
  switch (action.type) {
    case "open":
      if (action.overlay === "pause") {
        return { overlay: "pause", pauseOverlaySession: "pause-open" };
      }
      if (state.overlay !== null && state.pauseOverlaySession !== "inactive") {
        return { overlay: action.overlay, pauseOverlaySession: "nested-from-pause" };
      }
      return { overlay: action.overlay, pauseOverlaySession: "inactive" };
    case "close-current":
      if (state.overlay === null) return OVERLAY_MACHINE_IDLE;
      if (state.pauseOverlaySession === "nested-from-pause") {
        return { overlay: "pause", pauseOverlaySession: "pause-open" };
      }
      return OVERLAY_MACHINE_IDLE;
    case "end-session":
      return OVERLAY_MACHINE_IDLE;
  }
}

export function overlayCloseResumesGame(state: OverlayMachineState): boolean {
  return state.overlay === "pause";
}
