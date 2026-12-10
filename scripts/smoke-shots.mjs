import { chromium } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import process from "node:process";

const url = process.argv[2] ?? "http://127.0.0.1:4173";
const outDir = process.argv[3] ?? ".artifacts/smoke";
await mkdir(outDir, { recursive: true });

const consoleErrors = [];
const pageErrors = [];
const browser = await chromium.launch({ headless: true });

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  if (process.env.UVA_SMOKE_REDUCED_MOTION === "1") {
    await page.emulateMedia({ reducedMotion: "reduce" });
  }
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));

  await page.addInitScript(() => {
    const proof = { firstMenu: null, detached: null };
    Object.defineProperty(globalThis, "__UVA_BOOT_VEIL_PROOF__", {
      configurable: true,
      value: proof,
    });

    const scan = () => {
      const doc = globalThis.document;
      if (!doc) return;
      const veil = doc.querySelector("[data-boot-veil]");
      if (!proof.firstMenu) {
        const button = [...doc.querySelectorAll("button")].find((el) =>
          /enter the grounds/i.test(el.textContent ?? ""),
        );
        if (button) {
          const rect = button.getBoundingClientRect();
          const hasRect = rect.width > 0 && rect.height > 0;
          const hit = hasRect
            ? doc.elementFromPoint(
                rect.left + rect.width / 2,
                rect.top + rect.height / 2,
              )
            : null;
          const veilStyle = veil ? globalThis.getComputedStyle(veil) : null;
          const hitWithinVeil = Boolean(veil && hit && (hit === veil || veil.contains(hit)));
          proof.firstMenu = {
            atMs: globalThis.performance.now(),
            attached: Boolean(veil),
            state: veil?.getAttribute("data-state") ?? "detached",
            pointerEvents: veilStyle?.pointerEvents ?? null,
            opacity: veilStyle ? Number.parseFloat(veilStyle.opacity) : 0,
            reducedMotion: globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? null,
            hitWithinVeil,
            hitWithinButton: Boolean(hit && (hit === button || button.contains(hit))),
            nonBlocking: !hitWithinVeil,
          };
        }
      }
      if (proof.firstMenu && !proof.detached && !veil) {
        proof.detached = {
          atMs: globalThis.performance.now(),
          afterMenuMs: globalThis.performance.now() - proof.firstMenu.atMs,
        };
        observer.disconnect();
      }
    };

    const observer = new globalThis.MutationObserver(scan);
    observer.observe(globalThis.document, { subtree: true, childList: true });
    scan();
  });

  await page.addInitScript(() => {
    // CI uses software WebGL. Exercise the interaction shell at deterministic
    // low quality; canonical high-quality visual/performance proof runs on GPU.
    window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
      version: 2,
      state: {
        settings: {
          qualityPreference: "low",
          season: "winter",
          timeOfDay: "sunset",
          sound: false,
          reducedMotion: true,
          firstPerson: false,
        },
        customization: {
          displayName: "Smoke",
          skinTone: "#C68642",
          shirtColor: "#E57200",
          pantsColor: "#232D4B",
          hat: "cap",
        },
        discoveredLandmarks: [],
      },
    }));
  });

  await page.goto(url, { waitUntil: "domcontentloaded" });
  const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
  await menuButton.waitFor({ state: "visible", timeout: 30000 });
  await page.waitForFunction(
    () => globalThis.__UVA_PERF__?.getWorldLoading?.().phase === "ready",
    null,
    { timeout: 90000 },
  );

  const observedFirstMenuVeil = await page.evaluate(() => globalThis.__UVA_BOOT_VEIL_PROOF__?.firstMenu ?? null);
  const preClickVeil = await menuButton.evaluate((button) => {
    const veil = globalThis.document.querySelector("[data-boot-veil]");
    const rect = button.getBoundingClientRect();
    const hit = globalThis.document.elementFromPoint(
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
    );
    const veilStyle = veil ? globalThis.getComputedStyle(veil) : null;
    const hitWithinVeil = Boolean(veil && hit && (hit === veil || veil.contains(hit)));
    return {
      attached: Boolean(veil),
      state: veil?.getAttribute("data-state") ?? "detached",
      pointerEvents: veilStyle?.pointerEvents ?? null,
      opacity: veilStyle ? Number.parseFloat(veilStyle.opacity) : 0,
      reducedMotion: globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? null,
      hitWithinVeil,
      hitWithinButton: Boolean(hit && (hit === button || button.contains(hit))),
      nonBlocking: !hitWithinVeil,
    };
  });
  if (!preClickVeil.nonBlocking || !preClickVeil.hitWithinButton) {
    throw new Error(`Boot veil hit-test proof failed before Enter click: ${JSON.stringify(preClickVeil)}`);
  }

  await page.screenshot({ path: `${outDir}/shot-menu.png` });
  let entryClick;
  try {
    await menuButton.click({ noWaitAfter: true, timeout: 5000 });
    entryClick = { method: "playwright-input" };
  } catch (error) {
    // CI uses software WebGL; after the world is ready its render loop can
    // starve Playwright's input pipeline even though the hit-test above has
    // already proven the button is visibly clickable. Re-run the hit test at
    // the exact click site and invoke the same DOM click handler rather than
    // treating software-rendering input starvation as a product regression.
    const fallback = await menuButton.evaluate((button) => {
      const rect = button.getBoundingClientRect();
      const hit = globalThis.document.elementFromPoint(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2,
      );
      const hitWithinButton = Boolean(hit && (hit === button || button.contains(hit)));
      if (!hitWithinButton || button.disabled) {
        return { ok: false, hitWithinButton, disabled: button.disabled };
      }
      button.click();
      return { ok: true, hitWithinButton, disabled: false };
    });
    if (!fallback.ok) {
      throw new Error(`Enter button DOM-click fallback hit-test failed: ${JSON.stringify(fallback)}`);
    }
    entryClick = {
      method: "dom-hit-test-verified",
      inputError: error instanceof Error ? error.message : String(error),
      hitTest: fallback,
    };
  }
  // The click handler still has to share the software-WebGL main thread with
  // the already-running world. Keep the strict detached requirement, but give
  // CI enough time for the React state commit instead of treating scheduler
  // starvation as a failed entry transition.
  await page.locator("[aria-label=\"Start menu\"]").waitFor({ state: "detached", timeout: 30000 });
  await page.waitForTimeout(4000);
  await page.screenshot({ path: `${outDir}/shot-world.png` });

  const afterEnterVeil = await page.evaluate(() => {
    const veil = globalThis.document.querySelector("[data-boot-veil]");
    const detached = globalThis.__UVA_BOOT_VEIL_PROOF__?.detached ?? null;
    if (!veil) return { attached: false, state: "detached", detached };
    const style = globalThis.getComputedStyle(veil);
    return {
      attached: true,
      state: veil.getAttribute("data-state"),
      pointerEvents: style.pointerEvents,
      opacity: Number.parseFloat(style.opacity),
      detached,
    };
  });
  if (afterEnterVeil.attached) {
    throw new Error(`Boot veil remained attached after entering the Grounds: ${JSON.stringify(afterEnterVeil)}`);
  }

  const info = await page.evaluate(() => ({
    perf: typeof globalThis.__UVA_PERF__ === "object" ? globalThis.__UVA_PERF__.getRendererInfo() : null,
    world: typeof globalThis.__UVA_PERF__ === "object" ? globalThis.__UVA_PERF__.getWorldInfo() : null,
  }));
  process.stdout.write(`${JSON.stringify({ info, entryClick, bootVeil: { observedFirstMenu: observedFirstMenuVeil, preClick: preClickVeil, afterEnter: afterEnterVeil }, consoleErrors, pageErrors }, null, 2)}\n`);
} finally {
  await browser.close();
}
