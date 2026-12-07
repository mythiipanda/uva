import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "academical-village-photofidelity-v2";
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

// Axis-space views converted to world coordinates at integration HEAD. They are
// outdoor walking-scale positions selected to keep foreground, architecture,
// and context legible rather than filling the frame with a blank wall.
const views = [
  {
    id: "south-rotunda-arrival",
    note: "south Lawn arrival: broad stair run, deep hexastyle portico, brick drum, shallow dome, cap, and white-column/red-brick hierarchy",
    x: -15.822093080332213,
    z: 42.63355351498491,
    targetX: -1.9969411642971104,
    targetZ: 5.045454673748591,
  },
  {
    id: "rotunda-close-portico-steps",
    note: "close oblique portico and stair composition: column bases/capitals, entablature layers, recessed ceiling, door/fanlight, riser continuity, and handrails",
    x: -10.33920539920112,
    z: 29.75186330460875,
    targetX: -4.738385004862657,
    targetZ: 11.486299778936669,
  },
  {
    id: "lawn-axis-pavilion-hierarchy",
    note: "Lawn-axis walking view: differentiated pavilion temple/porch masses above the repetitive lower colonnade order",
    x: -37.67354778639362,
    z: 73.54494182461842,
    targetX: -52.909469631942976,
    targetZ: 124.66114948438432,
  },
  {
    id: "close-student-door-colonnade-bay",
    note: "close oblique colonnade bay: student door, paneled leaf, transom, sash/shutter recession, brick back wall, white columns, fascia, and covered-walk ceiling",
    x: 12.663812833613445,
    z: 39.54273416377142,
    targetX: 14.846292509411887,
    targetZ: 44.628735290858074,
  },
  {
    id: "north-downhill-rotunda-context",
    note: "north/downhill context: rear portico and drum relationship with the Lawn falling away beyond the Rotunda terrace",
    x: 29.801153808878734,
    z: -39.02132596742021,
    targetX: -3.955115336129644,
    targetZ: 9.646058320311504,
  },
];

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function meshAndTriangleCost(object) {
  let meshes = 0;
  let triangles = 0;
  object?.traverse((child) => {
    if (!child.isMesh) return;
    meshes += 1;
    const position = child.geometry.getAttribute("position");
    triangles += (child.geometry.index ? child.geometry.index.count : position.count) / 3;
  });
  return { meshes, triangles: Math.round(triangles) };
}

function measureAcademicalCost() {
  if (label === "before") {
    return {
      baselineCommit: "daf37ce1a7bc226e8341286238f0fc18abab659d",
      rotunda: { before: { triangles: 8684, meshes: 1 }, after: { triangles: 8684, meshes: 1 }, deltaTriangles: 0 },
      lawnColonnade: { before: { triangles: 18046, meshes: 2 }, after: { triangles: 18046, meshes: 2 }, deltaTriangles: 0 },
      pavilions: { before: { triangles: 12410, meshes: 1 }, after: { triangles: 12410, meshes: 1 }, deltaTriangles: 0 },
    };
  }
  const materials = createWorldMaterials();
  const result = buildLandmarks(world, materials, terrain);
  const rotunda = meshAndTriangleCost(result.group.getObjectByName("landmark-rotunda"));
  const lawnBody = meshAndTriangleCost(result.group.getObjectByName("landmark-the-lawn"));
  const herringbone = meshAndTriangleCost(result.group.getObjectByName("lawn-colonnade-herringbone-floors"));
  const pavilions = meshAndTriangleCost(result.group.getObjectByName("landmark-pavilions"));
  materials.dispose();
  return {
    baselineCommit: "daf37ce1a7bc226e8341286238f0fc18abab659d",
    rotunda: {
      before: { triangles: 8684, meshes: 1 },
      after: rotunda,
      deltaTriangles: rotunda.triangles - 8684,
    },
    lawnColonnade: {
      before: { triangles: 18046, meshes: 2 },
      after: { triangles: lawnBody.triangles + herringbone.triangles, meshes: lawnBody.meshes + herringbone.meshes },
      deltaTriangles: lawnBody.triangles + herringbone.triangles - 18046,
    },
    pavilions: {
      before: { triangles: 12410, meshes: 1 },
      after: pavilions,
      deltaTriangles: pavilions.triangles - 12410,
    },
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
    const state = await page.evaluate(() => ({
      player: window.__UVA_PERF__?.getPlayer() ?? null,
      renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
      webgl: window.__UVA_PERF__?.getWebGLInfo?.() ?? null,
    }));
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
      player: state.player,
      renderer: state.renderer,
      webgl: state.webgl,
    });
  }

  const cost = measureAcademicalCost();
  const summary = {
    schemaVersion: 1,
    lane: LANE_ID,
    label,
    generatedAt: new Date().toISOString(),
    url: captureUrl.toString(),
    ok: consoleErrors.length === 0 && pageErrors.length === 0 && results.every((result) => !result.collisionViolation && result.terrainStable),
    totals: {
      views: results.length,
      collisionViolations: results.filter((result) => result.collisionViolation).length,
      unstableTerrainViews: results.filter((result) => !result.terrainStable).length,
      consoleErrors: consoleErrors.length,
      pageErrors: pageErrors.length,
    },
    evidenceSeparation: {
      measured: "triangle/draw-call counts are measured from generated landmark geometry; integration-HEAD baseline counts are the exact pre-lane measurements encoded in the focused tests",
      derived: "portico/colonnade depth relationships are derived from documented classical-order construction and aligned rendered/collision bay positions",
      inferred: "low-poly capital, sash, door-panel, soffit, and masonry cues are walking-scale simplifications and are not claimed as carved or HABS-exact reconstruction",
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
