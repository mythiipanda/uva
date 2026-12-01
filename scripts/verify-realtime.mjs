import { spawn } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import process from "node:process";
import { clearTimeout, setTimeout } from "node:timers";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const serverSource = `
import server from "./api/realtime.ts";
const listener = server.listen(0, "127.0.0.1", () => {
  const address = listener.address();
  if (address && typeof address === "object") console.log("REALTIME_READY:" + address.port);
});
process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
});
`;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function startServer() {
  return spawn(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", serverSource], {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function waitForPort(child) {
  return new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => reject(new Error(`timed out waiting for realtime server\n${stderr}`)), 10000);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
      const match = stdout.match(/REALTIME_READY:(\d+)/u);
      if (!match) return;
      clearTimeout(timer);
      resolve(Number(match[1]));
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`realtime server exited before ready with code ${code}\n${stderr}`));
    });
  });
}

function connect(port, displayName) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/api/realtime`);
    const messages = [];
    socket.on("message", (data) => {
      messages.push(JSON.parse(data.toString()));
    });
    socket.once("open", () => resolve({ socket, messages, displayName }));
    socket.once("error", reject);
  });
}

function send(socket, message) {
  socket.send(JSON.stringify(message));
}

function hello(displayName) {
  return {
    type: "hello",
    customization: {
      displayName,
      skinTone: "#c98d64",
      shirtColor: "#e57200",
      pantsColor: "#232d4b",
      hat: "cap",
    },
  };
}

async function waitForMessage(client, predicate, label, timeoutMs = 2000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const message = client.messages.find(predicate);
    if (message) return { message, elapsedMs: Date.now() - started };
    await sleep(10);
  }
  throw new Error(`timed out waiting for ${label}`);
}

async function closeClient(client) {
  if (client.socket.readyState === WebSocket.CLOSED) return;
  client.socket.close();
  await Promise.race([once(client.socket, "close"), sleep(1000)]);
}

async function stopServer(child) {
  if (child.exitCode !== null) return;
  child.kill("SIGTERM");
  await Promise.race([once(child, "exit"), sleep(1200)]);
  if (child.exitCode === null) child.kill("SIGKILL");
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function main() {
  const child = startServer();
  const clients = [];
  try {
    const port = await waitForPort(child);
    const alpha = await connect(port, "Alpha");
    clients.push(alpha);
    send(alpha.socket, hello("Alpha"));
    const alphaWelcome = await waitForMessage(alpha, (message) => message.type === "welcome", "alpha welcome");
    assert(alphaWelcome.message.onlineCount === 1, "alpha welcome online count was not one");

    const beta = await connect(port, "Beta");
    clients.push(beta);
    send(beta.socket, hello("Beta"));
    const betaWelcome = await waitForMessage(beta, (message) => message.type === "welcome", "beta welcome");
    assert(alphaWelcome.message.id !== betaWelcome.message.id, "server issued duplicate player ids");
    assert(betaWelcome.message.onlineCount === 2, "beta welcome online count was not two");

    const betaPresence = await waitForMessage(
      beta,
      (message) => message.type === "presence" && message.players.length === 2 && message.onlineCount === 2,
      "beta two-player presence",
    );
    const names = betaPresence.message.players.map((player) => player.customization.displayName).sort();
    assert(names.join(",") === "Alpha,Beta", "presence did not contain both customizations");

    const joined = await waitForMessage(
      alpha,
      (message) => message.type === "player-joined" && message.player.customization.displayName === "Beta" && message.onlineCount === 2,
      "alpha join notification",
    );
    assert(joined.message.player.id === betaWelcome.message.id, "join notification used the wrong player id");

    const sentAt = Date.now();
    send(alpha.socket, {
      type: "state",
      transform: { x: 12, y: 1, z: -8, yaw: 0.5, pitch: 0, movementMode: "grounded", animation: "walk" },
      sentAt,
    });
    await waitForMessage(
      beta,
      (message) => message.type === "player-state" && message.id === alphaWelcome.message.id && message.sentAt === sentAt,
      "beta transform broadcast",
    );

    const chatStarted = Date.now();
    send(alpha.socket, { type: "chat", text: "wahoowa", sentAt: chatStarted });
    const betaChat = await waitForMessage(
      beta,
      (message) => message.type === "chat" && message.displayName === "Alpha" && message.text === "wahoowa",
      "beta chat echo",
    );
    await waitForMessage(
      alpha,
      (message) => message.type === "chat" && message.displayName === "Alpha" && message.text === "wahoowa",
      "alpha chat echo",
    );
    assert(Date.now() - chatStarted < 2000, "chat exchange exceeded two seconds");

    send(beta.socket, { type: "emote", emote: "wave", sentAt: Date.now() });
    await waitForMessage(
      alpha,
      (message) => message.type === "emote" && message.id === betaWelcome.message.id && message.emote === "wave",
      "alpha emote broadcast",
    );

    send(beta.socket, { type: "beta-paint", paintIndex: 7, sentAt: Date.now() });
    await waitForMessage(
      alpha,
      (message) => message.type === "beta-paint" && message.id === betaWelcome.message.id && message.paintIndex === 7,
      "alpha beta-paint broadcast",
    );

    beta.socket.send("not-json");
    await waitForMessage(beta, (message) => message.type === "error" && message.code === "bad-message", "bad-message error");

    for (const text of ["one", "two", "three"]) {
      send(alpha.socket, { type: "chat", text, sentAt: Date.now() });
    }
    await waitForMessage(alpha, (message) => message.type === "error" && message.code === "rate-limited", "chat rate limit");

    await closeClient(alpha);
    await waitForMessage(
      beta,
      (message) => message.type === "player-left" && message.id === alphaWelcome.message.id && message.onlineCount === 1,
      "alpha leave notification",
    );
    await closeClient(beta);

    process.stdout.write(`presence-ok players=2 onlineCount=${betaPresence.message.onlineCount}\n`);
    process.stdout.write(`chat-ok elapsedMs=${betaChat.elapsedMs}\n`);
    process.stdout.write("transform-emote-beta-paint-rate-limit-leave-ok\n");
    process.stdout.write("verify-realtime PASS\n");
  } finally {
    await Promise.all(clients.map((client) => closeClient(client).catch(() => undefined)));
    await stopServer(child);
  }
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\nverify-realtime FAIL\n`);
  process.exitCode = 1;
});
