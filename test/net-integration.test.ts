import { describe, expect, it } from "vitest";
import { createRemotePlayerManager } from "../src/game/core/remote-players";
import { createRealtimeClient, realtimeWebSocketUrl } from "../src/game/net/client";
import type { PlayerCustomization, PlayerTransform } from "../src/types/game";
import type { PlayerIdentity } from "../src/types/realtime";

const customization: PlayerCustomization = {
  displayName: "Cavalier",
  skinTone: "#c98d64",
  shirtColor: "#e57200",
  pantsColor: "#232d4b",
  hat: "cap",
};

function identity(id: string, name = id): PlayerIdentity {
  return { id, joinedAt: 1000, customization: { ...customization, displayName: name } };
}

function transform(x: number, z: number, animation: PlayerTransform["animation"] = "idle"): PlayerTransform {
  return { x, y: 0, z, yaw: 0.5, pitch: 0, movementMode: "grounded", animation };
}

class FakeSocket {
  readyState = 0;
  readonly sent: string[] = [];
  private readonly listeners = new Map<string, Set<(event: unknown) => void>>();

  addEventListener(type: string, listener: (event: unknown) => void): void {
    const listeners = this.listeners.get(type) ?? new Set<(event: unknown) => void>();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.emit("close", {});
  }

  open(): void {
    this.readyState = 1;
    this.emit("open", {});
  }

  message(value: unknown): void {
    this.emit("message", { data: JSON.stringify(value) });
  }

  private emit(type: string, event: unknown): void {
    for (const listener of Array.from(this.listeners.get(type) ?? [])) listener(event);
  }
}

function socketFactory(sockets: FakeSocket[]): (url: string) => WebSocket {
  return () => {
    const socket = new FakeSocket();
    sockets.push(socket);
    return socket as unknown as WebSocket;
  };
}

describe("realtimeWebSocketUrl", () => {
  it("maps the page protocol onto the ws scheme", () => {
    expect(realtimeWebSocketUrl({ protocol: "https:", host: "uva.example.com" })).toBe(
      "wss://uva.example.com/api/realtime",
    );
    expect(realtimeWebSocketUrl({ protocol: "http:", host: "localhost:5173" })).toBe(
      "ws://localhost:5173/api/realtime",
    );
  });
});

describe("remote player manager over a realtime client", () => {
  function setup(nowRef: { value: number }, staleMs = 20_000) {
    const manager = createRemotePlayerManager({
      interpolationDelayMs: 0,
      staleMs,
      nameTags: false,
      now: () => nowRef.value,
    });
    const sockets: FakeSocket[] = [];
    const client = createRealtimeClient({
      url: "ws://localhost/api/realtime",
      customization,
      createSocket: socketFactory(sockets),
      autoConnect: false,
    });
    const detach = manager.attach(client);
    client.connect();
    const socket = sockets[0];
    expect(socket).toBeDefined();
    socket?.open();
    return { manager, client, socket, detach };
  }

  it("renders presence players with seeded transforms and skips self", () => {
    const now = { value: 10_000 };
    const { manager, socket } = setup(now);
    socket?.message({ type: "welcome", id: "self", onlineCount: 2 });
    socket?.message({
      type: "presence",
      onlineCount: 2,
      players: [identity("self"), { ...identity("remote-a", "Alpha"), transform: transform(3, -4, "walk") }],
    });

    expect(manager.size).toBe(1);
    expect(manager.has("self")).toBe(false);
    const remote = manager.transformOf("remote-a");
    expect(remote).not.toBeNull();
    manager.update(0.016);
    const rendered = manager.transformOf("remote-a");
    expect(rendered).toMatchObject({ x: 3, z: -4, animation: "walk" });
    expect(manager.group.children).toHaveLength(1);
    manager.dispose();
  });

  it("interpolates between the two most recent state samples", () => {
    const now = { value: 10_000 };
    const { manager, socket } = setup(now);
    socket?.message({ type: "welcome", id: "self", onlineCount: 2 });
    socket?.message({ type: "player-joined", player: identity("remote-a"), onlineCount: 2 });

    expect(manager.transformOf("remote-a")).toBeNull();

    socket?.message({ type: "player-state", id: "remote-a", transform: transform(0, 0, "walk"), sentAt: 1 });
    now.value = 10_100;
    socket?.message({ type: "player-state", id: "remote-a", transform: transform(10, 0, "run"), sentAt: 2 });

    now.value = 10_040;
    manager.update(0.016);
    const mid = manager.transformOf("remote-a");
    expect(mid).toMatchObject({ x: 4, animation: "walk" });

    now.value = 10_100;
    manager.update(0.016);
    expect(manager.transformOf("remote-a")).toMatchObject({ x: 10, animation: "run" });
    manager.dispose();
  });

  it("drops out-of-order transforms instead of rewinding the avatar", () => {
    const now = { value: 10_000 };
    const { manager, socket } = setup(now);
    socket?.message({ type: "welcome", id: "self", onlineCount: 2 });
    socket?.message({ type: "player-joined", player: identity("remote-a"), onlineCount: 2 });
    socket?.message({ type: "player-state", id: "remote-a", transform: transform(10, 0), sentAt: 5 });
    socket?.message({ type: "player-state", id: "remote-a", transform: transform(-10, 0), sentAt: 4 });

    now.value = 10_100;
    manager.update(0.016);
    expect(manager.transformOf("remote-a")?.x).toBe(10);
    manager.dispose();
  });

  it("removes players on player-left and reconciles against presence", () => {
    const now = { value: 10_000 };
    const { manager, socket } = setup(now);
    socket?.message({ type: "welcome", id: "self", onlineCount: 3 });
    socket?.message({ type: "player-joined", player: identity("remote-a"), onlineCount: 2 });
    socket?.message({ type: "player-joined", player: identity("remote-b"), onlineCount: 3 });
    expect(manager.size).toBe(2);

    socket?.message({ type: "player-left", id: "remote-a", onlineCount: 2 });
    expect(manager.size).toBe(1);
    expect(manager.has("remote-a")).toBe(false);

    socket?.message({ type: "presence", onlineCount: 1, players: [identity("self")] });
    expect(manager.size).toBe(0);
    expect(manager.group.children).toHaveLength(0);
    manager.dispose();
  });

  it("evicts players that go silent beyond the stale window", () => {
    const now = { value: 10_000 };
    const { manager, socket } = setup(now, 5_000);
    socket?.message({ type: "welcome", id: "self", onlineCount: 2 });
    socket?.message({
      type: "presence",
      onlineCount: 2,
      players: [{ ...identity("remote-a"), transform: transform(1, 1) }],
    });
    manager.update(0.016);
    expect(manager.has("remote-a")).toBe(true);

    now.value += 5_001;
    manager.update(0.016);
    expect(manager.has("remote-a")).toBe(false);
    manager.dispose();
  });

  it("overrides the sampled animation while a wire emote is active", () => {
    const now = { value: 10_000 };
    const { manager, socket } = setup(now);
    socket?.message({ type: "welcome", id: "self", onlineCount: 2 });
    socket?.message({
      type: "presence",
      onlineCount: 2,
      players: [{ ...identity("remote-a"), transform: transform(0, 0, "idle") }],
    });
    socket?.message({ type: "emote", id: "remote-a", emote: "cheer", sentAt: 20 });

    now.value = 10_100;
    manager.update(0.016);
    expect(manager.transformOf("remote-a")?.animation).toBe("jump");

    now.value = 12_000;
    manager.update(0.016);
    expect(manager.transformOf("remote-a")?.animation).toBe("idle");
    manager.dispose();
  });

  it("clears every avatar when detached and cleared", () => {
    const now = { value: 10_000 };
    const { manager, socket, detach } = setup(now);
    socket?.message({ type: "welcome", id: "self", onlineCount: 2 });
    socket?.message({ type: "player-joined", player: identity("remote-a"), onlineCount: 2 });
    detach();
    socket?.message({ type: "player-joined", player: identity("remote-b"), onlineCount: 3 });
    expect(manager.size).toBe(1);
    manager.clear();
    expect(manager.size).toBe(0);
    expect(manager.group.children).toHaveLength(0);
    manager.dispose();
  });
});

describe("outbound transform throttling through the client", () => {
  it("sends at most one state message per interval", () => {
    const sockets: FakeSocket[] = [];
    const client = createRealtimeClient({
      url: "ws://localhost/api/realtime",
      customization,
      createSocket: socketFactory(sockets),
      autoConnect: false,
      transformIntervalMs: 100,
    });
    client.connect();
    const socket = sockets[0];
    socket?.open();

    expect(client.sendTransform(transform(0, 0), 1_000)).toBe(true);
    expect(client.sendTransform(transform(1, 0), 1_050)).toBe(false);
    expect(client.sendTransform(transform(2, 0), 1_100)).toBe(true);
    const states = socket?.sent.filter((raw) => JSON.parse(raw).type === "state") ?? [];
    expect(states).toHaveLength(2);
    client.disconnect();
  });
});
