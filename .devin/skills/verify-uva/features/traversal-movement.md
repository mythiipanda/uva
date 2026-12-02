# Traversal movement and skyline hitches

## Sub-features

- Walking with `WASD` or arrow keys.
- Sprinting with `Shift` and jumping with `Space`.
- Camera-relative third-person movement over collision-aware Grounds geometry.
- Traversal flourishes such as rolls, mantles, and flow streaks.
- Skyline hitch prompts and rides, represented in the smoke path by the Pavilion V hitch.

## How to get to it (user POV)

1. Open the app, wait for the menu, and click `Enter Grounds`.
2. Hold `W` or an arrow key to walk; hold `Shift` to sprint.
3. Tap `Space` to jump and use mouse drag/pointer lock to look around.
4. Near a skyline hitch, read the bottom-center prompt and press `E` to ride it.
5. Watch for the interaction prompt and mechanic toast confirming the hitch/ride.

## Driving it with the browser harness

Use the repo traversal smoke:

```powershell
$run = ".artifacts/verify-uva/<yyyyMMdd-HHmmss>-traversal"
New-Item -ItemType Directory -Force $run | Out-Null
$env:UVA_BASE_URL = "http://localhost:4444"
node scripts/smoke-traversal.mjs | Tee-Object "$run/smoke-traversal-output.json"
Copy-Item .artifacts/smoke-menu.png,.artifacts/smoke-moving.png,.artifacts/smoke-hitch.png,.artifacts/smoke-after-hitch.png $run -ErrorAction SilentlyContinue
```

Passing output shape:

- `entered` is `true`.
- `promptText` includes `Skyline hitch — Pavilion V`.
- `toastText` includes hitch/ride text after pressing `e`.
- `fps` is nonzero.
- `errors` is `[]`.

The script uses real key events for movement and interaction: `w`, `Shift`, `Space`, and `e`. Its only positioning shortcut is `window.__UVA_PERF__.teleport`, first to the spawn approach and then near the Pavilion V hitch anchor; that is acceptable setup, while the behavior under test remains keyboard-driven.

Inspect `smoke-moving.png`, `smoke-hitch.png`, and `smoke-after-hitch.png` copied into the run directory. They should show distinct world states rather than three identical frames.

## Gotchas

- `smoke-traversal.mjs` writes fixed local paths: `.artifacts/smoke-menu.png`, `.artifacts/smoke-moving.png`, `.artifacts/smoke-hitch.png`, and `.artifacts/smoke-after-hitch.png`. Copy them into the run directory immediately. `.artifacts/` is intentionally untracked, so no git restore step is needed.
- Headless FPS is a reference signal only. In a seeded interview run it was single digits/low tens in headless Chromium while the behavior still passed.
- `entered` is derived by finding a button whose text matches `enter`; a false value means the menu did not enter and the rest of the output is weak evidence.
- If the prompt does not appear, do not simply increase timeout once and pass it. Capture the hitch screenshot, player position setup, console output, and whether the world finished loading.
- Keep `$env:UVA_BASE_URL` scoped to the PowerShell command/session used for the proof; unset or restart the shell when switching between local and production evidence.
