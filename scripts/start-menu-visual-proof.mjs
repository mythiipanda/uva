import { chromium } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const url = process.argv[2] ?? "http://127.0.0.1:4444";
const outDir = process.argv[3] ?? ".artifacts/verify-uva/start-menu-action-layout";
await mkdir(outDir, { recursive: true });

const viewports = [
  { name: "narrow", width: 630, height: 772, mobile: false },
  { name: "desktop", width: 1440, height: 900, mobile: false },
  { name: "mobile", width: 390, height: 844, mobile: true },
];

const consoleErrors = [];
const pageErrors = [];
const browser = await chromium.launch({ headless: true });

async function waitForSettledMenu(page) {
  const menu = page.locator('section[aria-label="Start menu"]');
  await menu.waitFor({ state: "visible", timeout: 30000 });
  await page.waitForFunction(
    () => {
      const section = globalThis.document.querySelector('section[aria-label="Start menu"]');
      const phase = section?.getAttribute("data-world-loading-phase");
      return phase === "ready" || phase === "error";
    },
    undefined,
    { timeout: 60000 },
  );
  await page.evaluate(() => globalThis.document.fonts?.ready ?? Promise.resolve());
  await page.waitForTimeout(350);
}

async function collectLayout(page, viewport) {
  return page.evaluate((viewportConfig) => {
    const menu = globalThis.document.querySelector('section[aria-label="Start menu"]');
    const panel = menu?.querySelector(".plaque");
    const buttons = [...globalThis.document.querySelectorAll("button")];
    const byLabel = (pattern) => buttons.find((button) => pattern.test(button.textContent ?? ""));
    const enter = byLabel(/^Enter the Grounds/);
    const customize = byLabel(/^Customize$/);
    const settings = byLabel(/^Settings$/);
    const cluster = enter?.parentElement ?? null;

    const rectOf = (el) => {
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      return {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      };
    };
    const roundRect = (rect) =>
      rect
        ? Object.fromEntries(Object.entries(rect).map(([key, value]) => [key, Math.round(value * 10) / 10]))
        : null;
    const controlStyle = (el) => {
      if (!el) return null;
      const style = globalThis.getComputedStyle(el);
      return {
        text: el.textContent?.trim() ?? "",
        rect: roundRect(rectOf(el)),
        backgroundColor: style.backgroundColor,
        borderColor: style.borderColor,
        borderWidth: style.borderWidth,
        borderRadius: style.borderRadius,
        color: style.color,
        boxShadow: style.boxShadow,
        fontWeight: style.fontWeight,
      };
    };

    const overlapsBoxes = (a, b) =>
      a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    const panelRect = rectOf(panel);
    const menuRect = rectOf(menu);
    const controls = [...globalThis.document.querySelectorAll(".keycap")]
      .map((el) => roundRect(rectOf(el)))
      .filter((rect) => rect && rect.width > 0 && rect.height > 0);
    const attribution = [...globalThis.document.querySelectorAll("p")].find((p) =>
      /OpenStreetMap contributors/.test(p.textContent ?? ""),
    );
    const entries = [
      ["enter", enter],
      ["customize", customize],
      ["settings", settings],
    ];
    const buttonRects = entries.map(([name, el]) => [name, rectOf(el)]).filter(([, rect]) => Boolean(rect));
    const overlaps = [];
    for (let i = 0; i < buttonRects.length; i += 1) {
      for (let j = i + 1; j < buttonRects.length; j += 1) {
        if (overlapsBoxes(buttonRects[i][1], buttonRects[j][1])) {
          overlaps.push(`${buttonRects[i][0]}:${buttonRects[j][0]}`);
        }
      }
    }
    const settingsStyle = settings ? globalThis.getComputedStyle(settings) : null;
    const transparent = (color) => !color || color === "transparent" || color === "rgba(0, 0, 0, 0)";

    return {
      viewport: viewportConfig,
      menuRect: roundRect(menuRect),
      panelRect: roundRect(panelRect),
      clusterRect: roundRect(rectOf(cluster)),
      clusterClassName: cluster?.className ?? null,
      buttons: {
        enter: controlStyle(enter),
        customize: controlStyle(customize),
        settings: controlStyle(settings),
      },
      checks: {
        hasPanel: Boolean(panel),
        hasAllActions: Boolean(enter && customize && settings),
        overlaps,
        actionsWithinPanel: buttonRects.every(([, rect]) =>
          panelRect ? rect.left >= panelRect.left - 0.5 && rect.right <= panelRect.right + 0.5 : false,
        ),
        actionsWithinViewport: buttonRects.every(([, rect]) =>
          rect.left >= -0.5 && rect.right <= viewportConfig.width + 0.5,
        ),
        controlsCount: controls.length,
        attributionVisible: Boolean(attribution && rectOf(attribution).width > 0 && rectOf(attribution).height > 0),
        settingsHasVisibleAffordance: Boolean(
          settingsStyle &&
            (Number.parseFloat(settingsStyle.borderTopWidth) > 0 || !transparent(settingsStyle.backgroundColor)),
        ),
      },
      loadingPhase: menu?.getAttribute("data-world-loading-phase") ?? null,
    };
  }, viewport);
}

async function captureViewport(contextOptions) {
  const context = await browser.newContext({
    viewport: { width: contextOptions.width, height: contextOptions.height },
    deviceScaleFactor: 1,
    isMobile: contextOptions.mobile,
    hasTouch: contextOptions.mobile,
  });
  const page = await context.newPage();
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(`[${contextOptions.name}] ${msg.text()}`);
  });
  page.on("pageerror", (err) => pageErrors.push(`[${contextOptions.name}] ${err.message}`));

  await page.goto(url, { waitUntil: "domcontentloaded" });
  await waitForSettledMenu(page);
  await page.screenshot({ path: path.join(outDir, `${contextOptions.name}-menu.png`) });
  const layout = await collectLayout(page, contextOptions);

  if (contextOptions.name === "desktop") {
    const settings = page.getByRole("button", { name: "Settings" });
    await settings.hover();
    await page.waitForTimeout(120);
    await page.screenshot({ path: path.join(outDir, "desktop-settings-hover.png") });

    for (let i = 0; i < 6; i += 1) {
      const active = await page.evaluate(() => globalThis.document.activeElement?.textContent?.trim() ?? "");
      if (active === "Settings") break;
      await page.keyboard.press("Tab");
      await page.waitForTimeout(60);
    }
    layout.focusedAfterTabbing = await page.evaluate(() => globalThis.document.activeElement?.textContent?.trim() ?? null);
    await page.screenshot({ path: path.join(outDir, "desktop-settings-keyboard-focus.png") });

    await settings.click();
    await page.getByRole("dialog", { name: "Settings" }).waitFor({ state: "visible", timeout: 10000 });
    layout.settingsDialogOpens = true;
    await page.screenshot({ path: path.join(outDir, "desktop-settings-dialog.png") });
  }

  await writeFile(path.join(outDir, `${contextOptions.name}-layout.json`), `${JSON.stringify(layout, null, 2)}\n`);
  await context.close();
  return layout;
}

try {
  const layouts = [];
  for (const viewport of viewports) {
    layouts.push(await captureViewport(viewport));
  }
  const result = {
    url,
    capturedAt: new Date().toISOString(),
    layouts: layouts.map((layout) => ({
      viewport: layout.viewport.name,
      loadingPhase: layout.loadingPhase,
      checks: layout.checks,
      focusedAfterTabbing: layout.focusedAfterTabbing ?? null,
      settingsDialogOpens: layout.settingsDialogOpens ?? null,
    })),
    consoleErrors,
    pageErrors,
  };
  await writeFile(path.join(outDir, "start-menu-proof.json"), `${JSON.stringify(result, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
} finally {
  await browser.close();
}
