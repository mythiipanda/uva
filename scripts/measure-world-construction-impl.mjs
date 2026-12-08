import { readFileSync } from "node:fs";
import { writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { decodeWorldPack } from "../src/game/world/pack.ts";
import { gradeTerrainForMeasuredStairs } from "../src/game/world/steps.ts";
import { createWorldRenderer } from "../src/game/world/index.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { WorldConstructionSpanRecorder } from "../src/game/world/construction/observer.ts";
import { fingerprintCollisionSystem, fingerprintWorldRenderer } from "../src/game/world/construction/fingerprint.ts";

function argValue(name, fallback = null) {
  const prefix = `--${name}=`;
  const found = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

const output = argValue("output", ".artifacts/verify-uva/perf2-world-startup/fingerprint-after.json");
const mode = argValue("mode", "sync");
function gitValue(args) {
  try { return execFileSync("git", args, { cwd: process.cwd(), encoding: "utf8" }).trim(); } catch { return "unknown"; }
}
const provenance = {
  lane: "perf2-world-startup",
  mode,
  worktree: process.cwd(),
  commit: gitValue(["rev-parse", "HEAD"]),
  branch: gitValue(["branch", "--show-current"]),
  dirty: gitValue(["status", "--porcelain"]).length > 0,
  baseCommit: "bd094a26720e3fa63813396a685c7fdd83cf2fab",
};
const packBytes = readFileSync("public/data/world.bin");
const inputSha256 = createHash("sha256").update(packBytes).digest("hex");
const decodeStart = performance.now();
const packedWorld = decodeWorldPack(packBytes);
const decodeMs = performance.now() - decodeStart;
const gradeStart = performance.now();
const world = gradeTerrainForMeasuredStairs(packedWorld);
const gradeMs = performance.now() - gradeStart;

const rendererRecorder = new WorldConstructionSpanRecorder();
const rendererStart = performance.now();
const renderer = createWorldRenderer(world, {
  quality: "high",
  shadows: true,
  chunkSize: 128,
  constructionObserver: rendererRecorder,
});
const rendererMs = performance.now() - rendererStart;

const collisionRecorder = new WorldConstructionSpanRecorder();
const collisionStart = performance.now();
const collision = createCollisionSystem(world, { constructionObserver: collisionRecorder });
const collisionMs = performance.now() - collisionStart;

const result = {
  schemaVersion: 1,
  createdAt: new Date().toISOString(),
  provenance,
  input: {
    byteLength: packBytes.byteLength,
    sha256: inputSha256,
    decodeMs,
    gradeMs,
    counts: {
      buildings: world.buildings.length,
      areas: world.areas.length,
      lines: world.lines.length,
      points: world.points.length,
      landmarks: world.landmarks.length,
    },
  },
  timings: {
    rendererMs,
    collisionMs,
    constructionSpans: [...rendererRecorder.toJSON(), ...collisionRecorder.toJSON()],
  },
  renderer: fingerprintWorldRenderer(renderer),
  collision: fingerprintCollisionSystem(collision, world),
};

collision.dispose();
renderer.dispose();
await mkdir(path.dirname(output), { recursive: true });
await writeFile(output, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify({ output, rendererMs, collisionMs, inputSha256, packBytes: packBytes.byteLength }, null, 2));
