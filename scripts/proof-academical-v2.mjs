import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { axisPoint, lawnAxis } from "../src/game/world/lawn.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "av3-academical-order";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const [url, outDir, label = "after"] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: npx tsx scripts/proof-academical-v2.mjs <url> <out-dir> [label]");
  process.exit(2);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function acquireBrowserProofLock() {
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(LOCK_DIR);
      writeFileSync(path.join(LOCK_DIR, "owner"), `${LANE_ID}\n`, "utf8");
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() - started > 10 * 60 * 1000) {
        const owner = existsSync(path.join(LOCK_DIR, "owner")) ? readFileSync(path.join(LOCK_DIR, "owner"), "utf8").trim() : "unknown";
        throw new Error(`timed out waiting for browser proof lock owned by ${owner}`);
      }
      await sleep(1000);
    }
  }
}

function releaseBrowserProofLock() {
  const ownerPath = path.join(LOCK_DIR, "owner");
  if (!existsSync(ownerPath)) return;
  const owner = readFileSync(ownerPath, "utf8").trim();
  if (owner !== LANE_ID) throw new Error(`refusing to release browser proof lock owned by ${owner}`);
  unlinkSync(ownerPath);
  rmdirSync(LOCK_DIR);
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);

// Axis-space walking positions. Keeping the design positions in Lawn axis
// coordinates makes the proof intent auditable; the exported JSON still records
// the exact world-space positions used for every capture.
function axisView(axis, id, note, t, l, targetT, targetL) {
  const [x, z] = axisPoint(axis, t, l);
  const [targetX, targetZ] = axisPoint(axis, targetT, targetL);
  return { id, note, x, z, targetX, targetZ };
}

const axis = lawnAxis(world);
if (!axis) throw new Error("Lawn axis unavailable for academical proof");
const views = [
  axisView(
    axis,
    "south-rotunda-arrival",
    "south Lawn arrival: broad stair run, deep hexastyle portico, brick drum, shallow dome, cap, and white-column/red-brick hierarchy",
    45, 2, 5, 0,
  ),
  axisView(
    axis,
    "rotunda-close-portico-steps",
    "close oblique portico and stair composition: column bases/capitals, entablature layers, recessed ceiling, door/fanlight, riser continuity, and handrails",
    36, 2.5, 9, 0,
  ),
  axisView(
    axis,
    "lawn-axis-pavilion-hierarchy",
    "Lawn-axis walking view: differentiated pavilion temple/porch masses above the repetitive lower colonnade order",
    78, -5, 128, 0,
  ),
  axisView(
    axis,
    "close-student-door-colonnade-bay",
    "close oblique colonnade bay: student door, paneled leaf, transom, sash/shutter recession, brick back wall, white columns, fascia, and covered-walk ceiling",
    70, 27.4, 73.3, 31.4,
  ),
  axisView(
    axis,
    "east-covered-colonnade-interior",
    "inside the east covered walk: continuous slender-column recession, shadowed ceiling, brick rear wall, transoms, sash rhythm, and herringbone floor",
    73.8, 31.55, 100, 31.35,
  ),
  axisView(
    axis,
    "west-covered-colonnade-interior",
    "inside the west covered walk looking back toward the Rotunda: the same covered pedestrian order rather than a flat exterior arcade",
    118, -32.0, 93, -31.7,
  ),
  axisView(
    axis,
    "wide-lawn-context",
    "wide walking-scale Lawn context: open grass negative space framed by continuous colonnades and alternating pavilion fronts",
    124, -4, 173, 2,
  ),
];

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}


function measureGeneratedCostInWorktree(cwd) {
  const program = `
    import { readFileSync } from "node:fs";
    import { createWorldMaterials } from "./src/game/render/materials.ts";
    import { buildLandmarks } from "./src/game/world/landmarks.ts";
    const world = JSON.parse(readFileSync("public/data/world.json", "utf8"));
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const cost = (name) => {
      let meshes = 0;
      let triangles = 0;
      result.group.getObjectByName(name)?.traverse((child) => {
        if (!child.isMesh) return;
        meshes += 1;
        triangles += (child.geometry.index ? child.geometry.index.count : child.geometry.getAttribute("position").count) / 3;
      });
      return { meshes, triangles: Math.round(triangles) };
    };
    const rotunda = cost("landmark-rotunda");
    const lawnBody = cost("landmark-the-lawn");
    const herringbone = cost("lawn-colonnade-herringbone-floors");
    const pavilions = cost("landmark-pavilions");
    materials.dispose();
    console.log(JSON.stringify({
      rotunda,
      lawnColonnade: { meshes: lawnBody.meshes + herringbone.meshes, triangles: lawnBody.triangles + herringbone.triangles },
      pavilions,
    }));
  `;
  const output = execFileSync("npx", ["tsx", "--eval", program], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 8 * 1024 * 1024,
  });
  return JSON.parse(output.trim().split("\n").at(-1));
}

function measureAcademicalCost() {
  const exactParentWorktree = "/tmp/uva-av3-exact-parent";
  const exactParent = {
    commit: "7498c557d81c2170e72c2cc25cad05a5ad6dcbfe",
    worktree: exactParentWorktree,
    measured: measureGeneratedCostInWorktree(exactParentWorktree),
  };
  const measured = measureGeneratedCostInWorktree(label === "before" ? exactParentWorktree : process.cwd());
  const deltaTriangles = {
    rotunda: measured.rotunda.triangles - exactParent.measured.rotunda.triangles,
    lawnColonnade: measured.lawnColonnade.triangles - exactParent.measured.lawnColonnade.triangles,
    pavilions: measured.pavilions.triangles - exactParent.measured.pavilions.triangles,
    total: measured.rotunda.triangles + measured.lawnColonnade.triangles + measured.pavilions.triangles
      - exactParent.measured.rotunda.triangles - exactParent.measured.lawnColonnade.triangles - exactParent.measured.pavilions.triangles,
  };
  return {
    exactParent,
    measured,
    deltaTriangles,
  };
}

await mkdir(outDir, { recursive: true });
await acquireBrowserProofLock();
let browser;
try {
  const consoleErrors = [];
  const pageErrors = [];
  browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.addInitScript(() => {
    window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
      version: 2,
      state: {
        settings: {
          qualityPreference: "high",
          season: "autumn",
          timeOfDay: "day",
          sound: false,
          reducedMotion: true,
          firstPerson: true,
        },
        customization: {
          displayName: "Proof",
          skinTone: "#C68642",
          shirtColor: "#E57200",
          pantsColor: "#232D4B",
          hat: "cap",
        },
        discoveredLandmarks: ["rotunda", "the-lawn", "old-cabell-hall", "pavilion-i", "pavilion-ii", "pavilion-iii", "pavilion-iv", "pavilion-v", "pavilion-vi", "pavilion-vii", "pavilion-viii", "pavilion-ix", "pavilion-x"],
        foundMarks: [],
      },
    }));
  });

  const captureUrl = new URL(url);
  captureUrl.searchParams.set(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, "1");
  await page.goto(captureUrl.toString(), { waitUntil: "domcontentloaded" });
  const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
  await menuButton.waitFor({ state: "visible", timeout: 90000 });
  await menuButton.click({ timeout: 60000 });
  await page.waitForTimeout(2500);
  await page.evaluate(() => {
    window.__UVA_PERF__?.setPerfAttributionEnabled?.(true);
    window.__UVA_PERF__?.resetPerfAttribution?.();
  });

  const results = [];
  for (const [index, view] of views.entries()) {
    const groundY = terrain.sampleHeight(view.x, view.z);
    const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
    await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
      window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
    }, { x: view.x, z: view.z, yaw, groundY });
    await page.waitForTimeout(4100);
    const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
    await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
    const state = await page.evaluate(() => {
      const samples = window.__UVA_PERF__?.drainPerfAttributionSamples?.() ?? [];
      const durations = samples.map((sample) => sample.durationMs).sort((a, b) => a - b);
      const percentile = (q) => durations.length ? durations[Math.min(durations.length - 1, Math.floor(durations.length * q))] : null;
      return {
        player: window.__UVA_PERF__?.getPlayer() ?? null,
        renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
        webgl: window.__UVA_PERF__?.getWebGLInfo?.() ?? null,
        perf: {
          frames: durations.length,
          maxFrameMs: durations.length ? Number(durations[durations.length - 1].toFixed(2)) : null,
          p95FrameMs: percentile(0.95) === null ? null : Number(percentile(0.95).toFixed(2)),
          maxWebglRenderMs: samples.length ? Number(Math.max(...samples.map((sample) => sample.phases?.["webgl-render"] ?? 0)).toFixed(2)) : null,
        },
      };
    });
    const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
    const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
    const neighborHeights = [[0.45, 0], [-0.45, 0], [0, 0.45], [0, -0.45]]
      .map(([dx, dz]) => terrain.sampleHeight(view.x + dx, view.z + dz));
    const terrainSpan = Math.max(...neighborHeights, groundY) - Math.min(...neighborHeights, groundY);
    results.push({
      id: view.id,
      note: view.note,
      file: filename,
      x: view.x,
      z: view.z,
      groundY,
      yaw,
      targetX: view.targetX,
      targetZ: view.targetZ,
      collisionCircleHits: circleHits,
      collisionCapsuleHits: capsuleHits,
      collisionViolation: circleHits.length > 0 || capsuleHits.length > 0,
      terrainSpanWithinHalfMeterRadius: Number(terrainSpan.toFixed(4)),
      terrainStable: terrainSpan < 0.35,
      settleDriftMeters: state.player ? Number(Math.hypot(state.player.x - view.x, state.player.z - view.z).toFixed(4)) : null,
      positionExact: state.player ? Math.hypot(state.player.x - view.x, state.player.z - view.z) <= 0.05 : false,
      player: state.player,
      renderer: state.renderer,
      webgl: state.webgl,
      perf: state.perf,
    });
  }

  const cost = measureAcademicalCost();
  const summary = {
    schemaVersion: 1,
    lane: LANE_ID,
    label,
    generatedAt: new Date().toISOString(),
    url: captureUrl.toString(),
    ok: consoleErrors.length === 0 && pageErrors.length === 0 && results.every((result) => !result.collisionViolation && result.terrainStable && result.positionExact),
    totals: {
      views: results.length,
      collisionViolations: results.filter((result) => result.collisionViolation).length,
      unstableTerrainViews: results.filter((result) => !result.terrainStable).length,
      inexactPositions: results.filter((result) => !result.positionExact).length,
      maxSettleDriftMeters: Math.max(...results.map((result) => result.settleDriftMeters ?? 999)),
      maxFrameMs: Math.max(...results.map((result) => result.perf?.maxFrameMs ?? 0)),
      maxWebglRenderMs: Math.max(...results.map((result) => result.perf?.maxWebglRenderMs ?? 0)),
      maxRendererCalls: Math.max(...results.map((result) => result.renderer?.calls ?? 0)),
      maxRendererTriangles: Math.max(...results.map((result) => result.renderer?.triangles ?? 0)),
      consoleErrors: consoleErrors.length,
      pageErrors: pageErrors.length,
    },
    evidenceSeparation: {
      measured: "triangle and mesh counts are measured independently from generated landmark geometry in the exact-parent and lane worktrees; renderer draw-call/triangle counts are captured from the matched production builds",
      derived: "portico/colonnade depth relationships are derived from documented classical-order construction and aligned rendered/collision bay positions",
      inferred: "low-poly capital, sash, door-panel, soffit, compressed lower-wing fanlight rhythm, and masonry cues are walking-scale simplifications and are not claimed as carved or HABS-exact reconstruction",
      omissions: "individual carved acanthus leaves, exact sash lite counts, measured door paint, rail joinery, and surveyed lower-wing opening counts and true punched openings through the pre-existing room massing are intentionally omitted; no rights-restricted reference imagery is embedded",
    },
    academicalCost: cost,
    views: results,
    consoleErrors,
    pageErrors,
  };
  await writeFile(path.join(outDir, `${label}-academical-v2-proof.json`), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify(summary, null, 2));
  process.exitCode = summary.ok ? 0 : 1;
} finally {
  if (browser) await browser.close();
  releaseBrowserProofLock();
}
