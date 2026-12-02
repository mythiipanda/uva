---
name: verify-uva
description: Verify user-facing UVA Simulator behavior in a real browser. Use when validating gameplay entry, traversal, maps, panels, chat/realtime degradation, or before accepting UI/interaction changes.
allowed-tools:
  - read
  - grep
  - glob
  - exec
---

# Verify UVA

Prove behavior in the running Vite/React/Three app. The proof standard is a real browser run, feature-specific screenshots or state, and **zero console errors and zero page errors** unless the run is intentionally reproducing a defect.

All commands are Windows-compatible PowerShell or plain `npm`/`node` commands. Evidence belongs under `.artifacts/verify-uva/`; keep that directory intact.

## Feature map

Read the file for the feature being verified before driving it:

| Feature | File |
| --- | --- |
| Entering and exploring the Grounds | `features/entering-grounds.md` |
| Traversal movement and skyline hitches | `features/traversal-movement.md` |
| Minimap and full Grounds map | `features/maps.md` |
| Pause, settings, and overlay panels | `features/pause-settings-panels.md` |
| Chat and realtime degradation | `features/chat-realtime-degradation.md` |

## Launch

Use a production build and preview server for the closest shipped-browser behavior:

```powershell
npm ci            # only when node_modules is absent or stale
npm run build
npm run preview -- --port 4444 --strictPort
```

Run the preview command in a separate/background terminal. Check readiness before driving:

```powershell
Invoke-WebRequest -UseBasicParsing http://localhost:4444 -TimeoutSec 5
```

A `200` response means the app is ready. If port 4444 is occupied, choose another local port and use it consistently, or use the production URL `https://uva-pi.vercel.app` when the task allows hosted evidence.

Local preview is intentionally realtime-offline: `vite preview` does not serve `/api/realtime`, and the build only enables that endpoint when `VERCEL=1` at build time. This is expected product behavior, not a page error.

## Doctor

Use this table before changing test procedure:

| Symptom | Meaning and next check |
| --- | --- |
| `'tsc' is not recognized` | Dependencies are missing. Run `npm ci`, then rebuild. |
| Preview port refuses connections | The background preview exited or is still starting. Check its terminal output, then `Invoke-WebRequest` again. |
| Port already in use | Pick another port with `npm run preview -- --port <port> --strictPort`; do not kill an unknown process. |
| `Enter Grounds` never appears | Inspect whether the boot veil is still present and whether `public/data/world.bin` was copied into `dist`. Capture the console before retrying. |
| `Enter Grounds` click times out immediately after it appears | Wait for the entrance motion to settle (about one second), then click. The repo smoke script already does this indirectly by screenshotting first. |
| HUD buttons are hard to click in headless Chromium | Pointer lock may be active on the canvas. For diagnosis, evaluate `document.pointerLockElement`; keyboard-driven verification should use `Escape`/inputs as the real user paths. |
| `smoke-traversal` evidence looks stale | That script overwrites tracked `.artifacts/smoke-*.png` files. Check timestamps and copy immediately after a successful run. |
| Network badge says `offline` in local preview | Expected. Prove the realtime wire separately with `node scripts/verify-realtime.mjs` or use the production deployment. |
| Low headless FPS | Headless GPU numbers are reference values only. A blank canvas, zero frames, console errors, or missing world info are failures; low FPS alone is not. |

## Drive

Create one run directory per proof and keep every artifact in it:

```powershell
$run = ".artifacts/verify-uva/<yyyyMMdd-HHmmss>-<feature>"
New-Item -ItemType Directory -Force $run | Out-Null
```

Baseline menu-to-world proof:

```powershell
node scripts/smoke-shots.mjs http://localhost:4444 $run | Tee-Object "$run/smoke-shots-output.json"
```

`smoke-shots.mjs` drives menu -> `Enter Grounds` -> world, captures `shot-menu.png` and `shot-world.png` in the supplied output directory, and prints renderer/world info plus `consoleErrors` and `pageErrors` as JSON. Inspect the JSON: both error arrays must be empty for a passing proof.

Traversal proof:

```powershell
$env:UVA_BASE_URL = "http://localhost:4444"
node scripts/smoke-traversal.mjs | Tee-Object "$run/smoke-traversal-output.json"
Copy-Item .artifacts/smoke-menu.png,.artifacts/smoke-moving.png,.artifacts/smoke-hitch.png,.artifacts/smoke-after-hitch.png $run -ErrorAction SilentlyContinue
```

`smoke-traversal.mjs` uses the real keyboard path (`w`, `Shift`, `Space`, `e`), teleports only through the exposed `window.__UVA_PERF__.teleport` debug hook, exercises the Pavilion V skyline hitch, and prints prompt text, toast text, FPS, and errors. It writes fixed tracked screenshot names under `.artifacts/`; copy them into `$run` immediately.

Realtime wire proof:

```powershell
node scripts/verify-realtime.mjs | Tee-Object "$run/verify-realtime-output.txt"
```

This starts a local realtime server on an ephemeral port and proves two-client presence, chat echo, transforms, emotes, Beta Bridge paint sync, malformed-message rejection, rate limiting, and leave behavior. It is a Node/WebSocket proof rather than a browser proof; pair it with browser evidence for the chat UI.

For feature-specific browser driving, write the probe under the run directory and use the repo's installed Playwright Chromium. Follow the interaction loop in the feature file: capture before state, perform one action, capture after state, assert visible state, print errors. Prefer these stable selectors over coordinates:

- `getByRole("button", { name: /enter grounds/i })`
- `getByRole("button", { name: "Open Grounds map" })`
- `getByRole("dialog", { name: "Grounds Map" })`
- `getByRole("img", { name: "Map of the Grounds" })`
- `getByRole("dialog", { name: "Paused" })`
- `getByRole("dialog", { name: "Settings" })`
- `getByRole("dialog", { name: "Your Cavalier" })`
- `getByLabel("Chat message")`
- `getByRole("button", { name: "Send message" })`
- `canvas` for the Three.js surface and `.engraved-veil` for the menu veil

The browser debug hook `window.__UVA_PERF__` exposes `teleport(x, z, yaw)`, `setViewpoint`, `getWorldInfo()`, and `getRendererInfo()`. Use it for positioning and renderer state, not as a substitute for the user action being proven.

## Evidence

A complete run directory contains:

1. Screenshots or snapshots for each meaningful state transition.
2. Command output saved beside them (`smoke-shots-output.json`, traversal output, realtime output, or probe output).
3. A short `result.md` naming the app URL, command(s), git commit, feature file followed, pass/fail result, and console/page-error counts.

Never hide failures: if `consoleErrors` or `pageErrors` is nonempty, quote the exact text in `result.md` and report ISSUES. If a selector or user path fails, capture that as evidence too; do not silently replace it with a debug hook.

Windows PowerShell 5.1 `Tee-Object` writes files as UTF-16. Content is still valid evidence; normalize a copy to UTF-8 only when machine parsing or committing requires it, and note that normalization in `result.md`.

## Cleanup

Cleanup means stopping only the processes and temporary browser sessions started for verification:

1. Close the Playwright browser (the repo scripts do this themselves).
2. Stop the preview server in the terminal where it was started.
3. If `smoke-traversal` overwrote the tracked `.artifacts/smoke-*.png` files and they were clean before the run, restore only those tracked files after copying evidence:

```powershell
git restore -- .artifacts/smoke-menu.png .artifacts/smoke-moving.png .artifacts/smoke-hitch.png .artifacts/smoke-after-hitch.png
```

If those files were already dirty before the run, leave them untouched and report the pre-existing state. Keep `.artifacts/verify-uva/` and every completed run directory. Do not delete evidence during cleanup.

## Helpers

Existing repo helpers:

- `npm run verify` — TypeScript, unit/integration tests, production build. Run it when runtime code changed; documentation-only verification does not require it.
- `node scripts/smoke-shots.mjs [url] [outDir]` — baseline browser smoke with screenshots and renderer/world JSON.
- `node scripts/smoke-traversal.mjs` — movement and skyline hitch browser smoke; set `UVA_BASE_URL` first.
- `node scripts/verify-realtime.mjs` — local realtime protocol proof.
- `npm run perf -- --sample-ms=4000` — performance reference artifacts under `.artifacts/perf/`; use only for performance tasks.

When runtime code changes, run the narrowest relevant test first, then `npm run verify` before reporting completion. When only verification documentation changes, prove the documented browser flow and state that runtime tests were not required.
