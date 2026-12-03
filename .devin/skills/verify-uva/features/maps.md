# Minimap and full Grounds map

## Sub-features

- Circular minimap in the in-game HUD with north marker, landmark dots, and player wedge.
- Minimap click target labeled `Open Grounds map`.
- Full `Grounds Map` dialog with vector areas, roads/paths, water, building footprints, landmarks, and player wedge.
- Map pan, mouse-wheel zoom, plus/minus zoom controls, and `Show whole Grounds` recentering.
- Landmark register filtering hidden landmarks until discovery, selection details, and `Walk there` teleport.
- `Ctrl+K`/`Cmd+K` command palette entries for landmarks and `Open Grounds map`.

## How to get to it (user POV)

1. Enter the Grounds.
2. Glance at the circular minimap in the upper-right HUD.
3. Click the minimap or press `M` to open the full Grounds map.
4. Drag the map, zoom with the wheel or plus/minus buttons, and use the crosshair button to show the whole Grounds.
5. Choose a landmark such as `Rotunda` from the register, read its detail card, and click `Walk there` to travel.
6. Close the dialog with its `Close` button or `Escape`.

## Driving it with the browser harness

Stable selectors:

- Minimap: `getByRole("button", { name: "Open Grounds map" })`
- Dialog: `getByRole("dialog", { name: "Grounds Map" })`
- Vector map: `getByRole("img", { name: "Map of the Grounds" })`
- Zoom controls: `getByRole("button", { name: "Zoom in" })`, `Zoom out`, `Show whole Grounds`
- Register row: inside the map dialog, `locator("ul button", { hasText: "Rotunda" })`
- Teleport action: `getByRole("button", { name: /walk there/i })`
- Close: `getByRole("button", { name: "Close" })`

Suggested probe sequence:

1. Enter through the real `Enter Grounds` button.
2. Capture the HUD with the minimap visible.
3. Open the map through the best available user path: press `M`, click the minimap, or use the command palette. Record which path succeeded.
4. Assert `Grounds Map` and `Map of the Grounds` are visible; capture the dialog.
5. Click `Zoom in`, `Zoom out`, and `Show whole Grounds`; capture or assert the SVG geography `transform` changes. The `viewBox` itself is intentionally stable viewport sizing.
6. Select `Rotunda` in the register, assert the detail card and `Walk there` button, click it, and capture the returned game view.
7. Print `consoleErrors` and `pageErrors`; both must be empty.

The landmark positions are real world data. At seed time `Rotunda` is id `rotunda` at approximately `x=-8.725`, `z=0.244`; use that only as a sanity reference if a future debug hook exposes player position.

## Gotchas

- Pointer lock is no longer entered automatically. Mouse look uses canvas drag, so HUD controls such as the minimap should remain clickable. Inspect `document.pointerLockElement` if a regression makes them unreachable.
- `M` is documented in the controls. Treat reproducible keyboard or minimap-click failure as evidence of a real input bug, not as a harness inconvenience to bypass silently.
- The command palette is a separate portal dialog named `Command palette`; it closes after selection, so assert the later `Grounds Map` dialog rather than counting dialogs blindly.
- Hidden landmarks intentionally do not appear until discovered. Use a non-hidden landmark such as `Rotunda` for deterministic proof.
- The map dialog is lazy-loaded. Wait for the dialog, but do not mistake a persistent blank absence after the chunk loads for a slow network; capture it as a failure.
