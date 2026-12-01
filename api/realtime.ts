import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import http from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import type { PlayerCustomization, PlayerTransform } from "../src/types/game.js";
import type { ClientRealtimeMessage, PlayerIdentity, ServerRealtimeMessage } from "../src/types/realtime.js";
import {
  REALTIME_MAX_CLIENTS_PER_INSTANCE,
  REALTIME_MAX_CLIENT_MESSAGE_BYTES,
  validateClientRealtimeMessage,
} from "../src/game/net/protocol.js";
import { MessageRateLimiter } from "../src/game/net/rate-limit.js";

interface ClientState {
  socket: WebSocket;
  id: string;
  joinedAt: number | null;
  customization: PlayerCustomization | null;
  transform: PlayerTransform | null;
  rateLimiter: MessageRateLimiter;
}

const server = http.createServer();
const wss = new WebSocketServer({ server, maxPayload: REALTIME_MAX_CLIENT_MESSAGE_BYTES });
const clients = new Map<WebSocket, ClientState>();

function joinedCount(): number {
  let count = 0;
  for (const client of clients.values()) {
    if (client.customization) count += 1;
  }
  return count;
}

function playerIdentity(client: ClientState): PlayerIdentity | null {
  if (!client.customization || client.joinedAt === null) return null;
  return {
    id: client.id,
    joinedAt: client.joinedAt,
    customization: client.customization,
  };
}

function presenceMessage(): Extract<ServerRealtimeMessage, { type: "presence" }> {
  const players: Array<PlayerIdentity & { transform?: PlayerTransform }> = [];
  for (const client of clients.values()) {
    const identity = playerIdentity(client);
    if (!identity) continue;
    const player: PlayerIdentity & { transform?: PlayerTransform } = identity;
    if (client.transform) player.transform = client.transform;
    players.push(player);
  }
  return { type: "presence", players, onlineCount: joinedCount() };
}

function sendEncoded(ws: WebSocket, encoded: string): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(encoded);
  } catch {
    ws.close(1011, "send failed");
  }
}

function sendMessage(ws: WebSocket, message: ServerRealtimeMessage): void {
  sendEncoded(ws, JSON.stringify(message));
}

function broadcast(message: ServerRealtimeMessage, exclude?: WebSocket): void {
  const encoded = JSON.stringify(message);
  for (const client of clients.keys()) {
    if (client !== exclude) sendEncoded(client, encoded);
  }
}

function sendError(ws: WebSocket, code: "rate-limited" | "bad-message", message: string): void {
  sendMessage(ws, { type: "error", code, message });
}

function sendRateLimitError(client: ClientState, message: string): void {
  if (client.rateLimiter.consume("rate-limit-notice")) sendError(client.socket, "rate-limited", message);
}

function rawText(data: unknown): string | null {
  if (typeof data === "string") return data;
  if (Buffer.isBuffer(data)) return data.toString("utf8");
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString("utf8");
  if (Array.isArray(data) && data.every((part) => Buffer.isBuffer(part))) {
    return Buffer.concat(data as Buffer[]).toString("utf8");
  }
  return null;
}

function requireJoined(client: ClientState): boolean {
  return client.customization !== null;
}

function handleHello(client: ClientState, message: Extract<ClientRealtimeMessage, { type: "hello" }>): void {
  const firstJoin = client.customization === null;
  client.customization = message.customization;
  if (client.joinedAt === null) client.joinedAt = Date.now();

  if (firstJoin) {
    sendMessage(client.socket, { type: "welcome", id: client.id, onlineCount: joinedCount() });
    sendMessage(client.socket, presenceMessage());
    const player = playerIdentity(client);
    if (player) {
      broadcast({ type: "player-joined", player, onlineCount: joinedCount() }, client.socket);
    }
    return;
  }

  broadcast(presenceMessage());
}

function handleClientMessage(client: ClientState, message: ClientRealtimeMessage): void {
  switch (message.type) {
    case "hello":
      handleHello(client, message);
      break;
    case "state":
      if (!requireJoined(client)) {
        sendError(client.socket, "bad-message", "hello is required before state");
        return;
      }
      client.transform = message.transform;
      broadcast({ type: "player-state", id: client.id, transform: message.transform, sentAt: message.sentAt }, client.socket);
      break;
    case "chat":
      if (!client.customization) {
        sendError(client.socket, "bad-message", "hello is required before chat");
        return;
      }
      broadcast({
        type: "chat",
        id: client.id,
        displayName: client.customization.displayName,
        text: message.text,
        sentAt: message.sentAt,
      });
      break;
    case "emote":
      if (!requireJoined(client)) {
        sendError(client.socket, "bad-message", "hello is required before emote");
        return;
      }
      broadcast({ type: "emote", id: client.id, emote: message.emote, sentAt: message.sentAt });
      break;
    case "beta-paint":
      if (!requireJoined(client)) {
        sendError(client.socket, "bad-message", "hello is required before beta-paint");
        return;
      }
      broadcast({ type: "beta-paint", id: client.id, paintIndex: message.paintIndex, sentAt: message.sentAt });
      break;
  }
}

function handleRawMessage(client: ClientState, data: unknown, isBinary: boolean): void {
  if (!client.rateLimiter.consume("message")) {
    sendRateLimitError(client, "too many messages");
    return;
  }

  if (isBinary) {
    sendError(client.socket, "bad-message", "binary messages are not supported");
    return;
  }

  const text = rawText(data);
  if (!text || Buffer.byteLength(text, "utf8") > REALTIME_MAX_CLIENT_MESSAGE_BYTES) {
    sendError(client.socket, "bad-message", "message is too large or not text");
    return;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    sendError(client.socket, "bad-message", "message must be valid JSON");
    return;
  }

  const message = validateClientRealtimeMessage(parsed);
  if (!message) {
    sendError(client.socket, "bad-message", "message shape is invalid");
    return;
  }

  if (!client.rateLimiter.consume(message.type)) {
    sendRateLimitError(client, `too many ${message.type} messages`);
    return;
  }

  handleClientMessage(client, message);
}

wss.on("connection", (ws) => {
  // Vercel pins each socket to one function instance. Without an external store this room is instance-local, not global.
  if (clients.size >= REALTIME_MAX_CLIENTS_PER_INSTANCE) {
    ws.close(1013, "realtime room is full");
    return;
  }

  const client: ClientState = {
    socket: ws,
    id: randomUUID(),
    joinedAt: null,
    customization: null,
    transform: null,
    rateLimiter: new MessageRateLimiter(),
  };
  clients.set(ws, client);

  ws.on("message", (data, isBinary) => handleRawMessage(client, data, isBinary));
  ws.on("close", () => {
    const wasJoined = client.customization !== null;
    clients.delete(ws);
    if (wasJoined) {
      broadcast({ type: "player-left", id: client.id, onlineCount: joinedCount() });
    }
  });
  ws.on("error", () => {
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close();
  });
});

export default server;
