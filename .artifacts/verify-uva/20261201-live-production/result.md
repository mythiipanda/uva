# Live production smoke

- URL: `https://uva-pi.vercel.app`
- Deployment: `https://uva-k9r5fq78c-tonys-projects-3bf31652.vercel.app`
- Source commit: `d1b3eca` (`Integrate detailed Grounds presentation and usable maps`)
- Command: `node scripts/smoke-shots.mjs https://uva-pi.vercel.app .artifacts/verify-uva/20261201-live-production`

## Result: PASS

- Production browser smoke completed with zero console errors and zero page errors.
- Renderer: 176 calls, 130,897 triangles, 199 geometries, 4 textures, 20 programs.
- World: 446,662 bytes, 4,942 buildings, 29 landmarks.
- Headless timing reference: parse about 19 ms, load about 283 ms.
- Evidence: `shot-menu.png`, `shot-world.png`, `smoke-shots-output.json`.
