# Entering and exploring the Grounds

## Sub-features

- Boot veil and world-data loading.
- Start menu with the `Enter the Grounds` call to action.
- Transition from menu into the live Three.js Grounds.
- HUD arrival state: bucket-list plaque, circular minimap, network/session badge, movement hints, and chat pill.
- World population: OSM-derived buildings, roads/paths, green areas, trees, and 29 curated landmarks.

## How to get to it (user POV)

1. Open the app URL.
2. Wait for the boot veil to finish and the start menu to appear.
3. Read the title and control hints, then click `Enter the Grounds`.
4. The menu lifts away and the player appears on the Grounds with the HUD overlaid.
5. Explore with `WASD`/arrow keys, drag the canvas to look, `Shift` to sprint, and `Space` to jump.

## Driving it with the browser harness

Use the repo baseline smoke as the primary proof:

```powershell
$run = ".artifacts/verify-uva/<yyyyMMdd-HHmmss>-entering-grounds"
New-Item -ItemType Directory -Force $run | Out-Null
node scripts/smoke-shots.mjs http://localhost:4444 $run | Tee-Object "$run/smoke-shots-output.json"
```

What the harness does and what to inspect:

- Waits for `getByRole("button", { name: /enter the grounds/i })`.
- Captures `shot-menu.png` before clicking.
- Clicks the real button, waits four seconds, and captures `shot-world.png`.
- Reads `window.__UVA_PERF__.getRendererInfo()` and `window.__UVA_PERF__.getWorldInfo()`.
- Prints `consoleErrors` and `pageErrors`; both must be `[]` for PASS.

Useful passing state at the time this map was seeded: `world.buildings` is `4942`, `world.landmarks` is `29`, renderer calls/triangles are nonzero, the menu screenshot shows `Enter the Grounds`, and the world screenshot shows the live scene/HUD rather than a blank canvas.

For a manual feature probe, use the same entry selector and then assert visible HUD landmarks such as `Open Grounds map`, `Chat`, `OFFLINE`/`online`, and movement hints. Capture before/after screenshots in the run directory.

## Gotchas

- The menu button participates in entrance motion. If a synthetic click immediately after visibility times out, wait about one second for the motion to settle; `smoke-shots.mjs` avoids this by taking the menu screenshot first.
- Entering the game does not request pointer lock; mouse look uses canvas drag so HUD controls remain clickable. If `document.pointerLockElement` becomes the canvas in a future regression, inspect HUD click behavior carefully in headless Chromium.
- Local preview normally shows `OFFLINE`; that is intentional because `/api/realtime` is not served by `vite preview` in a non-Vercel build.
- Headless FPS varies widely. Do not fail entry solely because FPS is low; fail on blank rendering, missing world info, exceptions, or console/page errors.
- `window.__UVA_PERF__` is evidence instrumentation. Do not use `teleport` to replace the required real click on `Enter Grounds`.
