import type { PlayerCustomization, PlayerTransform } from "../../types/game.js";
import type { ClientRealtimeMessage, PlayerIdentity, ServerRealtimeMessage } from "../../types/realtime.js";
import { isRecord } from "../../types/realtime.js";

export const REALTIME_MAX_CLIENT_MESSAGE_BYTES = 4096;
export const REALTIME_MAX_SERVER_MESSAGE_BYTES = 65536;
export const REALTIME_MAX_CHAT_LENGTH = 280;
export const REALTIME_MAX_DISPLAY_NAME_LENGTH = 32;
export const REALTIME_MAX_CLIENTS_PER_INSTANCE = 100;
export const REALTIME_MAX_PAINT_INDEX = 63;

const HATS = ["none", "cap", "beanie", "cavalier"] as const;
const MOVEMENT_MODES = ["grounded", "jumping", "gliding", "grappling", "riding", "mantling"] as const;
const ANIMATIONS = ["idle", "walk", "run", "jump", "glide", "wave", "ride", "roll"] as const;
const EMOTES = ["wave", "cheer", "dance", "point"] as const;
const ERROR_CODES = ["rate-limited", "bad-message"] as const;

type RealtimeEmote = Extract<ClientRealtimeMessage, { type: "emote" }>["emote"];
type PresencePlayer = PlayerIdentity & { transform?: PlayerTransform };

function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isSentAt(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0;
}

function isOnlineCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 10000;
}

function hasControlCharacters(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0);
    if (codePoint !== undefined && (codePoint < 32 || codePoint === 127)) return true;
  }
  return false;
}

function isBoundedText(value: unknown, maxLength: number): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= maxLength &&
    value.trim().length > 0 &&
    !hasControlCharacters(value)
  );
}

function isValidId(value: unknown): value is string {
  return isBoundedText(value, 64);
}

function isHat(value: unknown): value is PlayerCustomization["hat"] {
  return typeof value === "string" && (HATS as readonly string[]).includes(value);
}

function isMovementMode(value: unknown): value is PlayerTransform["movementMode"] {
  return typeof value === "string" && (MOVEMENT_MODES as readonly string[]).includes(value);
}

function isAnimation(value: unknown): value is PlayerTransform["animation"] {
  return typeof value === "string" && (ANIMATIONS as readonly string[]).includes(value);
}

function isEmote(value: unknown): value is RealtimeEmote {
  return typeof value === "string" && (EMOTES as readonly string[]).includes(value);
}

function isRealtimeErrorCode(value: unknown): value is "rate-limited" | "bad-message" {
  return typeof value === "string" && (ERROR_CODES as readonly string[]).includes(value);
}

function isPaintIndex(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= REALTIME_MAX_PAINT_INDEX;
}

export function validatePlayerCustomization(value: unknown): PlayerCustomization | null {
  if (!isRecord(value) || !hasOnlyKeys(value, ["displayName", "skinTone", "shirtColor", "pantsColor", "hat"])) {
    return null;
  }
  const displayName = value.displayName;
  const skinTone = value.skinTone;
  const shirtColor = value.shirtColor;
  const pantsColor = value.pantsColor;
  const hat = value.hat;
  if (
    !isBoundedText(displayName, REALTIME_MAX_DISPLAY_NAME_LENGTH) ||
    !isBoundedText(skinTone, 32) ||
    !isBoundedText(shirtColor, 32) ||
    !isBoundedText(pantsColor, 32) ||
    !isHat(hat)
  ) {
    return null;
  }
  return { displayName, skinTone, shirtColor, pantsColor, hat };
}

export function validatePlayerTransform(value: unknown): PlayerTransform | null {
  if (!isRecord(value) || !hasOnlyKeys(value, ["x", "y", "z", "yaw", "pitch", "movementMode", "animation"])) {
    return null;
  }
  const x = value.x;
  const y = value.y;
  const z = value.z;
  const yaw = value.yaw;
  const pitch = value.pitch;
  const movementMode = value.movementMode;
  const animation = value.animation;
  if (
    !isFiniteNumber(x) ||
    !isFiniteNumber(y) ||
    !isFiniteNumber(z) ||
    !isFiniteNumber(yaw) ||
    !isFiniteNumber(pitch) ||
    Math.abs(x) > 5000 ||
    Math.abs(z) > 5000 ||
    y < -100 ||
    y > 500 ||
    !isMovementMode(movementMode) ||
    !isAnimation(animation)
  ) {
    return null;
  }
  return { x, y, z, yaw, pitch, movementMode, animation };
}

function validatePlayerIdentity(value: unknown): PlayerIdentity | null {
  if (!isRecord(value) || !hasOnlyKeys(value, ["id", "joinedAt", "customization"])) return null;
  const id = value.id;
  const joinedAt = value.joinedAt;
  const customization = validatePlayerCustomization(value.customization);
  if (!isValidId(id) || !isSentAt(joinedAt) || !customization) return null;
  return { id, joinedAt, customization };
}

function validatePresencePlayer(value: unknown): PresencePlayer | null {
  if (!isRecord(value)) return null;
  const hasTransform = Object.prototype.hasOwnProperty.call(value, "transform");
  const expectedKeys = hasTransform ? ["id", "joinedAt", "customization", "transform"] : ["id", "joinedAt", "customization"];
  if (!hasOnlyKeys(value, expectedKeys)) return null;
  const identity = validatePlayerIdentity({ id: value.id, joinedAt: value.joinedAt, customization: value.customization });
  if (!identity) return null;
  if (!hasTransform) return identity;
  const transform = validatePlayerTransform(value.transform);
  if (!transform) return null;
  return { ...identity, transform };
}

export function validateClientRealtimeMessage(value: unknown): ClientRealtimeMessage | null {
  if (!isRecord(value) || typeof value.type !== "string") return null;

  switch (value.type) {
    case "hello": {
      if (!hasOnlyKeys(value, ["type", "customization"])) return null;
      const customization = validatePlayerCustomization(value.customization);
      return customization ? { type: "hello", customization } : null;
    }
    case "state": {
      if (!hasOnlyKeys(value, ["type", "transform", "sentAt"])) return null;
      const transform = validatePlayerTransform(value.transform);
      const sentAt = value.sentAt;
      return transform && isSentAt(sentAt) ? { type: "state", transform, sentAt } : null;
    }
    case "chat": {
      if (!hasOnlyKeys(value, ["type", "text", "sentAt"])) return null;
      const text = value.text;
      const sentAt = value.sentAt;
      return isBoundedText(text, REALTIME_MAX_CHAT_LENGTH) && isSentAt(sentAt) ? { type: "chat", text, sentAt } : null;
    }
    case "emote": {
      if (!hasOnlyKeys(value, ["type", "emote", "sentAt"])) return null;
      const emote = value.emote;
      const sentAt = value.sentAt;
      return isEmote(emote) && isSentAt(sentAt) ? { type: "emote", emote, sentAt } : null;
    }
    case "beta-paint": {
      if (!hasOnlyKeys(value, ["type", "paintIndex", "sentAt"])) return null;
      const paintIndex = value.paintIndex;
      const sentAt = value.sentAt;
      return isPaintIndex(paintIndex) && isSentAt(sentAt) ? { type: "beta-paint", paintIndex, sentAt } : null;
    }
    default:
      return null;
  }
}

export function validateServerRealtimeMessage(value: unknown): ServerRealtimeMessage | null {
  if (!isRecord(value) || typeof value.type !== "string") return null;

  switch (value.type) {
    case "welcome": {
      if (!hasOnlyKeys(value, ["type", "id", "onlineCount"])) return null;
      const id = value.id;
      const onlineCount = value.onlineCount;
      return isValidId(id) && isOnlineCount(onlineCount) ? { type: "welcome", id, onlineCount } : null;
    }
    case "presence": {
      if (!hasOnlyKeys(value, ["type", "players", "onlineCount"])) return null;
      const playersValue = value.players;
      const onlineCount = value.onlineCount;
      if (!Array.isArray(playersValue) || playersValue.length > REALTIME_MAX_CLIENTS_PER_INSTANCE || !isOnlineCount(onlineCount)) {
        return null;
      }
      const players: PresencePlayer[] = [];
      for (const playerValue of playersValue) {
        const player = validatePresencePlayer(playerValue);
        if (!player) return null;
        players.push(player);
      }
      return { type: "presence", players, onlineCount };
    }
    case "player-joined": {
      if (!hasOnlyKeys(value, ["type", "player", "onlineCount"])) return null;
      const player = validatePlayerIdentity(value.player);
      const onlineCount = value.onlineCount;
      return player && isOnlineCount(onlineCount) ? { type: "player-joined", player, onlineCount } : null;
    }
    case "player-left": {
      if (!hasOnlyKeys(value, ["type", "id", "onlineCount"])) return null;
      const id = value.id;
      const onlineCount = value.onlineCount;
      return isValidId(id) && isOnlineCount(onlineCount) ? { type: "player-left", id, onlineCount } : null;
    }
    case "player-state": {
      if (!hasOnlyKeys(value, ["type", "id", "transform", "sentAt"])) return null;
      const id = value.id;
      const transform = validatePlayerTransform(value.transform);
      const sentAt = value.sentAt;
      return isValidId(id) && transform && isSentAt(sentAt) ? { type: "player-state", id, transform, sentAt } : null;
    }
    case "chat": {
      if (!hasOnlyKeys(value, ["type", "id", "displayName", "text", "sentAt"])) return null;
      const id = value.id;
      const displayName = value.displayName;
      const text = value.text;
      const sentAt = value.sentAt;
      return isValidId(id) &&
        isBoundedText(displayName, REALTIME_MAX_DISPLAY_NAME_LENGTH) &&
        isBoundedText(text, REALTIME_MAX_CHAT_LENGTH) &&
        isSentAt(sentAt)
        ? { type: "chat", id, displayName, text, sentAt }
        : null;
    }
    case "emote": {
      if (!hasOnlyKeys(value, ["type", "id", "emote", "sentAt"])) return null;
      const id = value.id;
      const emote = value.emote;
      const sentAt = value.sentAt;
      return isValidId(id) && isEmote(emote) && isSentAt(sentAt) ? { type: "emote", id, emote, sentAt } : null;
    }
    case "beta-paint": {
      if (!hasOnlyKeys(value, ["type", "id", "paintIndex", "sentAt"])) return null;
      const id = value.id;
      const paintIndex = value.paintIndex;
      const sentAt = value.sentAt;
      return isValidId(id) && isPaintIndex(paintIndex) && isSentAt(sentAt)
        ? { type: "beta-paint", id, paintIndex, sentAt }
        : null;
    }
    case "error": {
      if (!hasOnlyKeys(value, ["type", "code", "message"])) return null;
      const code = value.code;
      const message = value.message;
      return isRealtimeErrorCode(code) && isBoundedText(message, 200) ? { type: "error", code, message } : null;
    }
    default:
      return null;
  }
}
