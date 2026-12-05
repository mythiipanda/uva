# UVA Simulator design contract

This is the single design authority for the simulator. It covers the walkable world and the interface around it. When this file and an older screen, component, or copied library default disagree, this file wins; change the implementation or amend this file deliberately.

## Product truth

University of Virginia, Charlottesville, Virginia. The walkable core is Central Grounds around the Lawn and Rotunda, extended to the Corner, Scott Stadium, John Paul Jones Arena, Observatory Hill, Davenport Field, the Memorial to Enslaved Laborers, Beta Bridge, Madison Bowl, Newcomb Hall, Shannon Library, the Fralin Museum, and McIntire Amphitheatre.

The player's actions are simple and believable: walk, run, jump, explore, use the map, discover real landmarks, repaint Beta Bridge, attend real recurring/environmental traditions, use chat/emotes in multiplayer when available, and experience time, season, and weather as atmosphere. Movement stays grounded. No invented grappling, gliding, secret-society progression, foam-saber combat, collectible hunts, timed medals, or branded filler mechanics belong in the player-facing experience.

The user's bar, quoted verbatim:

- "doesnt feel real"
- "no random extra feature slop like wahoo stride on stride unless its real"
- "more detail should feel real"
- "make sure github is clean like the reference ones"
- "focus on quality taste design feel"
- "think of all the sidewalk paths that people walk, everything around it and in it should feel 1:1"
- "unslop clean up the UI needs a redesign"
- "the environment (grass, buildings, sky, etc) should have real texture or shaders or whatever it should be"
- "i want lotl (lighting of the lawn on by default) maybe evening is best"
- "terrain and textures of world feel very low res/low qual"

Reading: the game should feel like a believable, place-specific, close-to-1:1 Grounds explorer rather than a feature checklist. Real geography, architecture, circulation, landscape, material light response, atmosphere, and ambient student life come first. The pedestrian network is the organizing truth: paths, sidewalks, curbs, crossings, edges, and everything visible around them must cohere at walking eye level. The interface must be cleaned of generic AI/dashboard slop and redesigned as one intentional system.

## World character

Stylised realism at walking scale: clean low-poly forms grounded in measured footprints, real paths, real sightlines, Jeffersonian red brick, white trim, slate roofs, living grass, mature trees, soft Blue Ridge atmosphere, warm evening light, and hue-preserving shade. It should feel calm, collegiate, walkable, and recognisably like UVA within the first seconds. Low-poly does not mean flat plastic: grass, brick, slate, concrete, asphalt, glass, sky, and tree canopies need deliberate procedural texture, shader breakup, edge treatment, or light response at the scale the player actually sees. Lighting of the Lawn / evening atmosphere is the desired default emotional register unless performance, legibility, or evidence requires otherwise.

World palette starting points:

- brick: `#9c4a36` with darker base courses and subtle variation
- trim/columns: warm white `#efe8dc`
- slate roofs: `#4a5058`
- lawn: `#6f9a4a` with mowing bands and worn desire lines
- paths: warm concrete `#b9b2a4`
- asphalt: muted blue-grey `#4f555c`
- glass: desaturated deep blue-grey, never black
- accent: UVA orange `#e57200`, used sparingly

Signature places requiring photo-informed landmark treatment:

1. Rotunda
2. The Lawn, pavilions, colonnades, gardens and serpentine walls
3. Old Cabell Hall
4. Shannon Library
5. Beta Bridge / the Corner edge
6. Memorial to Enslaved Laborers
7. Scott Stadium
8. John Paul Jones Arena
9. Newcomb Hall and central student-life spine
10. Fralin Museum / arts precinct

Realism priorities, in order:

1. Pedestrian corridors: sidewalks, paths, roads, plazas, curbs, gutters, crossings, ramps, stairs, rails, edges, and desire lines are visible, continuous, correctly scaled, and coherent from the player's eye height.
2. Corridor surroundings: the first 5–30 meters around each path must feel finished: terrain contact, grass margins, building bases, entrances, steps, walls, planting, trees, shadows, and sightlines.
3. Architecture: buildings need solid exteriors, correct height/massing, front entrances, base courses, floor rhythms, windows with depth, cornices/eaves, rooflines, chimneys/vents where appropriate, and courtyard interiors.
4. Material light response: grass, brick, trim, slate, concrete, asphalt, glass, sky, and vegetation must not read as single flat colors at walking distance. Use procedural texture, shader breakup, measured color variation, normals/roughness where appropriate, and LOD-aware detail within the performance budget.
5. Landscape: mature clustered trees, varied lawns, terrain/elevation where data supports it, gardens, walls, steps, and specific planting rather than evenly scattered decoration.
6. Atmosphere: one designed sun or evening Lighting-of-the-Lawn register, hue-preserving shade, horizon-matched fog, aerial perspective, seasonal foliage, warm windows at night.
7. Detail density: model what reads at walking distance; do not paste noisy microdetail everywhere.

## Interface character

The interface is a quiet game interface for walking Grounds, not an analytics dashboard and not a generic SaaS shell. It should feel like a well-made campus field guide floating over the world: compact while playing, calm in menus, warm and collegiate without costumes, and restrained enough that the 3D Grounds remain the subject.

Jeffersonian character comes from proportion, serif display type, parchment ink, brick-red restraint, diamond-shaped wayfinding marks, and precise hairlines. It does not come from parchment textures, faux wax seals, mascots, ornamental frames, bevels, or skeuomorphic clutter.

Interface principles:

1. The world is primary. HUD elements are compact, translucent, and quiet; menus may be expressive because the game is paused or not yet entered.
2. One accent. UVA orange marks action, selection, progress, and important wayfinding. Cyan is reserved for presence/player/network state. Yellow is caution. Brick red belongs to place and map materials, not ordinary buttons.
3. Floating, not dashboarded. Panels float over the scene with translucent navy material. Avoid page-like gutters, metric cards, dense data chrome, pill spam, and decorative widgets.
4. Legibility over atmosphere. Atmosphere may soften a panel, never body copy, focus state, or control affordance.
5. Real actions in real language. Controls name what they do in the voice of the Grounds.

## Typography

Executable families live in `src/styles.css`:

- Body/UI: `--font-sans` / `font-sans`, Libre Franklin Variable.
- Display: `--font-display` / `font-display`, Bodoni Moda Variable.

Rules:

- Use `font-display` only for the simulator title, boot/menu titles, and panel titles. Never use it for body copy, buttons, dense lists, or map labels.
- Use the Tailwind scale (`text-xs`, `text-sm`, `text-base`, `text-xl`, `text-2xl`) rather than arbitrary pixel font sizes. Small supporting copy starts at `text-xs`; keycaps and badges are the only exceptions and use the shared `.keycap` or existing badge primitive.
- Body copy is `text-sm` or `text-base` with relaxed line height. Panel titles are `text-xl` or `text-2xl`, semibold, in `font-display`.
- Display tracking stays within `-0.03em` to `0`. Never use the extreme negative tracking or giant editorial scale of a marketing page.
- Use tabular numerals for counts, scale readouts, timers, and coordinates.
- Place names may use title case. Ordinary UI copy uses sentence case.

## Color and material

Executable semantic tokens live in `src/styles.css` and map the beUI/shadcn token names onto the UVA palette. Use semantic utilities first:

- Text: `text-foreground` for primary copy, `text-muted-foreground` for secondary copy.
- Action: `bg-primary`, `text-primary`, `border-primary`; hover uses `primary-strong`.
- Surface: `bg-card`, `bg-popover`, `.plaque`, `.plaque-solid`, `.hud-panel`, `.chip`.
- Lines: `border-border` for ordinary hairlines, `border-border-strong` only for active or emphasized edges.
- Status: `success`, `warning`, `destructive`, and `accent` only when the meaning matches.

The dark UI palette is ink-navy and parchment, not neutral SaaS gray:

- background ink: `#090f1d`
- floating navy: `#111a2a`
- parchment foreground: `#f2ead6`
- muted parchment: `#bdb5a3`
- UVA orange: `#e57200`, hover flame `#ff8a12`
- presence cyan: `#009fdf`
- caution yellow: `#fdda24`

Rules:

- Never introduce a raw hex color in a screen component. Add or use a token in `src/styles.css`; canvas/SVG cartography may use the map-specific constants already concentrated in `src/ui/map-atlas.ts`.
- Orange is not a paint bucket. Large filled orange is for the primary action only; small orange marks may signal selection, progress, or a discovered landmark.
- Do not use pure white overlays or borders. Use parchment foreground tokens at deliberate opacity.
- Glassmorphism is a functional material for legibility over 3D, not decoration: translucent navy, restrained blur, one hairline edge, one soft shadow.
- Status color never appears without text or iconography that carries the same meaning.

## Surfaces and elevation

Four surface materials cover the shell:

1. `.hud-panel` — compact translucent material for in-play HUD modules.
2. `.plaque` — floating material for lightweight docks and small overlays.
3. `.plaque-solid` — near-solid material for modal panels that require reading and input focus.
4. `.chip` — inset material for fields, small controls, joystick/action surfaces, and compact tags.

Rules:

- Modal panels use `PanelChrome`; do not create a second dialog frame, close button, backdrop, focus trap, or panel entrance.
- One panel has one visual job. Avoid cards nested inside cards and decorative interior wells.
- Hairlines separate regions that genuinely scan separately. Do not outline every row or control.
- Elevation is restrained: HUD shadow is close and soft; modal shadow is wider but still quiet. No hard offset shadows, neon halos, or stacked shadow systems.
- The menu veil owns its gradient through `.menu-veil`; do not hand-write one-off gradient backgrounds in screens.

## Radius, size, and spacing

Executable radii live in `src/styles.css`:

- `--radius-control` / `rounded-control`: ordinary buttons, fields, segmented controls, close buttons.
- `--radius-hud` / `rounded-hud`: compact HUD modules and small floating docks.
- `--radius-panel` / `rounded-panel`: modal panels, command surfaces, toasts, chat dock, map overlay.

Rules:

- Fully circular geometry is reserved for the minimap, joystick/action buttons, status dots, swatches, and other genuinely radial controls. Ordinary rectangular controls are not pills.
- Primary touch targets are at least 40px high on desktop and 44px where touch is primary. Compact HUD controls may be 32–36px only when a full-size target would crowd play and the control remains reachable.
- Use the existing Tailwind spacing scale. Tighten related groups; separate sections generously. Do not introduce arbitrary padding values unless a spatial constraint is documented in the component.
- Icons inside buttons are `h-4 w-4` by default, `h-3.5 w-3.5` only in compact HUD rows.

## Icons and marks

- Use Lucide icons, one stroke weight, no emoji or unicode symbols as icons.
- The rotated square/diamond is the wayfinding mark: landmarks, place arrivals, selected map points. Use it sparingly and consistently.
- The N/E/S/W compass letters belong to map instruments only.
- Do not add mascot illustrations, crests, seals, columns, or other novelty ornament to controls.

## Motion

Executable easing tokens live in `src/styles.css`; shared spring constants live in `src/lib/ease.ts`.

Rules:

- Motion is functional: press feedback, panel entry/exit, state swaps, and the menu veil lifting. No decorative looping motion in ordinary UI.
- Use the existing motion primitives and constants (`SPRING_PRESS`, `SPRING_PANEL`, `SPRING_LAYOUT`, `EASE_OUT`) rather than inventing local curves.
- Panel entrances are short, slightly upward, and do not overshoot playfully. HUD feedback is faster and smaller.
- Press feedback is a modest scale through the shared `Button` or `.press`/`.touch-ctl` only for specialized controls.
- Honor reduced motion through `MotionConfig`, `useReducedMotion`, and the existing CSS reduced-motion guard. Never bypass the user's setting.

## Voice

The voice is warm, brief, and place-aware:

- Use "the Grounds", "the Lawn", "register", and real place names where accurate.
- Controls name the action: "Enter the Grounds", "Walk there", "Back to the Grounds".
- Errors name the failure and recovery plainly.
- No growth-hacking copy, feature checklist copy, gamified exclamation, or fake UVA authority. The disclaimer remains clear: unofficial, fan-made, not affiliated with or endorsed by the University of Virginia.

## Accessibility

- Keyboard access is mandatory. Modal surfaces trap focus, restore focus, and close predictably; menu and radio patterns use roving tabindex and arrow keys.
- Every control has a visible focus state using the shared ring token. Do not remove outlines without replacing them.
- Body and placeholder text target at least 4.5:1 contrast against their actual rendered surface; large display text targets at least 3:1.
- Touch targets follow the size rules above and respect safe-area insets.
- Inputs stay at least 16px on coarse pointers to prevent mobile zoom.
- Motion, sound, first-person camera, and other sensory settings remain user-controlled and persistent.
- Canvas and cartographic graphics need text equivalents at the surrounding control level; chat and place announcements use live regions without shouting over play.

## Game-surface rules

### Boot veil and start menu

- The boot veil is a brand moment and a truthful progress measure. It uses display type, one progress line, real loading states, and explicit retry/failure copy.
- The start menu floats over the live scene through `.menu-veil`. One headline, one concise invitation, one primary action, secondary customize/settings actions, controls, attribution.
- The disclaimer and OpenStreetMap attribution are always present but visually subordinate.

### HUD

- The HUD is compact and peripheral: landmark progress at one edge, minimap at the opposite edge, a small command strip or pause control, transient place banner, and active interaction prompt.
- HUD text never competes with the world. Use short labels and counts; no dense statistics or dashboard cards.
- Place banners are transient and restrained. They announce arrival and then get out of the way.
- The interaction prompt is centered low enough to remain visible without covering the avatar or destination.

### Panels: pause, settings, customize

- Pause is a small menu, not a settings dashboard. Resume is primary; related destinations are secondary; leaving is quiet.
- Settings rows are grouped by meaning with concise hints. Segmented choices and switches use the shared controls in `src/ui/controls.tsx`.
- Customize is playful through content, not chrome. Swatches use the shared beUI color selector; the figure preview may be illustrative because it represents the player avatar.
- Panels use `PanelChrome` and remain legible over the scene.

### Map and minimap

- The map is a parchment-and-ink instrument. Its cartography may be warmer and lighter than the game UI because it represents a map artifact, not a floating web page.
- Map chrome (search, zoom, landmark list, actions) still uses the semantic navy/parchment UI tokens.
- The minimap is circular because it is an instrument. It stays compact, legible, and opens the full map.
- Do not turn the landmark list into a data table; names, category, and registration state are enough.

### Chat dock

- Chat is a lightweight bottom-left dock: collapsed preview when quiet, compact log when open, no full-height messaging sidebar.
- Chat uses the shared input and button primitives. Emotes may feel playful, but the dock itself stays quiet.
- Unread count is small and orange; system messages are italic and muted.

### Command palette and toasts

- The command palette and toast system are beUI primitives. Preserve their behavior, keyboard model, and motion architecture; tune them through semantic tokens and small surface corrections rather than forked copies.
- Toasts appear briefly, stack compactly, and never cover primary touch controls.

## Agent-consumption rules

Before changing UI code, read this file and `src/styles.css`. Then follow this order:

1. Use an existing shared primitive when one fits: `Button`/`ButtonLink` from `src/components/motion/button`, `PanelChrome`, `Segmented`, `Toggle`, `TextInput`, beUI `ColorSelector`, `CommandPalette`, `BloomMenu`, and `AnimatedToastStack`.
2. Compose primitives with semantic tokens and the shared surface classes. Do not fork or locally reimplement buttons, dialogs, fields, focus trapping, command palettes, toast motion, or press/spring systems.
3. If a repeated need has no primitive, add the smallest primitive in the nearest shared UI module, document the rule here if it becomes a system rule, and migrate the existing duplicated uses that justified it.
4. Use token-backed Tailwind utilities for color, radius, shadow, type, and motion. If no token exists, add one in `src/styles.css` with a purpose-based name rather than writing a raw value in a component.
5. Keep cartographic/world-rendering constants in their existing domain modules; do not force 3D world materials or canvas map colors through UI control tokens when their meaning is different.
6. Preserve keyboard behavior, focus order, safe-area handling, mobile input behavior, reduced motion, and responsive touch controls as part of any visual migration.
7. Validate with the narrowest meaningful gates first: TypeScript, targeted ESLint on changed files, and focused UI/store tests. Browser verification is required before accepting broad visual redesigns.

Never do any of the following in UI work:

- Hand-roll a duplicate primitive instead of using or correcting the shared one.
- Introduce arbitrary one-off text sizes, colors, shadows, radii, gradients, or easing curves in screen components.
- Use emoji as icons or decoration.
- Add dashboard tropes: metric cards, dense stat strips, pill spam, border spam, or decorative charts.
- Add fake Jeffersonian skeuomorphism: parchment textures, wax seals, crests, frames, bevels, columns, or mascot ornament.
- Add looping decorative motion or motion that ignores the reduced-motion setting.
- Let visual polish weaken accessibility, mobile controls, realtime degradation behavior, rendering performance, or world-data fidelity.

## Data, attribution, and performance

OpenStreetMap data is baked offline; visible credit to OpenStreetMap contributors. Photos are reference only and never shipped. Do not copy Stanford Simulator code, shaders, assets, data, logo, name, or layout. Techniques may be adapted from the campus-simulator reference skill.

Desktop-first, playable on phones. Target roughly 60 fps on a modern laptop at high quality. Preserve chunked rendering, instancing, and bounded draw calls. Visual changes must include before/after render statistics where practical.

## Ship checklist additions

- Spawn view recognisable to a UVA student.
- Rotunda/Lawn view compared against real reference photos.
- No invisible blockers or noclippable ordinary building masses.
- Roads/sidewalks legible at player height and on the minimap.
- Boot, menu, HUD, pause/settings/customize, map, chat, command palette, and toast surfaces visibly share this contract.
- Zero console errors on production smoke.
- Repository free of tracked generated artifacts and worker scratch files.
