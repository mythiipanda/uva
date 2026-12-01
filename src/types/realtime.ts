import type { PlayerCustomization, PlayerTransform } from "./game.js";

export interface PlayerIdentity {
  id: string;
  joinedAt: number;
  customization: PlayerCustomization;
}

export type ClientRealtimeMessage =
  | { type: "hello"; customization: PlayerCustomization }
  | { type: "state"; transform: PlayerTransform; sentAt: number }
  | { type: "chat"; text: string; sentAt: number }
  | { type: "emote"; emote: "wave" | "cheer" | "dance" | "point"; sentAt: number }
  | { type: "beta-paint"; paintIndex: number; sentAt: number };

export type ServerRealtimeMessage =
  | { type: "welcome"; id: string; onlineCount: number }
  | { type: "presence"; players: Array<PlayerIdentity & { transform?: PlayerTransform }>; onlineCount: number }
  | { type: "player-joined"; player: PlayerIdentity; onlineCount: number }
  | { type: "player-left"; id: string; onlineCount: number }
  | { type: "player-state"; id: string; transform: PlayerTransform; sentAt: number }
  | { type: "chat"; id: string; displayName: string; text: string; sentAt: number }
  | { type: "emote"; id: string; emote: "wave" | "cheer" | "dance" | "point"; sentAt: number }
  | { type: "beta-paint"; id: string; paintIndex: number; sentAt: number }
  | { type: "error"; code: "rate-limited" | "bad-message"; message: string };

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseServerRealtimeMessage(raw: unknown): ServerRealtimeMessage | null {
  if (!isRecord(raw) || typeof raw.type !== "string") return null;
  return raw as ServerRealtimeMessage;
}
