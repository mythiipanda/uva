import http from "node:http";
import { WebSocketServer, type WebSocket } from "ws";

const server = http.createServer();
const wss = new WebSocketServer({ server });
const clients = new Set<WebSocket>();

function broadcast(payload: unknown): void {
  const encoded = JSON.stringify(payload);
  for (const client of clients) {
    if (client.readyState === client.OPEN) client.send(encoded);
  }
}

wss.on("connection", (ws) => {
  clients.add(ws);
  ws.send(JSON.stringify({ type: "welcome", id: crypto.randomUUID(), onlineCount: clients.size }));

  ws.on("message", (data) => {
    const text = data.toString();
    if (text.length > 4096) {
      ws.send(JSON.stringify({ type: "error", code: "bad-message", message: "Message too large" }));
      return;
    }
    broadcast({ type: "echo", sentAt: Date.now(), data: text });
  });

  ws.on("close", () => {
    clients.delete(ws);
    broadcast({ type: "presence-count", onlineCount: clients.size });
  });
});

export default server;
