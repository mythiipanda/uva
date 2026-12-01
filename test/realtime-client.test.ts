import { afterEach, describe, expect, it, vi } from "vitest";
import type { PlayerCustomization, PlayerTransform } from "../src/types/game";
import { computeReconnectDelayMs, createRealtimeClient } from "../src/game/net/client";

const customization: PlayerCustomization = {
  displayName: "Cavalier",
  skinTone: "#c98d64",
  shirtColor: "#e57200",
  pantsColor: "#232d4b",
  hat: "cap",
};

const transform: PlayerTransform = {
  x: 1,
  y: 0,
  z: 2,
  yaw: 0.5,
  pitch: 0,
  movementMode: "grounded",
  animation: "walk",
};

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

afterEach(() => {
  vi.useRealTimers();
});

describe("createRealtimeClient", () => {
  it("sends hello on connect and maintains interpolated remote players", () => {
    const sockets: FakeSocket[] = [];
    const client = createRealtimeClient({
      url: "ws://localhost/api/realtime",
      customization,
      createSocket: socketFactory(sockets),
      autoConnect: false,
      interpolation: { delayMs: 0 },
    });
    const chats: string[] = [];
    client.on("chat", (message) => chats.push(message.text));

    client.connect();
    const socket = sockets[0];
    expect(socket).toBeDefined();
    socket?.open();

    expect(JSON.parse(socket?.sent[0] ?? "{}")).toEqual({ type: "hello", customization });
    socket?.message({ type: "welcome", id: "self", onlineCount: 2 });
    socket?.message({ type: "player-joined", player: { id: "remote", joinedAt: 10, customization }, onlineCount: 2 });
    socket?.message({ type: "player-state", id: "remote", transform, sentAt: 20 });
    socket?.message({ type: "chat", id: "remote", displayName: "Cavalier", text: "wahoowa", sentAt: 30 });

    expect(client.snapshot()).toEqual({ id: "self", status: "online", onlineCount: 2, remotePlayerCount: 1 });
    expect(client.sampleRemotePlayers()[0]?.transform).toEqual(transform);
    expect(chats).toEqual(["wahoowa"]);

    socket?.message({ type: "player-left", id: "remote", onlineCount: 1 });
    expect(client.sampleRemotePlayers()).toEqual([]);
    client.disconnect();
  });

  it("reconnects with capped exponential backoff and then degrades to offline", () => {
    vi.useFakeTimers();
    const sockets: FakeSocket[] = [];
    const client = createRealtimeClient({
      url: "ws://localhost/api/realtime",
      customization,
      createSocket: socketFactory(sockets),
      autoConnect: false,
      reconnect: { initialDelayMs: 100, maxDelayMs: 250, maxAttempts: 2 },
    });
    const statuses: string[] = [];
    client.on("status", (status) => statuses.push(status));

    client.connect();
    sockets[0]?.close();
    expect(client.snapshot().status).toBe("degraded");
    vi.advanceTimersByTime(99);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);

    sockets[1]?.close();
    vi.advanceTimersByTime(199);
    expect(sockets).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(3);

    sockets[2]?.close();
    expect(client.snapshot().status).toBe("offline");
    expect(statuses).toEqual(["connecting", "degraded", "connecting", "degraded", "connecting", "offline"]);
    client.disconnect();
  });

  it("resets the reconnect attempt count after a successful connection", () => {
    vi.useFakeTimers();
    const sockets: FakeSocket[] = [];
    const client = createRealtimeClient({
      url: "ws://localhost/api/realtime",
      customization,
      createSocket: socketFactory(sockets),
      autoConnect: false,
      reconnect: { initialDelayMs: 100, maxDelayMs: 250, maxAttempts: 1 },
    });

    client.connect();
    sockets[0]?.close();
    vi.advanceTimersByTime(100);
    expect(sockets).toHaveLength(2);
    sockets[1]?.open();
    expect(client.snapshot().status).toBe("online");

    sockets[1]?.close();
    vi.advanceTimersByTime(100);
    expect(sockets).toHaveLength(3);
    expect(client.snapshot().status).toBe("connecting");
    client.disconnect();
  });

  it("computes capped exponential delays", () => {
    const options = { initialDelayMs: 500, maxDelayMs: 2000, maxAttempts: 8 };
    expect(computeReconnectDelayMs(1, options)).toBe(500);
    expect(computeReconnectDelayMs(2, options)).toBe(1000);
    expect(computeReconnectDelayMs(3, options)).toBe(2000);
    expect(computeReconnectDelayMs(4, options)).toBe(2000);
  });
});
