import type { GameplayEvent } from "../game/quests/types.js";

export type AppMode = "boot" | "menu" | "playing" | "paused" | "customizing" | "map";
export type MovementMode = "grounded" | "jumping";
export type Season = "spring" | "summer" | "autumn" | "winter";
export type QualityLevel = "low" | "medium" | "high";
export type QualityPreference = QualityLevel | "auto";
export type QualityChangeReason = "manual" | "device-profile" | "performance-pressure" | "headroom-recovered";

export interface QualityStatus {
  preference: QualityPreference;
  activeLevel: QualityLevel;
  deviceCeiling: QualityLevel;
  resolutionScale: number;
  averageFrameMs: number;
  reason: QualityChangeReason;
}
export type NetworkStatus = "offline" | "connecting" | "online" | "degraded";

export type WorldLoadingPhase =
  | "idle"
  | "fetching"
  | "parsing"
  | "data-ready"
  | "building"
  | "ready"
  | "error";

export interface WorldLoadingState {
  phase: WorldLoadingPhase;
  bytesReceived?: number;
  parseMs?: number;
  loadMs?: number;
  buildings?: number;
  landmarks?: number;
  errorSource?: "data" | "runtime";
  errorMessage?: string;
}

export interface PlayerCustomization {
  displayName: string;
  skinTone: string;
  shirtColor: string;
  pantsColor: string;
  hat: "none" | "cap" | "beanie" | "cavalier";
}

export interface PlayerTransform {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  movementMode: MovementMode;
  animation: "idle" | "walk" | "run" | "jump" | "wave";
}

export interface PlaceSnapshot {
  id: string;
  name: string;
  kind: "building" | "area" | "landmark" | "road" | "path" | "water" | "point";
  classification: string;
  importance: number;
  contained: boolean;
  distance: number;
  banner: boolean;
}

export interface QuestProgress {
  discoveredLandmarks: string[];
  betaBridgePaintIndex: number;
}

export interface GameSettings {
  qualityPreference: QualityPreference;
  season: Season;
  timeOfDay: "live" | "dawn" | "day" | "sunset" | "night";
  sound: boolean;
  reducedMotion: boolean;
  firstPerson: boolean;
}

export const DEFAULT_GAME_SETTINGS: GameSettings = {
  qualityPreference: "auto",
  season: "winter",
  timeOfDay: "sunset",
  sound: true,
  reducedMotion: false,
  firstPerson: false,
};

export const NAVIGATION_EXACT_ARRIVAL_OFFSET_METERS = 2;

export type NavigationTeleportArrival = "exact" | "outdoor-approach";

export type NavigationTeleportResult =
  | {
      type: "navigation-teleport-result";
      status: "arrived";
      landmarkId: string;
      landmarkName?: string;
      arrival: NavigationTeleportArrival;
      arrivalOffset: number;
      x: number;
      z: number;
      groundY: number;
    }
  | {
      type: "navigation-teleport-result";
      status: "world-not-ready" | "no-safe-destination";
      landmarkId: string;
      landmarkName?: string;
    };

export type GameEvent =
  | { type: "mode-changed"; mode: AppMode }
  | { type: "landmark-discovered"; landmarkId: string; name: string }
  | { type: "quest-updated" }
  | { type: "gameplay"; event: GameplayEvent }
  | { type: "interaction-available"; id: string; label: string }
  | { type: "interaction-cleared" }
  | { type: "network-status"; status: NetworkStatus }
  | { type: "chat"; id: string; displayName: string; text: string }
  | NavigationTeleportResult
  | { type: "fps-sample"; fps: number; frameMs: number };

export interface GameSnapshot {
  mode: AppMode;
  movementMode: MovementMode;
  player: PlayerTransform;
  settings: GameSettings;
  progress: QuestProgress;
  nearbyPlace?: string;
  place?: PlaceSnapshot;
  onlineCount: number;
  networkStatus: NetworkStatus;
}
