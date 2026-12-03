# Pause, settings, and overlay panels

## Sub-features

- `Escape` pause flow with `Paused` dialog.
- Resume through `Back to the Grounds` or close/Escape.
- Links from pause into customization and settings.
- Settings controls for render quality, season, time of day, sound, reduced motion, and first person.
- Customization panel `Your Cavalier` for identity and appearance.
- Shared `PanelChrome` behavior: modal dialog labeling, close button, focus trap, backdrop dismissal.
- `Ctrl+K`/`Cmd+K` command palette for interface actions, emotes, and landmark travel.

## How to get to it (user POV)

1. Enter the Grounds.
2. Press `Esc` to pause.
3. Choose `Back to the Grounds` to resume, or choose `Settings` / `Change your look` to open a panel.
4. In settings, choose segmented options such as quality `Low`/`Balanced`/`High`, season, and time of day; toggle sound, reduced motion, or first person.
5. Close the panel and return to play.
6. Alternatively use the dynamic island quick actions or `Ctrl+K`/`Cmd+K` and choose an interface command.

## Driving it with the browser harness

Stable selectors:

- Pause dialog: `getByRole("dialog", { name: "Paused" })`
- Resume: `getByRole("button", { name: /back to the grounds/i })`
- Pause-panel settings action: within `Paused`, `getByRole("button", { name: "Settings" })`
- Settings dialog: `getByRole("dialog", { name: "Settings" })`
- Quality radios: `getByRole("radio", { name: /low/i })`, `/balanced/i`, `/high/i` inside the `Render quality` radiogroup
- Sound switch: `getByRole("switch", { name: "Sound" })`
- Reduced motion switch: `getByRole("switch", { name: "Reduced motion" })`
- First person switch: `getByRole("switch", { name: "First person" })`
- Customize dialog: `getByRole("dialog", { name: "Your Cavalier" })`
- Shared close button: `getByRole("button", { name: "Close" })`
- Command palette: `getByRole("dialog", { name: "Command palette" })` and `getByRole("combobox")`

Suggested probe sequence:

1. Enter through the real `Enter Grounds` button.
2. Press `Escape`; assert `Paused` is visible and capture it.
3. Click `Settings`; assert `Settings` replaces the pause dialog and capture it.
4. Toggle `Sound` and choose another quality radio; assert `aria-checked` changes and capture the state.
5. Close the panel, then use `Escape`/pause/resume deliberately to return to play; capture the final HUD.
6. In a separate pass, open `Your Cavalier` from pause or the start menu and capture the customization controls.
7. Print `consoleErrors` and `pageErrors`; both must be empty.

## Gotchas

- The app has one overlay slot. Opening settings/customize from pause replaces the pause dialog rather than stacking above it.
- Closing a replacement settings panel only closes the overlay; it does not by itself send the engine `resume`. Use the explicit pause/resume path in the probe so the final state is unambiguous, and report it as an issue if the user is left in a hidden paused state.
- `Escape` is owned by the shell overlay stack. While an input is focused, it intentionally does not toggle pause.
- Sound and settings persist in local storage. Use a fresh browser context or clear storage when the initial setting matters.
- The mobile pause chip (`aria-label="Pause"`) appears only on small viewports; desktop verification should use `Escape`.
- Pointer lock can interfere with synthetic HUD clicks after entering. Pause first (which exits pointer lock) before clicking panel buttons.
