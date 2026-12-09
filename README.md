# UVA Simulator

An unofficial, fan-made walkable browser model of the University of Virginia Grounds.

Live build: [uva-pi.vercel.app](https://uva-pi.vercel.app)

The project uses an original Vite/React/Three.js implementation, real OpenStreetMap-derived Grounds data, measured procedural low-poly geometry, legitimate landmark/tradition progression, and a lightweight Vercel WebSocket presence layer. It is inspired by browser campus simulators but is not affiliated with the University of Virginia.

## What is implemented

- Walkable third-person UVA Grounds with 4,942 OSM-derived buildings, roads, paths, green areas, trees, and 29 curated landmarks
- Desktop keyboard/mouse controls and mobile touch controls
- Polished React interface with start menu, HUD, minimap, Grounds map, teleport palette, customization, settings, chat, toasts, and pause flow
- Landmark bucket-list progression and persistent quest state
- Landmark discovery, ambient student life, real Grounds traditions, and Beta Bridge repainting
- Best-effort multiplayer presence, remote avatars, chat, emotes, and bridge-paint synchronization over Vercel-native WebSockets
- Measured rendering optimizations: spatial chunking, LOD, static geometry merging, lower-density geometry, baked shadows, blob shadows, and compact world payloads
- Reproducible unit, integration, realtime, browser, and performance verification

## Commands

```powershell
npm install
npm run dev
npm run verify
npm run perf -- --sample-ms=4000
node scripts/verify-realtime.mjs
```

World data maintenance:

```powershell
npm run world:build
npm run world:validate
```

`world:build` can regenerate the derived data from cached or freshly fetched OpenStreetMap inputs and a cached or freshly fetched USGS 3DEP elevation raster. Normal gameplay never calls Overpass or the elevation service at runtime.

## Agent workflow

- Read `AGENTS.md` before editing. Use `docs/agent-swarm.md` for parallel lane prompts/blackboards and `docs/agent-scripts.md` to distinguish canonical proof tooling from manual diagnostics.
- For world/renderer work, start with `.devin/skills/uva-threejs-reconstruction/SKILL.md`; for browser behavior acceptance, use `.devin/skills/verify-uva/SKILL.md`.
- `npm run check:agent-rules` is the executable zero-slop gate for tracked artifacts/secrets, prohibited invented mechanics, UI design drift, canonical evidence boundaries, and swarm-contract drift.
- Generated browser, performance, and audit evidence belongs under ignored `.artifacts/` paths; never commit it as proof.

## Verification

- `npm run verify` runs the executable agent-rule gate, TypeScript, unit/integration tests, and a production build.
- `node scripts/verify-realtime.mjs` starts a local realtime server and proves two-client presence, chat, transforms, emotes, paint sync, rate limiting, and leave behavior.
- `npm run perf -- --sample-ms=4000` builds the app, launches a browser probe, and writes local comparison artifacts under `.artifacts/perf/`; generated artifacts are intentionally untracked.
- Headless performance numbers are reference-environment measurements, useful for relative comparisons rather than universal device frame rates.

## Multiplayer limitations

The realtime layer intentionally uses no paid coordination service. Vercel WebSockets are pinned to individual function instances, so players only see other players connected to the same instance. Presence and chat are therefore best-effort rather than one guaranteed global room. Function duration limits can close sockets; the client reconnects automatically.

`vite dev` and `vite preview` do not serve `/api/realtime`; plain local builds therefore stay intentionally offline instead of repeatedly failing a WebSocket handshake. Vercel builds enable the endpoint automatically through the `VERCEL` build environment, and local realtime behavior can still be proven with `node scripts/verify-realtime.mjs`.

## Attribution and disclaimer

Map data is © OpenStreetMap contributors and is available under the Open Database License. Elevation data is provided by the USGS National Geospatial Program / 3D Elevation Program (3DEP).

Design inspiration credit: [Matthew Yuart’s Stanford Simulator](https://github.com/matthewyuart/stanford-simulator), a walkable stylized Stanford in the browser. This project does not copy its code or assets; it uses the reference as inspiration for exploration feel, world polish, and verifiable build discipline.

This is an unofficial student and fan project. It is not affiliated with, endorsed by, or sponsored by the University of Virginia.
