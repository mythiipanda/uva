import { chromium } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTeleportPlanner } from "../src/game/world/teleport.ts";
import { NAVIGATION_EXACT_ARRIVAL_OFFSET_METERS } from "../src/types/game.ts";

const url = process.argv[2] ?? "http://localhost:4444";
const outDir = process.argv[3] ?? ".artifacts/verify-uva/navigation-trust";
await mkdir(outDir, { recursive: true });

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const collision = createCollisionSystem(world);
const planner = createTeleportPlanner(world, collision);
const landmarkById = new Map(world.landmarks.map((landmark) => [landmark.id, landmark]));

const consoleErrors = [];
const pageErrors = [];
const proofs = [];
let fatalError = null;
let browser;

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function horizontalError(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function expectedFeedbackCopy(landmark, destination) {
  return destination.arrivalOffset <= NAVIGATION_EXACT_ARRIVAL_OFFSET_METERS
    ? `Arrived at ${landmark.name}`
    : `Arrived at the outdoor approach to ${landmark.name}`;
}

async function readPlayer(page) {
  return page.evaluate(() => globalThis.__UVA_PERF__?.getPlayer?.() ?? null);
}

async function readOutcomes(page) {
  return page.evaluate(() => globalThis.__UVA_PERF__?.getNavigationTeleportOutcomes?.() ?? []);
}

async function assertClosed(locator, label) {
  await locator.waitFor({ state: "detached", timeout: 5000 }).catch(async () => {
    if (await locator.isVisible().catch(() => false)) throw new Error(`${label} did not close`);
  });
}

async function verifyTeleportOutcome(page, { proofId, interactionPath, landmarkId, activate }) {
  const landmark = landmarkById.get(landmarkId);
  if (!landmark) throw new Error(`${proofId}: unknown landmark ${landmarkId}`);
  const beforePlayer = await readPlayer(page);
  if (!beforePlayer) throw new Error(`${proofId}: player unavailable before activation`);
  const beforeOutcomes = await readOutcomes(page);
  const expected = planner.destinationFor(landmarkId, beforePlayer.yaw);
  if (!expected) throw new Error(`${proofId}: node planner returned no destination for ${landmarkId}`);
  const expectedCopy = expectedFeedbackCopy(landmark, expected);

  await activate();

  const notifications = page.locator('section[aria-label="Notifications"]');
  const copyLocator = notifications.getByText(expectedCopy, { exact: true }).first();
  await copyLocator.waitFor({ timeout: 4000 });
  const visibleCopy = (await copyLocator.textContent())?.trim() ?? "";
  await page.waitForFunction(
    (count) => (globalThis.__UVA_PERF__?.getNavigationTeleportOutcomes?.().length ?? 0) === count,
    beforeOutcomes.length + 1,
    { timeout: 4000 },
  );
  await page.waitForTimeout(250);

  const outcomes = await readOutcomes(page);
  const outcome = outcomes.at(-1) ?? null;
  const player = await readPlayer(page);
  if (!outcome) throw new Error(`${proofId}: no outcome was recorded`);
  if (!player) throw new Error(`${proofId}: player unavailable after activation`);

  const outcomeDestinationError = outcome.status === "arrived" ? horizontalError(outcome, expected) : null;
  const playerHorizontalError = horizontalError(player, expected);
  const playerGroundError = Math.abs(player.y - expected.groundY);
  const circleHits = collision.resolveCircle(expected.x, expected.z, 0.62, expected.groundY).length;
  const capsuleHits = collision.resolveCapsule(expected.x, expected.z, 0.62, expected.groundY + 0.03, expected.groundY + 1.95).length;
  const failures = [];

  if (outcome.type !== "navigation-teleport-result") failures.push("latest outcome has the wrong type");
  if (outcome.status !== "arrived") failures.push(`unexpected outcome status ${outcome.status}`);
  if (outcome.landmarkId !== landmarkId) failures.push(`outcome landmark ${outcome.landmarkId}`);
  if (outcomeDestinationError !== null && outcomeDestinationError > 0.05) failures.push(`outcome destination error ${outcomeDestinationError.toFixed(3)}m`);
  if (playerHorizontalError > 0.05) failures.push(`player horizontal error ${playerHorizontalError.toFixed(3)}m`);
  if (playerGroundError > 0.05) failures.push(`player ground error ${playerGroundError.toFixed(3)}m`);
  if (circleHits !== 0) failures.push(`circle collision hits ${circleHits}`);
  if (capsuleHits !== 0) failures.push(`capsule collision hits ${capsuleHits}`);
  if ((expected.arrivalOffset <= NAVIGATION_EXACT_ARRIVAL_OFFSET_METERS ? "exact" : "outdoor-approach") !== outcome.arrival) failures.push(`arrival metadata ${outcome.arrival}`);

  const proof = {
    proofId,
    interactionPath,
    landmarkId,
    landmarkName: landmark.name,
    expectedCopy,
    visibleCopy,
    outcome,
    expectedDestination: {
      x: expected.x,
      z: expected.z,
      yaw: expected.yaw,
      groundY: expected.groundY,
      arrivalOffset: expected.arrivalOffset,
    },
    player,
    playerHorizontalError,
    playerGroundError,
    outcomeDestinationError,
    collisionCircleHits: circleHits,
    collisionCapsuleHits: capsuleHits,
    outcomeCountDelta: outcomes.length - beforeOutcomes.length,
    ok: failures.length === 0 && outcomes.length - beforeOutcomes.length === 1,
    failures,
  };
  if (!proof.ok) throw new Error(`${proofId}: ${failures.join("; ") || "outcome count was not exactly one"}`);
  proofs.push(proof);
  return proof;
}

async function enterGrounds(page) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  const enter = page.getByRole("button", { name: /enter the grounds/i }).first();
  await enter.waitFor({ state: "visible", timeout: 30000 });
  await enter.click();
  await page.waitForFunction(
    () => globalThis.__UVA_PERF__?.getNavigationStatus?.().ready === true,
    undefined,
    { timeout: 30000 },
  );
  await page.waitForTimeout(350);
}

async function openMap(page, method) {
  if (method === "keyboard") await page.keyboard.press("m");
  else await page.getByRole("button", { name: "Open Grounds map" }).click();
  const dialog = page.getByRole("dialog", { name: /grounds map/i });
  await dialog.waitFor({ state: "visible", timeout: 10000 });
  return dialog;
}

async function selectInMap(dialog, landmarkName) {
  await dialog.getByLabel("Search the Grounds register").fill(landmarkName);
  const row = dialog.locator("ul").getByRole("button", { name: new RegExp(`^${escapeRegExp(landmarkName)}`, "i") }).first();
  await row.waitFor({ state: "visible", timeout: 4000 });
  await row.click();
  const walk = dialog.getByRole("button", { name: /walk there/i });
  await walk.waitFor({ state: "visible", timeout: 4000 });
  return walk;
}

try {
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await enterGrounds(page);

  const firstMap = await openMap(page, "minimap");
  await firstMap.getByText("The Grounds keep moving while you browse.").waitFor({ timeout: 4000 });
  await page.screenshot({ path: path.join(outDir, "01-map-open.png") });
  const rotundaWalk = await selectInMap(firstMap, "Rotunda");
  await firstMap.getByText("Walk there may choose a safe outdoor approach.").waitFor({ timeout: 4000 });
  await verifyTeleportOutcome(page, {
    proofId: "nav-map-valid-desktop",
    interactionPath: "minimap-full-map-register-walk-there",
    landmarkId: "rotunda",
    activate: () => rotundaWalk.click(),
  });
  await assertClosed(firstMap, "Grounds map");
  await page.screenshot({ path: path.join(outDir, "02-after-rotunda.png") });

  await page.keyboard.press("Control+K");
  const palette = page.getByRole("dialog", { name: /grounds command palette/i });
  await palette.waitFor({ state: "visible", timeout: 5000 });
  await palette.getByPlaceholder("Where to, Hoo?").fill("Newcomb Hall");
  await verifyTeleportOutcome(page, {
    proofId: "nav-palette-valid-desktop",
    interactionPath: "ctrl-k-search-enter",
    landmarkId: "newcomb-hall",
    activate: () => page.keyboard.press("Enter"),
  });
  await assertClosed(palette, "Grounds command palette");
  await page.screenshot({ path: path.join(outDir, "03-after-newcomb.png") });

  const scottMap = await openMap(page, "keyboard");
  const scottWalk = await selectInMap(scottMap, "Scott Stadium");
  await verifyTeleportOutcome(page, {
    proofId: "nav-map-approach-copy",
    interactionPath: "keyboard-full-map-register-walk-there",
    landmarkId: "scott-stadium",
    activate: () => scottWalk.click(),
  });
  await assertClosed(scottMap, "Grounds map");
  await page.screenshot({ path: path.join(outDir, "04-after-scott-stadium.png") });

  const lawnMap = await openMap(page, "keyboard");
  const lawnWalk = await selectInMap(lawnMap, "The Lawn");
  await verifyTeleportOutcome(page, {
    proofId: "nav-map-exact-copy",
    interactionPath: "keyboard-full-map-register-walk-there",
    landmarkId: "the-lawn",
    activate: () => lawnWalk.click(),
  });
  await assertClosed(lawnMap, "Grounds map");
  await page.screenshot({ path: path.join(outDir, "05-after-the-lawn.png") });
} catch (error) {
  fatalError = error instanceof Error ? error.message : String(error);
  if (browser) {
    const pages = browser.contexts().flatMap((context) => context.pages());
    if (pages[0]) await pages[0].screenshot({ path: path.join(outDir, "navigation-trust-failure.png") }).catch(() => undefined);
  }
} finally {
  const result = {
    url,
    viewport: { width: 1280, height: 800 },
    proofs,
    consoleErrors,
    pageErrors,
    fatalError,
    ok: !fatalError && consoleErrors.length === 0 && pageErrors.length === 0 && proofs.length === 4 && proofs.every((proof) => proof.ok),
  };
  await writeFile(path.join(outDir, "navigation-trust.json"), `${JSON.stringify(result, null, 2)}\n`, "utf8");
  if (browser) await browser.close();
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (!result.ok) process.exitCode = 1;
}
