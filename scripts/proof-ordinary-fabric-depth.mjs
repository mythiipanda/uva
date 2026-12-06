import { chromium } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { createFrontageIndex } from "../src/game/world/frontage.ts";
import { ensureCCW, simplifyRing } from "../src/game/world/geo.ts";
import { resolveBuildingHeight } from "../src/game/world/massing.ts";
import * as ordinaryFabricDetails from "../src/game/world/architecture-details.ts";

const url = process.argv[2] ?? "http://localhost:4444";
const outDir = process.argv[3] ?? ".artifacts/verify-uva/ordinary-fabric-depth-proof";
const phase = process.argv[4] ?? (outDir.includes("after") ? "after" : "before");
await mkdir(outDir, { recursive: true });
const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const terrain = createTerrainSampler(world.terrain);
const collision = createCollisionSystem(world);
const frontage = createFrontageIndex(world);

const FALLBACK_COHORT_ENTRIES = [
  { buildingId: "w254297284", role: "existing-control", evidenceBasis: "existing selective-depth control; active Corner row evidence pack and historic-district storefront documentation" },
  { buildingId: "w254297282", role: "existing-control", evidenceBasis: "existing selective-depth control; active Corner row evidence pack and historic-district storefront documentation" },
  { buildingId: "w254297283", role: "existing-control", evidenceBasis: "existing selective-depth control in the contiguous University Avenue storefront row" },
  { buildingId: "w254297285", role: "existing-control", evidenceBasis: "existing selective-depth control in the contiguous University Avenue storefront row" },
  { buildingId: "w676432332", role: "storefront-expansion", evidenceBasis: "inferred storefront classification in the same bounded University Avenue row, with a simple straight measured-height frontage" },
  { buildingId: "w264230384", role: "storefront-expansion", evidenceBasis: "inferred storefront classification in the same bounded University Avenue row, with a simple straight measured-height frontage" },
  { buildingId: "w396640876", role: "manual-storefront-anchor", evidenceBasis: "manual brick corner-storefront classification and measured massing; restrained visual anchor outside the uniform row" },
  { buildingId: "w396641010", role: "manual-storefront-anchor", evidenceBasis: "manual brick corner-storefront classification and measured massing; restrained visual anchor outside the uniform row" },
  { buildingId: "w44528648", role: "punched-masonry-control", evidenceBasis: "manual Central terrace-range punched masonry classification, measured massing, and documented bay rhythm fields" },
  { buildingId: "w44528089", role: "punched-masonry-control", evidenceBasis: "manual Central terrace-range punched masonry classification, measured massing, and documented bay rhythm fields" },
];
const FALLBACK_REJECTED_CANDIDATES = [
  { buildingId: "w264230379", reasonCode: "complex-merged-row", rationale: "merged irregular storefront-row footprint; deferred because v2 is limited to one straight front edge per building" },
  { buildingId: "w264230380", reasonCode: "complex-merged-row", rationale: "large merged irregular storefront-row footprint; deferred because v2 is limited to one straight front edge per building" },
  { buildingId: "w44528258", reasonCode: "unsupported-primary-entrance-evidence", rationale: "manual punched/arcade/portico evidence does not align with the exact preserved OSM entrance facade; deferred rather than inventing a portico recess" },
  { buildingId: "w396641003", reasonCode: "front-edge-too-short", rationale: "explicit punched small-house candidate, but the selected front edge is only about 5.3m and the footprint is too irregular for the bounded straight-edge control" },
  { buildingId: "w44528358", reasonCode: "insufficient-height", rationale: "manual terrace-range candidate below the selective-depth height floor" },
  { buildingId: "w44528592", reasonCode: "insufficient-independent-evidence", rationale: "inferred Central punched-masonry candidate without independently curated bay or entrance evidence in the active evidence pack" },
  { buildingId: "w44528691", reasonCode: "insufficient-independent-evidence", rationale: "inferred Central punched-masonry candidate without independently curated bay or entrance evidence in the active evidence pack" },
];
const cohortEntriesDefinition = ordinaryFabricDetails.ORDINARY_FABRIC_DEPTH_COHORT_ENTRIES ?? FALLBACK_COHORT_ENTRIES;
const rejectedCandidates = ordinaryFabricDetails.ORDINARY_FABRIC_DEPTH_REJECTED_CANDIDATES ?? FALLBACK_REJECTED_CANDIDATES;

function productionSimpleRing(building) {
  const ring = ensureCCW(building.footprint);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const point of ring) {
    minX = Math.min(minX, point[0]);
    maxX = Math.max(maxX, point[0]);
    minZ = Math.min(minZ, point[1]);
    maxZ = Math.max(maxZ, point[1]);
  }
  const halfWidth = Math.min(maxX - minX, maxZ - minZ) / 2;
  return simplifyRing(ring, Math.min(0.5, Math.max(0.15, halfWidth * 0.04)));
}

const cohortEntries = cohortEntriesDefinition.map((entry) => {
  const building = world.buildings.find((candidate) => candidate.id === entry.buildingId);
  if (!building) throw new Error(`missing cohort building ${entry.buildingId}`);
  const ring = productionSimpleRing(building);
  const height = resolveBuildingHeight(building);
  const edgeIndex = frontage.chooseEdgeIndex(ring);
  const eligibility = ordinaryFabricDetails.evaluateSelectiveDepthEligibility
    ? ordinaryFabricDetails.evaluateSelectiveDepthEligibility({ ...building, height }, ring, height, edgeIndex)
    : { code: "unavailable-before-v2", active: false, mode: null, reason: "eligibility evaluator is absent in the before tree" };
  const plan = edgeIndex === undefined ? null : ordinaryFabricDetails.planSelectiveDepthFacade({ ...building, height }, ring, height, edgeIndex);
  return {
    ...entry,
    edgeIndex,
    simpleRingVertices: ring.length,
    resolvedHeightMeters: Number(height.toFixed(4)),
    eligibility: plan ? { ...eligibility, active: true } : eligibility,
    active: Boolean(plan),
    mode: plan?.mode ?? null,
    openings: plan?.openings.length ?? 0,
    punchedOpenings: plan?.openings.filter((opening) => opening.kind === "punched").length ?? 0,
    storefrontOpenings: plan?.openings.filter((opening) => opening.kind === "storefront").length ?? 0,
    entranceOpenings: plan?.openings.filter((opening) => opening.kind === "entrance").length ?? 0,
    wallTriangles: plan?.wallTriangles ?? 2,
    wallTriangleDelta: plan?.wallTriangleDelta ?? 0,
    openingSolidTriangles: plan?.openingSolidTriangles ?? 0,
    openingGlazingTriangles: plan?.openingGlazingTriangles ?? 0,
    frameTriangles: plan?.frameTriangles ?? 0,
    addedTriangles: plan?.addedTriangles ?? 0,
    wallSubdivisionMode: plan?.wallSubdivisionMode ?? "baseline-single-quad",
    finishFrameMode: plan?.finishFrameMode ?? "baseline-applied-windows",
    shaderReconciliationMode: plan?.shaderReconciliationMode ?? "baseline-procedural-and-applied-openings",
  };
});
const cohort = {
  ids: cohortEntries.map((entry) => entry.buildingId),
  count: cohortEntries.length,
  activeCount: cohortEntries.filter((entry) => entry.active).length,
  entries: cohortEntries,
  totals: {
    wallTriangleDelta: cohortEntries.reduce((sum, entry) => sum + entry.wallTriangleDelta, 0),
    openingSolidTriangles: cohortEntries.reduce((sum, entry) => sum + entry.openingSolidTriangles, 0),
    openingGlazingTriangles: cohortEntries.reduce((sum, entry) => sum + entry.openingGlazingTriangles, 0),
    frameTriangles: cohortEntries.reduce((sum, entry) => sum + entry.frameTriangles, 0),
    addedTriangles: cohortEntries.reduce((sum, entry) => sum + entry.addedTriangles, 0),
    maxAddedTrianglesPerBuilding: Math.max(...cohortEntries.map((entry) => entry.addedTriangles)),
  },
  rejectedCandidates,
};

const views = [
  { id: "existing-corner-control-w254297284-close", purpose: "existing Corner selective-depth control", x: 231.4, z: 57.95, targetX: 239.65, targetZ: 52.3 },
  { id: "new-cohort-dinsmore-close-w396640876", purpose: "manual brick storefront close view at Dinsmore Row", x: 340.55, z: 0.85, targetX: 350.55, targetZ: 8.85 },
  { id: "new-cohort-levering-punched-close-w44528648", purpose: "punched masonry control oblique close view at Hotel F/Levering Hall", x: 12.07, z: 216, targetX: 25.35, targetZ: 230.55 },
  { id: "glancing-university-row-w676432332", purpose: "glancing view along University Avenue storefront depth", x: 238.23, z: -9.08, targetX: 236.28, targetZ: 10.75 },
  { id: "new-cohort-warehouse-oblique-w396641010", purpose: "manual brick storefront oblique view at The Warehouse", x: 409.8, z: 163.5, targetX: 423.8, targetZ: 165.5, warehouseDetail: true },
  { id: "distant-corner-context-control", purpose: "distant/context control over the connected Corner commercial fabric", x: 293, z: 149, targetX: 214, targetZ: 34 },
  { id: "warehouse-seam-stability-a", purpose: "warehouse subdivided-wall glancing seam stability first capture", x: 409.55, z: 163.28, targetX: 423.8, targetZ: 165.5, stability: true },
  { id: "warehouse-seam-stability-b", purpose: "warehouse subdivided-wall glancing seam stability shifted capture", x: 409.95, z: 163.72, targetX: 423.8, targetZ: 165.5, stability: true },
];
const yawToward = (fromX, fromZ, toX, toZ) => Math.atan2(-(toX - fromX), -(toZ - fromZ));
const round = (value, digits = 5) => Number(value.toFixed(digits));

const consoleErrors = [];
const pageErrors = [];
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on("console", (message) => {
  if (message.type() === "error") consoleErrors.push(message.text());
});
page.on("pageerror", (error) => pageErrors.push(error.message));
await page.addInitScript(() => {
  globalThis.localStorage.setItem("uva-simulator:interface", JSON.stringify({
    version: 2,
    state: {
      settings: { qualityPreference: "high", season: "autumn", timeOfDay: "day", sound: false, reducedMotion: true, firstPerson: true },
      customization: { displayName: "Proof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
      discoveredLandmarks: [],
      foundMarks: [],
    },
  }));
});
await page.goto(url, { waitUntil: "domcontentloaded" });
await page.getByRole("button", { name: /enter the grounds/i }).first().click({ timeout: 60000 });
await page.getByRole("button", { name: /^pause$/i }).first().click({ timeout: 60000 });
await page.evaluate(() => {
  const heading = [...document.querySelectorAll("h2")].find((node) => node.textContent?.trim() === "Paused");
  const dialog = heading?.closest('[role="dialog"]');
  if (dialog instanceof HTMLElement) dialog.style.display = "none";
});
await page.waitForTimeout(2500);

const results = [];
for (const [index, view] of views.entries()) {
  const consoleStart = consoleErrors.length;
  const pageStart = pageErrors.length;
  const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
  const terrainY = terrain.sampleHeight(view.x, view.z);
  const raycastGroundY = collision.raycastDown(view.x, view.z, terrainY + 80);
  const groundY = raycastGroundY ?? terrainY;
  const roofDelta = raycastGroundY === null ? null : raycastGroundY - terrainY;
  const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).length;
  const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).length;
  const collisionViolation = raycastGroundY === null || Math.abs(roofDelta) > 0.03 || circleHits > 0 || capsuleHits > 0;
  await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
    globalThis.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
  }, { x: view.x, z: view.z, yaw, groundY });
  await page.waitForTimeout(view.stability ? 700 : 1400);
  const screenshotName = `${String(index + 1).padStart(2, "0")}-${view.id}.png`;
  await page.screenshot({ path: path.join(outDir, screenshotName), timeout: 60000 });
  if (view.warehouseDetail) {
    await page.screenshot({
      path: path.join(outDir, "warehouse-upper-crop.png"),
      clip: { x: 0, y: 0, width: 1100, height: 620 },
      timeout: 60000,
    });
  }
  const state = await page.evaluate(() => ({
    player: globalThis.__UVA_PERF__?.getPlayer() ?? null,
    renderer: globalThis.__UVA_PERF__?.getRendererInfo() ?? null,
  }));
  const viewConsoleErrors = consoleErrors.slice(consoleStart);
  const viewPageErrors = pageErrors.slice(pageStart);
  results.push({
    id: view.id,
    purpose: view.purpose,
    stability: Boolean(view.stability),
    ok: !collisionViolation && viewConsoleErrors.length === 0 && viewPageErrors.length === 0,
    screenshot: screenshotName,
    artifactPath: path.join(outDir, screenshotName),
    view: { x: view.x, z: view.z, yaw: round(yaw, 8), targetX: view.targetX, targetZ: view.targetZ, terrainY: round(terrainY), groundY: round(groundY) },
    collision: { violation: collisionViolation, roofDelta: roofDelta === null ? null : round(roofDelta), circleHits, capsuleHits },
    player: state.player,
    renderer: state.renderer,
    errors: { console: viewConsoleErrors, page: viewPageErrors },
  });
}
await browser.close();

const report = {
  schemaVersion: 2,
  lane: "selective-depth-ordinary-fabric-v2-20261206a",
  phase,
  url,
  artifactDir: outDir,
  generatedAt: new Date().toISOString(),
  cohort,
  runtimeActiveCohortIds: cohortEntries.filter((entry) => entry.active).map((entry) => entry.buildingId),
  zeroConsoleErrors: consoleErrors.length === 0,
  zeroPageErrors: pageErrors.length === 0,
  zeroCollisionViolations: results.every((view) => !view.collision.violation),
  totals: {
    views: results.length,
    passedViews: results.filter((view) => view.ok).length,
    failedViews: results.filter((view) => !view.ok).length,
    collisionViolations: results.filter((view) => view.collision.violation).length,
    consoleErrors: consoleErrors.length,
    pageErrors: pageErrors.length,
  },
  views: results,
  consoleErrors,
  pageErrors,
};
const reportPath = path.join(outDir, "ordinary-fabric-depth-proof.json");
await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ reportPath, zeroConsoleErrors: report.zeroConsoleErrors, zeroPageErrors: report.zeroPageErrors, zeroCollisionViolations: report.zeroCollisionViolations, totals: report.totals, cohortTotals: cohort.totals, activeCohort: report.runtimeActiveCohortIds, views: results.map((view) => ({ id: view.id, screenshot: view.screenshot, calls: view.renderer?.calls, triangles: view.renderer?.triangles, collisionViolation: view.collision.violation })) }, null, 2));
if (!report.zeroConsoleErrors || !report.zeroPageErrors || !report.zeroCollisionViolations) process.exitCode = 1;
