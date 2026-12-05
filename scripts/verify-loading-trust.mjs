import { chromium } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const url = process.argv[2] ?? "http://localhost:4444";
const outDir = process.argv[3] ?? ".artifacts/verify-uva/loading-trust";
await mkdir(outDir, { recursive: true });

const LOADING_BUTTON = "Enter the Grounds while loading";
const DEGRADED_BUTTON = "Enter the Grounds without the world";
const LOADING_NOTICE = "The world is still loading. Entry is allowed, but navigation may not be ready yet.";
const ERROR_NOTICE = "World loading failed. Entry is degraded and navigation may be unavailable.";
const LOADING_HUD = "World loading — navigation may not be ready";
const ERROR_HUD = "World unavailable — navigation limited";

function attachErrorCapture(page, errors) {
  page.on("console", (message) => {
    if (message.type() === "error") errors.consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => errors.pageErrors.push(error.message));
}

async function readState(page) {
  return page.evaluate(() => {
    const clean = (text) => (text ?? "").replace(/\s+/g, " ").trim();
    const veil = document.querySelector("[data-boot-veil]");
    const menu = document.querySelector('[aria-label="Start menu"]');
    const button = menu
      ? [...menu.querySelectorAll("button")].find((el) => /enter the grounds/i.test(el.textContent ?? ""))
      : null;
    const menuNotice = menu ? clean([...menu.querySelectorAll('p[role="status"]')].map((el) => el.textContent).join(" ")) : null;
    const hudNotice = clean(
      [...document.querySelectorAll('section[aria-label="Grounds status"] [data-world-loading-phase]')]
        .map((el) => el.textContent)
        .join(" "),
    );
    return {
      veilPhase: veil?.getAttribute("data-world-loading-phase") ?? null,
      veilText: veil ? clean(veil.textContent) : null,
      menuPhase: menu?.getAttribute("data-world-loading-phase") ?? null,
      menuButton: button ? clean(button.textContent) : null,
      menuNotice: menuNotice || null,
      hudNotice: hudNotice || null,
      loading: globalThis.__UVA_PERF__?.getWorldLoading?.() ?? null,
      world: globalThis.__UVA_PERF__?.getWorldInfo?.() ?? null,
      navigationReady: globalThis.__UVA_PERF__?.getNavigationStatus?.().ready === true,
    };
  });
}

async function observeUntilMenu(page) {
  const transitions = [];
  let lastKey = "";
  const startedAt = Date.now();
  for (;;) {
    const state = await readState(page);
    const key = `${state.veilPhase}|${state.menuPhase}|${state.menuButton}`;
    if (key !== lastKey) {
      transitions.push({ atMs: Date.now() - startedAt, ...state });
      lastKey = key;
    }
    if (state.menuButton) return { state, transitions };
    if (Date.now() - startedAt > 30000) throw new Error(`menu did not appear; last state ${JSON.stringify(state)}`);
    await page.waitForTimeout(50);
  }
}

async function waitForWorldReady(page) {
  await page.waitForFunction(
    () =>
      globalThis.__UVA_PERF__?.getNavigationStatus?.().ready === true &&
      globalThis.__UVA_PERF__?.getWorldLoading?.().phase === "ready",
    undefined,
    { timeout: 30000 },
  );
  await page.waitForTimeout(350);
}

function expectFact(failures, condition, message) {
  if (!condition) failures.push(message);
}

async function proveThrottledSuccess(browser) {
  const errors = { consoleErrors: [], pageErrors: [] };
  const failures = [];
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  attachErrorCapture(page, errors);
  await page.route("**/assets/GameEngine-*.js", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 5000));
    await route.continue();
  });
  await page.route("**/data/world.bin", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    await route.continue();
  });

  await page.goto(url, { waitUntil: "domcontentloaded" });
  const observed = await observeUntilMenu(page);
  const menuButton = page.locator('[aria-label="Start menu"]').getByRole("button", { name: /enter the grounds/i }).first();
  await menuButton.waitFor({ state: "visible", timeout: 5000 });
  await page.screenshot({ path: path.join(outDir, "01-menu-while-loading.png") });

  expectFact(failures, observed.transitions.some((state) => state.veilPhase === "fetching"), "throttled boot did not expose fetching");
  expectFact(failures, observed.transitions.every((state) => !(state.veilText ?? "").includes("%")), "boot veil rendered a percentage");
  expectFact(failures, observed.transitions.some((state) => state.veilText?.includes("Waiting for the first bytes")), "fetching veil did not report the truthful byte state");
  expectFact(failures, observed.state.menuButton === LOADING_BUTTON, `menu button was ${observed.state.menuButton}`);
  expectFact(failures, observed.state.menuNotice === LOADING_NOTICE, `menu notice was ${observed.state.menuNotice}`);

  await menuButton.click();
  await page.waitForTimeout(300);
  const entered = await readState(page);
  await page.screenshot({ path: path.join(outDir, "02-entered-while-loading.png") });
  expectFact(failures, entered.hudNotice === LOADING_HUD, `loading HUD notice was ${entered.hudNotice}`);

  await waitForWorldReady(page);
  const ready = await readState(page);
  await page.screenshot({ path: path.join(outDir, "03-world-ready.png") });
  expectFact(failures, ready.loading?.phase === "ready", `world loading phase was ${ready.loading?.phase}`);
  expectFact(failures, ready.hudNotice === null, `ready HUD notice was ${ready.hudNotice}`);
  expectFact(failures, ready.loading?.bytesReceived === ready.world?.bytes, "decoded byte fact did not match world data bytes");
  expectFact(failures, (ready.loading?.buildings ?? 0) > 0 && (ready.loading?.landmarks ?? 0) > 0, "ready state lacked world counts");

  await page.close();
  return { ...errors, failures, transitions: observed.transitions, entered, ready };
}

async function proveFailureRecovery(browser) {
  const errors = { consoleErrors: [], pageErrors: [] };
  const failures = [];
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  attachErrorCapture(page, errors);
  let invalidServed = false;
  await page.route("**/data/world.bin", async (route) => {
    if (!invalidServed) {
      invalidServed = true;
      await route.fulfill({
        status: 200,
        contentType: "application/octet-stream",
        body: Buffer.from([1, 2, 3]),
      });
      return;
    }
    await route.continue();
  });

  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-boot-veil][data-world-loading-phase="error"]', { timeout: 10000 });
  const failure = await readState(page);
  await page.screenshot({ path: path.join(outDir, "04-world-data-error.png") });
  expectFact(failures, failure.veilText?.includes("The Grounds would not load"), "failure veil did not name the data failure");
  expectFact(failures, failure.veilText?.includes(DEGRADED_BUTTON), "failure veil did not honestly label degraded entry");
  expectFact(failures, !failure.veilText?.includes("%"), "failure veil rendered a percentage");

  await page.getByRole("button", { name: "Try again" }).click();
  const observed = await observeUntilMenu(page);
  await waitForWorldReady(page);
  const recovered = await readState(page);
  await page.screenshot({ path: path.join(outDir, "05-world-retry-recovered.png") });
  expectFact(failures, recovered.loading?.phase === "ready", `retry ended in ${recovered.loading?.phase}`);
  expectFact(failures, recovered.navigationReady === true, "navigation was not ready after retry");

  await page.close();
  return { ...errors, failures, failure, recovered, transitions: observed.transitions };
}

async function proveDegradedEntry(browser) {
  const errors = { consoleErrors: [], pageErrors: [] };
  const failures = [];
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  attachErrorCapture(page, errors);
  await page.route("**/data/world.bin", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/octet-stream",
      body: Buffer.from([1, 2, 3]),
    });
  });

  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-boot-veil][data-world-loading-phase="error"]', { timeout: 10000 });
  await page.getByRole("button", { name: DEGRADED_BUTTON }).click();
  const menuButton = page.locator('[aria-label="Start menu"]').getByRole("button", { name: DEGRADED_BUTTON }).first();
  await menuButton.waitFor({ state: "visible", timeout: 5000 });
  const menu = await readState(page);
  await page.screenshot({ path: path.join(outDir, "06-degraded-menu.png") });
  expectFact(failures, menu.menuButton === DEGRADED_BUTTON, `degraded menu button was ${menu.menuButton}`);
  expectFact(failures, menu.menuNotice === ERROR_NOTICE, `degraded menu notice was ${menu.menuNotice}`);

  await menuButton.click();
  await page.waitForTimeout(500);
  const hud = await readState(page);
  await page.screenshot({ path: path.join(outDir, "07-degraded-hud.png") });
  expectFact(failures, hud.hudNotice === ERROR_HUD, `degraded HUD notice was ${hud.hudNotice}`);

  await page.close();
  return { ...errors, failures, menu, hud };
}

let browser;
let fatalError = null;
const scenarios = {};
try {
  browser = await chromium.launch({ headless: true });
  scenarios.throttledSuccess = await proveThrottledSuccess(browser);
  scenarios.failureRecovery = await proveFailureRecovery(browser);
  scenarios.degradedEntry = await proveDegradedEntry(browser);
} catch (error) {
  fatalError = error instanceof Error ? error.message : String(error);
  if (browser) {
    const pages = browser.contexts().flatMap((context) => context.pages());
    if (pages[0]) await pages[0].screenshot({ path: path.join(outDir, "loading-trust-failure.png") }).catch(() => undefined);
  }
} finally {
  const scenarioList = Object.entries(scenarios).map(([name, scenario]) => ({
    name,
    consoleErrors: scenario.consoleErrors,
    pageErrors: scenario.pageErrors,
    failures: scenario.failures,
    ok: scenario.consoleErrors.length === 0 && scenario.pageErrors.length === 0 && scenario.failures.length === 0,
  }));
  const result = {
    url,
    scenarios: scenarioList,
    details: scenarios,
    fatalError,
    ok: !fatalError && scenarioList.length === 3 && scenarioList.every((scenario) => scenario.ok),
  };
  await writeFile(path.join(outDir, "loading-trust.json"), `${JSON.stringify(result, null, 2)}\n`, "utf8");
  if (browser) await browser.close();
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (!result.ok) process.exitCode = 1;
}
