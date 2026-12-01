import { describe, expect, it } from "vitest";
import type { PlayerCustomization, PlayerTransform } from "../src/types/game";
import {
  REALTIME_MAX_CHAT_LENGTH,
  validateClientRealtimeMessage,
  validateServerRealtimeMessage,
} from "../src/game/net/protocol";

const customization: PlayerCustomization = {
  displayName: "Cavalier",
  skinTone: "#c98d64",
  shirtColor: "#e57200",
  pantsColor: "#232d4b",
  hat: "cap",
};

const transform: PlayerTransform = {
  x: 12,
  y: 1.5,
  z: -30,
  yaw: 1.2,
  pitch: 0.1,
  movementMode: "grounded",
  animation: "walk",
};

describe("realtime client message validation", () => {
  it("accepts every wire message in the client union", () => {
    expect(validateClientRealtimeMessage({ type: "hello", customization })).toEqual({ type: "hello", customization });
    expect(validateClientRealtimeMessage({ type: "state", transform, sentAt: 10 })).toEqual({
      type: "state",
      transform,
      sentAt: 10,
    });
    expect(validateClientRealtimeMessage({ type: "chat", text: "wahoowa", sentAt: 10 })).toEqual({
      type: "chat",
      text: "wahoowa",
      sentAt: 10,
    });
    expect(validateClientRealtimeMessage({ type: "emote", emote: "wave", sentAt: 10 })).toEqual({
      type: "emote",
      emote: "wave",
      sentAt: 10,
    });
    expect(validateClientRealtimeMessage({ type: "beta-paint", paintIndex: 3, sentAt: 10 })).toEqual({
      type: "beta-paint",
      paintIndex: 3,
      sentAt: 10,
    });
  });

  it("rejects malformed and oversized chat text", () => {
    expect(validateClientRealtimeMessage({ type: "chat", text: "", sentAt: 10 })).toBeNull();
    expect(validateClientRealtimeMessage({ type: "chat", text: "   ", sentAt: 10 })).toBeNull();
    expect(validateClientRealtimeMessage({ type: "chat", text: "line\nbreak", sentAt: 10 })).toBeNull();
    expect(
      validateClientRealtimeMessage({ type: "chat", text: "x".repeat(REALTIME_MAX_CHAT_LENGTH + 1), sentAt: 10 }),
    ).toBeNull();
  });

  it("rejects unknown fields and wrong enum values", () => {
    expect(validateClientRealtimeMessage({ type: "emote", emote: "shrug", sentAt: 10 })).toBeNull();
    expect(validateClientRealtimeMessage({ type: "chat", text: "hello", sentAt: 10, extra: true })).toBeNull();
    expect(validateClientRealtimeMessage({ type: "hello", customization: { ...customization, hat: "mortarboard" } })).toBeNull();
  });

  it("rejects non-finite and impossible transforms", () => {
    expect(validateClientRealtimeMessage({ type: "state", transform: { ...transform, x: Number.NaN }, sentAt: 10 })).toBeNull();
    expect(validateClientRealtimeMessage({ type: "state", transform: { ...transform, x: 5001 }, sentAt: 10 })).toBeNull();
    expect(validateClientRealtimeMessage({ type: "state", transform: { ...transform, y: 501 }, sentAt: 10 })).toBeNull();
    expect(
      validateClientRealtimeMessage({ type: "state", transform: { ...transform, movementMode: "flying" }, sentAt: 10 }),
    ).toBeNull();
  });

  it("rejects invalid beta paint values", () => {
    expect(validateClientRealtimeMessage({ type: "beta-paint", paintIndex: -1, sentAt: 10 })).toBeNull();
    expect(validateClientRealtimeMessage({ type: "beta-paint", paintIndex: 1.5, sentAt: 10 })).toBeNull();
    expect(validateClientRealtimeMessage({ type: "beta-paint", paintIndex: 64, sentAt: 10 })).toBeNull();
  });
});

describe("realtime server message validation", () => {
  it("accepts a full presence snapshot", () => {
    const message = {
      type: "presence",
      players: [{ id: "player-a", joinedAt: 100, customization, transform }],
      onlineCount: 1,
    };
    expect(validateServerRealtimeMessage(message)).toEqual(message);
  });

  it("rejects invalid nested presence data", () => {
    expect(
      validateServerRealtimeMessage({
        type: "presence",
        players: [{ id: "player-a", joinedAt: 100, customization: { ...customization, displayName: "" } }],
        onlineCount: 1,
      }),
    ).toBeNull();
  });

  it("rejects extra fields and malformed error codes", () => {
    expect(validateServerRealtimeMessage({ type: "welcome", id: "player-a", onlineCount: 1, extra: true })).toBeNull();
    expect(validateServerRealtimeMessage({ type: "error", code: "offline", message: "bad" })).toBeNull();
  });
});
