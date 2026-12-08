import { readFileSync } from "node:fs";
import { writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { fingerprintCollisionSystem, fingerprintWorldRenderer } from "../src/game/world/construction/fingerprint.ts";

function argValue(name, fallback = null) {
  const prefix = `--${name}=`;
  const found = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}
function gitValue(cwd, args) {
  try { return execFileSync("git", args, { cwd, encoding: "utf8" }).trim(); } catch { return "unknown"; }
}

const target = path.resolve(argValue("target", "/home/ubuntu/uva-exact-base-bd094a"));
const output = argValue("output", ".artifacts/verify-uva/perf2-world-startup/fingerprint-exact-parent.json");
const importer = (spec) => import(pathToFileURL(path.join(target, spec)).href);
const { decodeWorldPack } = await importer("src/game/world/pack.ts");
const { gradeTerrainForMeasuredStairs } = await importer("src/game/world/steps.ts");
const { createWorldRenderer } = await importer("src/game/world/index.ts");
const { createCollisionSystem } = await importer("src/game/world/collision.ts");

const packBytes = readFileSync(path.join(target, "public/data/world.bin"));
const inputSha256 = createHash("sha256").update(packBytes).digest("hex");
const decodeStart = performance.now();
const packedWorld = decodeWorldPack(packBytes);
const decodeMs = performance.now() - decodeStart;
const gradeStart = performance.now();
const world = gradeTerrainForMeasuredStairs(packedWorld);
const gradeMs = performance.now() - gradeStart;
const rendererStart = performance.now();
const renderer = createWorldRenderer(world, { quality: "high", shadows: true, chunkSize: 128 });
const rendererMs = performance.now() - rendererStart;
const collisionStart = performance.now();
const collision = createCollisionSystem(world);
const collisionMs = performance.now() - collisionStart;
const result = {
  schemaVersion: 1,
  createdAt: new Date().toISOString(),
  provenance: {
    lane: "perf2-world-startup",
    mode: "exact-parent-sync",
    worktree: target,
    measurementWorktree: process.cwd(),
    commit: gitValue(target, ["rev-parse", "HEAD"]),
    branch: gitValue(target, ["branch", "--show-current"]),
    dirty: gitValue(target, ["status", "--porcelain"]).length > 0,
    requiredBaseCommit: "bd094a26720e3fa63813396a685c7fdd83cf2fab",
  },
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
  timings: { rendererMs, collisionMs, constructionSpans: [] },
  renderer: fingerprintWorldRenderer(renderer),
  collision: fingerprintCollisionSystem(collision, world),
};
collision.dispose();
renderer.dispose();
await mkdir(path.dirname(output), { recursive: true });
await writeFile(output, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify({ output, rendererMs, collisionMs, inputSha256, packBytes: packBytes.byteLength, provenance: result.provenance }, null, 2));
