export const BOOT_VEIL_FADE_MS = 350;
export const BOOT_VEIL_REMOVAL_MS = 450;

export type BootVeilLifecycleState = "active" | "exiting" | "detached";

export function reduceBootVeilLifecycle({
  state,
  bootActive,
  reducedMotion,
}: {
  state: BootVeilLifecycleState;
  bootActive: boolean;
  reducedMotion: boolean;
}): BootVeilLifecycleState {
  if (bootActive) return "active";
  if (reducedMotion) return "detached";
  return state === "detached" ? "detached" : "exiting";
}
