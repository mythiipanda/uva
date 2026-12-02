# Final integrated verification

- URL: `http://127.0.0.1:4455` local production preview
- Feature file: `.devin/skills/verify-uva/features/maps.md`
- Runtime validation: `npm run verify` — passed 23 test files, 226 tests, TypeScript, and production build
- Browser baseline: `node scripts/smoke-shots.mjs http://127.0.0.1:4455 .artifacts/verify-uva/20261201-final-integrated`
- Map probe: `node .artifacts/verify-uva/20261201-final-integrated/map-probe.mjs http://127.0.0.1:4455 .artifacts/verify-uva/20261201-final-integrated`

## Result: PASS

- Menu-to-world browser smoke completed with zero console errors and zero page errors.
- Renderer after detail integration: about 175 calls, 130,717 triangles, 199 geometries, 4 textures, 20 programs.
- World payload: 446,662 bytes, 4,942 buildings, 29 landmarks; parse about 11 ms; load about 51 ms in this headless run.
- Pointer lock after entering: `null`; the minimap remains clickable.
- Minimap click opened the full Grounds map.
- Zoom in and Show whole Grounds changed the vector map `viewBox`.
- Selecting Rotunda and clicking Walk there moved the player from approximately `(-40, -60)` to `(-8.9, -19.4)`, about 51.1 m, outside the building collision footprint and facing the Rotunda.
- Map probe console errors: 0.
- Map probe page errors: 0.

## Evidence

- `shot-menu.png`, `shot-world.png`
- `smoke-shots-output.json`
- `map-hud.png`, `map-open.png`, `rotunda-arrival.png`
- `map-probe-output.json`

Headless FPS/GPU behavior is not treated as a performance verdict. This proof establishes interaction correctness, renderer health, and absence of browser errors.
