import type { WorldLoadingPhase, WorldLoadingState } from "@/types/game";

export type BootLoadingStepState = "pending" | "active" | "complete";

export const BOOT_LOADING_STEPS = [
  { id: "fetch", label: "Fetch" },
  { id: "parse", label: "Parse" },
  { id: "build", label: "Build" },
  { id: "ready", label: "Ready" },
] as const;

const byteCountFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

export function formatByteCount(bytes: number): string {
  const count = Math.max(0, Math.floor(bytes));
  return `${byteCountFormat.format(count)} ${count === 1 ? "byte" : "bytes"}`;
}

export function formatMeasuredMs(ms: number): string {
  if (ms < 1) return "<1 ms";
  return `${Math.round(ms)} ms`;
}

export function bootLoadingSteps(phase: WorldLoadingPhase): Array<{
  id: (typeof BOOT_LOADING_STEPS)[number]["id"];
  label: string;
  state: BootLoadingStepState;
}> {
  const activeIndex =
    phase === "fetching" ? 0 : phase === "parsing" ? 1 : phase === "building" ? 2 : phase === "ready" ? 3 : -1;
  return BOOT_LOADING_STEPS.map((step, index) => {
    let state: BootLoadingStepState = "pending";
    if (phase === "ready" || index < activeIndex || (phase === "data-ready" && index < 2)) state = "complete";
    else if (index === activeIndex) state = "active";
    return { ...step, state };
  });
}

function byteFact(state: WorldLoadingState): string | null {
  if (state.bytesReceived === undefined) return null;
  const bytes = formatByteCount(state.bytesReceived);
  return state.phase === "fetching" ? `${bytes} received` : `${bytes} of world data`;
}

export function worldLoadingCopy(state: WorldLoadingState): { label: string; detail: string | null } {
  if (state.phase === "error") {
    return state.errorSource === "runtime"
      ? {
          label: "The world could not be prepared",
          detail: "The world scene is unavailable until preparation succeeds.",
        }
      : {
          label: "The Grounds would not load",
          detail: "Check your connection and try again.",
        };
  }

  const bytes = byteFact(state);
  const parsed =
    state.parseMs !== undefined && bytes ? `${bytes} · parsed in ${formatMeasuredMs(state.parseMs)}` : bytes;

  switch (state.phase) {
    case "idle":
      return { label: "Waiting to load the Grounds", detail: null };
    case "fetching":
      return {
        label: "Fetching Grounds data",
        detail: state.bytesReceived ? `${formatByteCount(state.bytesReceived)} received` : "Waiting for the first bytes",
      };
    case "parsing":
      return { label: "Parsing Grounds data", detail: bytes };
    case "data-ready":
      return { label: "Grounds data ready", detail: parsed };
    case "building":
      return { label: "Preparing the world", detail: parsed };
    case "ready": {
      const counts =
        state.buildings !== undefined && state.landmarks !== undefined
          ? `${byteCountFormat.format(state.buildings)} buildings · ${byteCountFormat.format(state.landmarks)} landmarks`
          : null;
      return { label: "The Grounds are ready", detail: [parsed, counts].filter(Boolean).join(" · ") || null };
    }
  }
}

export function enterButtonLabel(state: WorldLoadingState): string {
  if (state.phase === "ready") return "Enter the Grounds";
  if (state.phase === "error") return "Enter the Grounds without the world";
  return "Enter the Grounds when ready";
}

export function entryWorldNotice(state: WorldLoadingState): string | null {
  if (state.phase === "ready") return null;
  if (state.phase === "error") {
    return "World loading failed. Entry is degraded and navigation may be unavailable.";
  }
  return "The world is still loading. Entry unlocks when the complete world and collision are ready.";
}

export function hudWorldNotice(state: WorldLoadingState): string | null {
  if (state.phase === "ready") return null;
  if (state.phase === "error") return "World unavailable — navigation limited";
  return "World loading — navigation may not be ready";
}
