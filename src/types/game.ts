import type { GameplayEvent } from "../game/quests/types.js";

export type AppMode = "boot" | "menu" | "playing" | "paused" | "customizing" | "map";
export type MovementMode = "grounded" | "jumping" | "gliding" | "grappling" | "riding" | "mantling";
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
  animation: "idle" | "walk" | "run" | "jump" | "glide" | "wave" | "ride" | "roll";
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
  foundSevenMarks: string[];
  unlockedGlide: boolean;
  unlockedFoamSaber: boolean;
  bestTimesMs: Record<string, number>;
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

export type GameEvent =
  | { type: "mode-changed"; mode: AppMode }
  | { type: "landmark-discovered"; landmarkId: string; name: string }
  | { type: "quest-updated" }
  | { type: "gameplay"; event: GameplayEvent }
  | { type: "interaction-available"; id: string; label: string }
  | { type: "interaction-cleared" }
  | { type: "network-status"; status: NetworkStatus }
  | { type: "chat"; id: string; displayName: string; text: string }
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
