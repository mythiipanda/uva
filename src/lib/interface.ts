import { DEFAULT_GAME_SETTINGS } from "@/types/game";
import type {
  GameEvent,
  GameSettings,
  GameSnapshot,
  PlayerCustomization,
  Season,
  QualityPreference,
} from "@/types/game";

export type EmoteKind = "wave" | "cheer" | "dance" | "point";
export type TouchButton = "jump" | "interact" | "sprint";

/**
 * Every command the interface can ask the engine to perform. The engine
 * implements `dispatch` as it grows; unknown or unsupported commands are
 * dropped silently, so the shell never breaks against an older engine.
 */
export type InterfaceCommand =
  | { type: "enter-grounds" }
  | { type: "pause" }
  | { type: "resume" }
  | { type: "return-to-menu" }
  | { type: "retry-world" }
  | { type: "teleport"; landmarkId: string }
  | { type: "apply-settings"; settings: Partial<GameSettings> }
  | { type: "apply-customization"; customization: PlayerCustomization }
  | { type: "chat"; text: string }
  | { type: "emote"; emote: EmoteKind }
  | { type: "interact" }
  | { type: "touch-move"; x: number; z: number }
  | { type: "touch-button"; button: TouchButton; pressed: boolean };

/**
 * The narrow boundary the shell knows about the engine: start it, dispose it,
 * read a snapshot on demand, and (when the engine provides it) dispatch
 * commands. Events flow the other way through the factory's `emit` callback.
 */
export interface EngineRuntime {
  start(): void;
  dispose(): void;
  snapshot(): GameSnapshot;
  dispatch?: (command: InterfaceCommand) => void;
}

export type EngineFactory = (
  container: HTMLElement,
  emit: (event: GameEvent) => void,
) => EngineRuntime;

export const UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM = "uvaProofHideLocalAvatar";
export const UVA_PROOF_HIDE_NPCS_QUERY_PARAM = "uvaProofHideNpcs";

function proofFlag(raw: string | null): boolean | undefined {
  if (raw === null) return undefined;
  const normalized = raw.trim().toLowerCase();
  if (normalized === "" || normalized === "1" || normalized === "true" || normalized === "yes" || normalized === "on") return true;
  if (normalized === "0" || normalized === "false" || normalized === "no" || normalized === "off") return false;
  return undefined;
}

export function proofEmbedOptionsFromSearch(search: string): { proofHideLocalAvatar?: boolean; proofHideNpcs?: boolean } {
  const params = new URLSearchParams(search);
  const proofHideLocalAvatar = proofFlag(params.get(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM));
  const proofHideNpcs = proofFlag(params.get(UVA_PROOF_HIDE_NPCS_QUERY_PARAM));
  return {
    ...(proofHideLocalAvatar === undefined ? {} : { proofHideLocalAvatar }),
    ...(proofHideNpcs === undefined ? {} : { proofHideNpcs }),
  };
}

/**
 * What parent code wires: the interface's command surface plus on-demand
 * snapshots. `send` is a no-op for commands the mounted engine cannot take.
 */
export interface AppInterface {
  send(command: InterfaceCommand): void;
  snapshot(): GameSnapshot;
}

export function createInterfaceDriver(runtime: EngineRuntime): AppInterface {
  return {
    send: (command) => runtime.dispatch?.(command),
    snapshot: () => runtime.snapshot(),
  };
}

/** Snapshot the shell reads while the engine chunk is still loading. */
const EMPTY_ENGINE_SNAPSHOT: GameSnapshot = {
  mode: "menu",
  movementMode: "grounded",
  player: { x: 0, y: 0, z: 8, yaw: 0, pitch: 0, movementMode: "grounded", animation: "idle" },
  settings: defaultSettings(),
  progress: {
    discoveredLandmarks: [],
    betaBridgePaintIndex: 0,
  },
  onlineCount: 0,
  networkStatus: "offline",
};

/**
 * Production factory: the engine (three.js, world systems) loads as an async
 * chunk in parallel with the first paint instead of joining the entry bundle.
 * Commands sent while the chunk loads are queued and replayed in order once
 * the engine mounts; `start`/`dispose` keep their old semantics.
 */
export const defaultEngineFactory: EngineFactory = (container, emit) => {
  let runtime: EngineRuntime | null = null;
  let started = false;
  let disposed = false;
  const queued: InterfaceCommand[] = [];

  const mount = import("@/game/core/GameEngine")
    .then(({ GameEngine }) => {
      if (disposed) return;
      const proofOptions = proofEmbedOptionsFromSearch(typeof window === "undefined" ? "" : window.location.search);
      const engine = new GameEngine(container, emit, { virtualJoystick: false, ...proofOptions });
      runtime = {
        start: () => engine.start(),
        dispose: () => engine.dispose(),
        snapshot: () => engine.snapshot(),
        dispatch: (command) => engine.dispatch(command),
      };
      for (const command of queued.splice(0)) runtime.dispatch?.(command);
    })
    .catch((error: unknown) => {
      console.error("Unable to load the game engine", error);
    });

  return {
    start: () => {
      started = true;
      void mount
        .then(() => {
          if (started && !disposed) runtime?.start();
        })
        .catch((error: unknown) => {
          console.error("Unable to start the game engine", error);
        });
    },
    dispose: () => {
      disposed = true;
      runtime?.dispose();
    },
    snapshot: () => runtime?.snapshot() ?? EMPTY_ENGINE_SNAPSHOT,
    dispatch: (command) => {
      if (runtime) runtime.dispatch?.(command);
      else queued.push(command);
    },
  };
};

export const UVA = {
  blue: "#232D4B",
  navy: "#141A33",
  ink: "#0B0F22",
  orange: "#E57200",
  orangeBright: "#FF8A12",
  cyan: "#009FDF",
  yellow: "#FDDA24",
  parchment: "#F2EAD6",
  parchmentDim: "#B9B2A0",
} as const;

export const DEFAULT_CUSTOMIZATION: PlayerCustomization = {
  displayName: "Wahoo",
  skinTone: "#C68642",
  shirtColor: "#E57200",
  pantsColor: "#232D4B",
  hat: "cap",
};

export const SKIN_TONES = ["#F6D7B0", "#E8B98A", "#C68642", "#9C6B3F", "#6F4A2F", "#4A3120"];
export const SHIRT_COLORS = ["#E57200", "#232D4B", "#F2EAD6", "#009FDF", "#7A2830", "#3E5C3A", "#555E75", "#232020"];
export const PANTS_COLORS = ["#232D4B", "#1C2E4A", "#4A4038", "#6B7280", "#2F3A2B", "#F2EAD6", "#232020", "#7A2830"];
export const HAT_OPTIONS: Array<{ id: PlayerCustomization["hat"]; label: string }> = [
  { id: "none", label: "No hat" },
  { id: "cap", label: "Ball cap" },
  { id: "beanie", label: "Beanie" },
  { id: "cavalier", label: "Cavalier hat" },
];

export const SEASON_LABEL: Record<Season, string> = {
  spring: "Spring",
  summer: "Summer",
  autumn: "Autumn",
  winter: "Winter",
};

export const QUALITY_LABEL: Record<QualityPreference, string> = {
  auto: "Auto",
  low: "Low",
  medium: "Balanced",
  high: "High",
};

export const TIME_LABEL: Record<GameSettings["timeOfDay"], string> = {
  live: "Live",
  dawn: "Dawn",
  day: "Day",
  sunset: "Sunset",
  night: "Night",
};

export function defaultSettings(): GameSettings {
  const reduced =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return {
    ...DEFAULT_GAME_SETTINGS,
    reducedMotion: reduced,
  };
}
