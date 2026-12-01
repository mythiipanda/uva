import type { PlayerCustomization, PlayerTransform } from "../../types/game";
import type { ClientRealtimeMessage, PlayerIdentity, ServerRealtimeMessage } from "../../types/realtime";
import { TransformInterpolationBuffer, type InterpolationOptions } from "./interpolation";
import {
  REALTIME_MAX_CLIENT_MESSAGE_BYTES,
  REALTIME_MAX_SERVER_MESSAGE_BYTES,
  validateClientRealtimeMessage,
  validatePlayerCustomization,
  validateServerRealtimeMessage,
} from "./protocol";

export type RealtimeConnectionStatus = "offline" | "connecting" | "online" | "degraded";

type ServerMessage<Type extends ServerRealtimeMessage["type"]> = Extract<ServerRealtimeMessage, { type: Type }>;
type RealtimeListener<Payload> = (payload: Payload) => void;
type AnyRealtimeListener = (payload: RealtimeClientEventMap[keyof RealtimeClientEventMap]) => void;

export interface RealtimeClientEventMap {
  status: RealtimeConnectionStatus;
  welcome: ServerMessage<"welcome">;
  presence: ServerMessage<"presence">;
  "player-joined": ServerMessage<"player-joined">;
  "player-left": ServerMessage<"player-left">;
  "player-state": ServerMessage<"player-state">;
  chat: ServerMessage<"chat">;
  emote: ServerMessage<"emote">;
  "beta-paint": ServerMessage<"beta-paint">;
  error: ServerMessage<"error">;
}

export interface ReconnectOptions {
  initialDelayMs: number;
  maxDelayMs: number;
  maxAttempts: number;
}

export interface RealtimeClientOptions {
  url: string;
  customization: PlayerCustomization;
  createSocket?: (url: string) => WebSocket;
  autoConnect?: boolean;
  reconnect?: Partial<ReconnectOptions>;
  interpolation?: Partial<InterpolationOptions>;
  transformIntervalMs?: number;
}

export interface RemotePlayerSnapshot extends PlayerIdentity {
  transform: PlayerTransform | null;
}

export interface RealtimeClientSnapshot {
  id: string | null;
  status: RealtimeConnectionStatus;
  onlineCount: number;
  remotePlayerCount: number;
}

export interface RealtimeClient {
  connect(): void;
  disconnect(): void;
  setCustomization(customization: PlayerCustomization): boolean;
  sendTransform(transform: PlayerTransform, sentAt?: number): boolean;
  sendChat(text: string, sentAt?: number): boolean;
  sendEmote(emote: "wave" | "cheer" | "dance" | "point", sentAt?: number): boolean;
  sendBetaPaint(paintIndex: number, sentAt?: number): boolean;
  sampleRemotePlayers(now?: number): RemotePlayerSnapshot[];
  snapshot(): RealtimeClientSnapshot;
  on<EventName extends keyof RealtimeClientEventMap>(
    eventName: EventName,
    listener: RealtimeListener<RealtimeClientEventMap[EventName]>,
  ): () => void;
}

export const DEFAULT_RECONNECT_OPTIONS: ReconnectOptions = {
  initialDelayMs: 500,
  maxDelayMs: 8000,
  maxAttempts: 8,
};

const SOCKET_OPEN = 1;
const textEncoder = new TextEncoder();

export function computeReconnectDelayMs(attempt: number, options: ReconnectOptions = DEFAULT_RECONNECT_OPTIONS): number {
  const exponent = Math.max(0, attempt - 1);
  return Math.min(options.maxDelayMs, options.initialDelayMs * 2 ** exponent);
}

export function realtimeWebSocketUrl(location: { protocol: string; host: string }): string {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${location.host}/api/realtime`;
}

class BrowserRealtimeClient implements RealtimeClient {
  private readonly url: string;
  private readonly createSocket: (url: string) => WebSocket;
  private readonly reconnect: ReconnectOptions;
  private readonly interpolation: Partial<InterpolationOptions>;
  private readonly transformIntervalMs: number;
  private readonly listeners = new Map<keyof RealtimeClientEventMap, Set<AnyRealtimeListener>>();
  private customization: PlayerCustomization;
  private socket: WebSocket | null = null;
  private removeSocketListeners: (() => void) | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private manuallyClosed = false;
  private status: RealtimeConnectionStatus = "offline";
  private id: string | null = null;
  private onlineCount = 0;
  private lastTransformSentAt: number | null = null;
  private readonly remotePlayers = new Map<string, PlayerIdentity>();
  private readonly interpolationBuffers = new Map<string, TransformInterpolationBuffer>();

  constructor(options: RealtimeClientOptions) {
    this.url = options.url;
    this.createSocket = options.createSocket ?? ((url) => new WebSocket(url));
    this.customization = options.customization;
    this.reconnect = { ...DEFAULT_RECONNECT_OPTIONS, ...options.reconnect };
    this.interpolation = options.interpolation ?? {};
    this.transformIntervalMs = options.transformIntervalMs ?? 100;
  }

  connect(): void {
    if (this.status === "online" || this.status === "connecting") return;
    this.clearReconnectTimer();
    this.manuallyClosed = false;
    this.reconnectAttempts = 0;
    this.openSocket();
  }

  disconnect(): void {
    this.manuallyClosed = true;
    this.clearReconnectTimer();
    this.closeSocket();
    this.clearRemotePlayers();
    this.id = null;
    this.onlineCount = 0;
    this.setStatus("offline");
  }

  setCustomization(customization: PlayerCustomization): boolean {
    if (!validatePlayerCustomization(customization)) return false;
    this.customization = { ...customization };
    if (this.status !== "online") return true;
    return this.sendMessage({ type: "hello", customization: this.customization });
  }

  sendTransform(transform: PlayerTransform, sentAt = Date.now()): boolean {
    if (this.lastTransformSentAt !== null && sentAt - this.lastTransformSentAt < this.transformIntervalMs) return false;
    const sent = this.sendMessage({ type: "state", transform, sentAt });
    if (sent) this.lastTransformSentAt = sentAt;
    return sent;
  }

  sendChat(text: string, sentAt = Date.now()): boolean {
    return this.sendMessage({ type: "chat", text, sentAt });
  }

  sendEmote(emote: "wave" | "cheer" | "dance" | "point", sentAt = Date.now()): boolean {
    return this.sendMessage({ type: "emote", emote, sentAt });
  }

  sendBetaPaint(paintIndex: number, sentAt = Date.now()): boolean {
    return this.sendMessage({ type: "beta-paint", paintIndex, sentAt });
  }

  sampleRemotePlayers(now = Date.now()): RemotePlayerSnapshot[] {
    return Array.from(this.remotePlayers.values()).map((identity) => ({
      ...identity,
      transform: this.interpolationBuffers.get(identity.id)?.sample(now) ?? null,
    }));
  }

  snapshot(): RealtimeClientSnapshot {
    return {
      id: this.id,
      status: this.status,
      onlineCount: this.onlineCount,
      remotePlayerCount: this.remotePlayers.size,
    };
  }

  on<EventName extends keyof RealtimeClientEventMap>(
    eventName: EventName,
    listener: RealtimeListener<RealtimeClientEventMap[EventName]>,
  ): () => void {
    const existing = this.listeners.get(eventName) ?? new Set<AnyRealtimeListener>();
    const stored = listener as AnyRealtimeListener;
    existing.add(stored);
    this.listeners.set(eventName, existing);
    return () => {
      existing.delete(stored);
      if (existing.size === 0) this.listeners.delete(eventName);
    };
  }

  private openSocket(): void {
    this.closeSocket();
    this.setStatus("connecting");

    let socket: WebSocket;
    try {
      socket = this.createSocket(this.url);
    } catch {
      this.scheduleReconnect();
      return;
    }

    this.socket = socket;
    const onOpen = (): void => {
      if (this.socket !== socket) return;
      this.reconnectAttempts = 0;
      this.setStatus("online");
      this.sendMessage({ type: "hello", customization: this.customization });
    };
    const onMessage = (event: MessageEvent): void => {
      if (this.socket === socket) this.handleSocketMessage(event);
    };
    const onClose = (): void => {
      if (this.socket !== socket) return;
      this.removeSocketListeners?.();
      this.removeSocketListeners = null;
      this.socket = null;
      if (!this.manuallyClosed) this.scheduleReconnect();
    };
    const onError = (): void => {
      if (this.socket === socket && socket.readyState !== SOCKET_OPEN) this.setStatus("degraded");
    };

    socket.addEventListener("open", onOpen);
    socket.addEventListener("message", onMessage);
    socket.addEventListener("close", onClose);
    socket.addEventListener("error", onError);
    this.removeSocketListeners = () => {
      socket.removeEventListener("open", onOpen);
      socket.removeEventListener("message", onMessage);
      socket.removeEventListener("close", onClose);
      socket.removeEventListener("error", onError);
    };
  }

  private closeSocket(): void {
    const socket = this.socket;
    this.removeSocketListeners?.();
    this.removeSocketListeners = null;
    this.socket = null;
    if (!socket) return;
    try {
      socket.close();
    } catch {
      return;
    }
  }

  private scheduleReconnect(): void {
    this.clearRemotePlayers();
    if (this.reconnectAttempts >= this.reconnect.maxAttempts) {
      this.setStatus("offline");
      return;
    }

    this.reconnectAttempts += 1;
    const delayMs = computeReconnectDelayMs(this.reconnectAttempts, this.reconnect);
    this.setStatus("degraded");
    this.clearReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.manuallyClosed) this.openSocket();
    }, delayMs);
  }

  private clearReconnectTimer(): void {
    if (!this.reconnectTimer) return;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  private sendMessage(message: ClientRealtimeMessage): boolean {
    if (!validateClientRealtimeMessage(message)) return false;
    const socket = this.socket;
    if (!socket || this.status !== "online" || socket.readyState !== SOCKET_OPEN) return false;
    const encoded = JSON.stringify(message);
    if (textEncoder.encode(encoded).length > REALTIME_MAX_CLIENT_MESSAGE_BYTES) return false;
    try {
      socket.send(encoded);
      return true;
    } catch {
      return false;
    }
  }

  private handleSocketMessage(event: MessageEvent): void {
    if (typeof event.data !== "string") return;
    if (textEncoder.encode(event.data).length > REALTIME_MAX_SERVER_MESSAGE_BYTES) return;

    let parsed: unknown;
    try {
      parsed = JSON.parse(event.data);
    } catch {
      return;
    }

    const message = validateServerRealtimeMessage(parsed);
    if (!message) return;
    this.applyServerMessage(message);
    this.emitServerMessage(message);
  }

  private applyServerMessage(message: ServerRealtimeMessage): void {
    switch (message.type) {
      case "welcome":
        this.id = message.id;
        this.onlineCount = message.onlineCount;
        break;
      case "presence":
        this.onlineCount = message.onlineCount;
        this.replaceRemotePlayers(message.players);
        break;
      case "player-joined":
        this.onlineCount = message.onlineCount;
        if (message.player.id !== this.id) this.remotePlayers.set(message.player.id, message.player);
        break;
      case "player-left":
        this.onlineCount = message.onlineCount;
        this.remotePlayers.delete(message.id);
        this.interpolationBuffers.delete(message.id);
        break;
      case "player-state": {
        if (!this.remotePlayers.has(message.id)) break;
        this.bufferFor(message.id).addSample(message.transform, message.sentAt);
        break;
      }
      default:
        break;
    }
  }

  private emitServerMessage(message: ServerRealtimeMessage): void {
    switch (message.type) {
      case "welcome":
        this.emit("welcome", message);
        break;
      case "presence":
        this.emit("presence", message);
        break;
      case "player-joined":
        this.emit("player-joined", message);
        break;
      case "player-left":
        this.emit("player-left", message);
        break;
      case "player-state":
        this.emit("player-state", message);
        break;
      case "chat":
        this.emit("chat", message);
        break;
      case "emote":
        this.emit("emote", message);
        break;
      case "beta-paint":
        this.emit("beta-paint", message);
        break;
      case "error":
        this.emit("error", message);
        break;
    }
  }

  private replaceRemotePlayers(players: Array<PlayerIdentity & { transform?: PlayerTransform }>): void {
    this.remotePlayers.clear();
    this.interpolationBuffers.clear();
    const receivedAt = Date.now();
    for (const player of players) {
      if (player.id === this.id) continue;
      this.remotePlayers.set(player.id, {
        id: player.id,
        joinedAt: player.joinedAt,
        customization: player.customization,
      });
      if (player.transform) this.bufferFor(player.id).addSample(player.transform, receivedAt, receivedAt);
    }
  }

  private bufferFor(id: string): TransformInterpolationBuffer {
    const existing = this.interpolationBuffers.get(id);
    if (existing) return existing;
    const created = new TransformInterpolationBuffer(this.interpolation);
    this.interpolationBuffers.set(id, created);
    return created;
  }

  private clearRemotePlayers(): void {
    this.remotePlayers.clear();
    this.interpolationBuffers.clear();
  }

  private setStatus(status: RealtimeConnectionStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.emit("status", status);
  }

  private emit<EventName extends keyof RealtimeClientEventMap>(eventName: EventName, payload: RealtimeClientEventMap[EventName]): void {
    const listeners = this.listeners.get(eventName);
    if (!listeners) return;
    for (const listener of Array.from(listeners)) {
      (listener as RealtimeListener<RealtimeClientEventMap[EventName]>)(payload);
    }
  }
}

export function createRealtimeClient(options: RealtimeClientOptions): RealtimeClient {
  const client = new BrowserRealtimeClient(options);
  if (options.autoConnect ?? true) client.connect();
  return client;
}
