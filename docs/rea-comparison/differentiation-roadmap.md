# Differentiation roadmap

Date: 2026-12-05
Scope: prioritized recommendations synthesized from the comparison artifacts. This roadmap is directional; implementation lanes still need their own ownership, acceptance views, validation commands, and evidence requirements.

## 1. Differentiation thesis

UVA should win as a **believable evening pedestrian simulation of the Grounds**, not as a campus-feature checklist.

The durable differentiators are:

1. the Academical Village and the Lawn as a coherent spatial system;
2. measured OSM/USGS/facade evidence and close-to-1:1 pedestrian circulation;
3. Jeffersonian red brick, white trim, slate, colonnades, gardens, serpentine walls, and proportion;
4. Lighting of the Lawn as an emotional default and signature installation;
5. Beta Bridge repainting as a living shared ritual;
6. real traditions, events, ambient student life, and place-aware progression;
7. a quiet field-guide interface that keeps the world primary.

The external reference proves the value of coherent finish. It does not invalidate UVA's distinct thesis. The design-system research proves the value of enforceable acceptance. It does not replace [DESIGN.md](../../DESIGN.md).

## 2. Explicit adopt / adapt / avoid split

### Adopt

These are operational or technical disciplines UVA can use nearly directly, with implementation details rewritten for this codebase.

| Adopt | Why | First use |
|---|---|---|
| Strict written frame budgets | Prevents sensory improvements from silently consuming the frame. | Define spawn-view, per-feature, draw-call/triangle, wire-size, and shadow budgets in verification docs/scripts. |
| Rendered acceptance views before implementation | Quantitative tests alone cannot judge visual quality. | Name evening Lawn, corridor close-range, canopy, minimap, boot/menu/HUD acceptance captures before coding. |
| First-frame loading completion and explicit slow/error states | Makes boot honest and prevents hollow first impressions. | Boot proof lane or focused validation patch. |
| Validated teleport fallback | Aligns directly with existing teleport gates. | Compare current planner behavior with invalid/blocked/out-of-bounds cases; fill missing semantics. |
| Photo-comparison landmark iteration | Concentrates craft where recognition matters. | Rotunda/Lawn/pavilions/colonnades as one hero system. |
| Noise/cost-conscious shader practice | Hot procedural detail must not destabilize frame time. | Measure current shader cost before optimizing; prefer texture/precomputed noise only if evidence justifies it. |
| Design-system validation gates | Makes UI taste enforceable and repeatable. | UI evidence matrix, strict motion review, hostile fixtures, mobile/native pass, layout-shift proof, UI-over-3D performance. |
| Learn/ratchet loop | Prevents repeated redesign drift. | Encode accepted corrections in [DESIGN.md](../../DESIGN.md), checks, or visual gates. |

### Adapt

These ideas are valuable only after translation into UVA's identity, architecture, and product truth.

| Adapt | UVA translation |
|---|---|
| Cohesive evening ambience | Lighting-of-the-Lawn on the Lawn: warm windows, lamp pools, string-light installation rhythm, Blue Ridge dusk, hue-preserving brick/grass shade. |
| Keyframed lighting day | Extend semantic solar time into a coherent palette system for sky/fog/lamps/windows/stars/clouds/grade/shadows while preserving season/time settings. |
| Textured grass | Procedural multi-scale lawn detail, mowing bands, desire lines, clumps, ground/blade color agreement, and edge wear; no dependency on photographic grass textures. |
| Tree LOD/crown coherence | UVA species/seasons and measured scale first; canopy volume and transition stability second. |
| Live weather modulation | Optional later layer that gently modulates haze/cloud/rain/wetness/lamp strength/audio. Never let it defeat the signature evening default. |
| Cartographic minimap abstraction | Keep UVA parchment-and-ink instrument; improve building/path/road hierarchy, cost discipline, and teleport feedback. |
| Landmark orientation before play | Use restrained UVA composition/captions or a better live Lawn reveal. Do not copy the external cinematic structure. |
| Social trust design | If multiplayer grows, first make online/offline behavior honest. Accounts/moderation/notes are separate product decisions, not parity requirements. |
| Design-system primitive contracts | Document the small existing primitive set (`Button`, `PanelChrome`, controls, palette, toast, map/chat chrome) rather than building a greenfield system. |
| Reduced-motion design | Replace or supplement global compression with explicit per-primitive state-preserving alternatives where motion communicates meaning. |

### Avoid

These would either violate boundaries or weaken differentiation.

| Avoid | Reason |
|---|---|
| Stanford/external code, shaders, assets, geometry, data, product name, logo, or UI layout | Explicitly prohibited; conceptual techniques only. |
| Feature-for-feature copying of bikes, gliders, web swinging, wall running, tag, fountain-hop, notes, accounts, or leaderboards | Most conflict with UVA's grounded contract or are another campus's identity. |
| A campus-directory/submission ecosystem | Distribution scope does not address the current quality bar. |
| Vercel/Apple/Emil visual identity | The design-system research supplies process discipline, not UVA art direction. |
| Greenfield design-system rebuild | UVA already has a contract, tokens, primitives, and verification infrastructure. |
| Dashboard/gamification tropes | Conflicts with the quiet field-guide interface and "no feature slop" product truth. |
| Texture/PBR escalation without measured need | Costly and aesthetically risky; procedural material response is more aligned with the low-poly realism style. |
| Broad UI churn before rendered validation of HEAD | Recent UI redesign commits need evidence-driven acceptance, not another speculative redesign. |

## 3. Priority roadmap

### Priority 0 — Validate the integrated baseline

**Goal:** establish what HEAD `7cabaa3` actually looks and costs before new implementation lanes.

Scope:

1. production build/preview proof;
2. evening Lawn/Rotunda, colonnade shade, close grass/path, ordinary facade, vegetation canopy, hardscape glancing-angle captures;
3. boot/menu/HUD/pause/settings/customize/map/chat/palette/toast captures at narrow and wide widths;
4. renderer counts/frame-time measurements and console/page-error counts;
5. compare results against artifact weaknesses and current contract.

Why first: several research findings are partially stale after `e92fa1e`, `9e7ed5a`, `7b4f703`, `6076a95`, and `7cabaa3`. Blind implementation could duplicate completed work.

Exit criteria: machine-readable evidence matrix; explicit list of still-valid defects, already-fixed defects, and unknowns.

### Priority 1 — Lighting-of-the-Lawn signature scene

**Goal:** close the clearest UVA-specific sensory gap.

Scope:

- authored Lawn installation geometry/light rhythm;
- warm window/lamp composition;
- event/default atmosphere relationship;
- crowd or ambient presence appropriate to the scene;
- environmental audio hook points if audio is implemented separately;
- seasonal/time behavior;
- performance budgets and quality fallbacks.

Acceptance: evening Lawn-axis and walking-scale proof views; frame stability; no decorative particle slop; no interference with circulation/collision.

### Priority 2 — Environmental audio foundation

**Goal:** make the world acoustically present without weakening performance or user control.

Scope:

- user-controlled volume/mute and reduced-sensory behavior;
- location/time/weather-aware ambience layers: wind, birds/insects, footsteps/surface movement, distant traffic/shuttle, crowd murmur, stadium roar, LOTL event bed;
- mixing that remains subtle and loop-resistant;
- offline/degraded behavior.

Acceptance: no autoplay violation, no uncancellable annoyance, no frame/input hitches, settings persistence, believable transition by place/time.

### Priority 3 — Pedestrian-corridor last-meter detail

**Goal:** make the strongest axis feel as good as it measures.

Scope:

- curbs, gutters, crossings, tactile/edge details where evidenced;
- path joints, wear, stains, drains, thresholds, steps, rails, ramps;
- grass margins, planting, tree wells, desire lines;
- lamp pools and contact shadows;
- building bases/entrance transitions.

Acceptance: walking-eye-level proof at glancing angles, terrain/hardscape stability, collision unchanged or improved, no blanket noisy detail.

### Priority 4 — Vegetation and landmark evidence escalation

**Goal:** convert structural strength into recognized place quality.

Scope:

- measured canopy expansion where evidence exists;
- canopy-volume/LOD transition improvements;
- Rotunda/Lawn/pavilions/colonnades photo-comparison iteration;
- then other signature places in [DESIGN.md](../../DESIGN.md).

Acceptance: measured scale preserved; close-range canopy coherence; hero-view photographic comparison notes; frame budgets stable.

### Priority 5 — UX acceptance and progression legibility

**Goal:** finish the recent redesign as a system rather than continue churning screens.

Scope:

- component contracts for a small primitive set;
- UI evidence matrix and hostile data fixtures;
- keyboard/focus/motion/mobile/layout-shift/UI-over-3D gates;
- honest realtime degradation;
- optional calm Grounds register for discoveries, traditions, events, and Beta Bridge history.

Acceptance: production-rendered evidence with zero unexpected console/page errors; no world-primary regression; strict motion approval.

### Priority 6 — Selective atmosphere expansion

**Goal:** add weather/live variation only after the signature evening register is stable.

Scope:

- optional live or authored weather modulation;
- rain/wet ground/cloud/fog/lamp/audio relationships;
- seasonal snowfall/foliage only if evidence and performance support it.

Acceptance: default Lighting-of-the-Lawn composition remains intentional; weather transitions are legible; frame cost bounded.

## 4. Suggested lane boundaries

These boundaries are directional and must be refined before delegation. They are designed around the repo's multi-agent ownership rules.

| Lane | Exclusive ownership examples | Out of bounds | Validation emphasis |
|---|---|---|---|
| Baseline evidence | `.artifacts` run outputs only; no product source edits | Runtime code/tests | Production preview, screenshots, metrics, machine-readable summary. |
| LOTL scene | event/installation scene module, relevant lighting/world data fixtures | Shared terrain/collision files unless explicitly owned | Evening acceptance views, frame stability, event behavior tests. |
| Environmental audio | audio modules/settings UI integration if assigned | Rendering/terrain/collision | Autoplay/settings behavior, place/time transitions, performance. |
| Corridor detail | hardscape detail generation module and focused fixtures | Collision semantics unless explicitly owned; shared world registry | Walking-scale/glancing-angle visual proof, collision regression tests. |
| Vegetation/landmarks | one vegetation module or one landmark builder per worker | Shared registry and shared terrain files | Measured scale, canopy volume, hero photo comparisons, draw-call budget. |
| UI acceptance | test/fixture/verification harness; no broad visual redesign | Product screens unless a specific defect owner is assigned | Rendered matrix, keyboard/focus, worst-case content, motion/performance. |

Lane count and ownership must follow [AGENTS.md](../../AGENTS.md): maximum active lanes, no overlapping shared-file ownership, one clean commit per worker, integration validation once per batch.

## 5. Decision gates

Before funding any lane beyond Priority 0, answer:

1. Is the defect still present in production-rendered evidence at HEAD?
2. Does the work strengthen pedestrian truth, evening atmosphere, or real UVA ritual?
3. Which acceptance views and measurements define success?
4. What is the frame-cost budget and fallback behavior?
5. Does the change require shared-file ownership? If yes, which single lane owns it?
6. What remains intentionally out of scope to prevent feature slop?

## 6. Success definition

UVA has successfully differentiated when a first-time player can:

- recognize the Rotunda/Lawn composition within seconds;
- feel that paths, edges, grass, trees, brick, trim, windows, lamps, and terrain agree at walking scale;
- understand they are in an evening/Lighting-of-the-Lawn emotional register without reading a feature list;
- navigate with a map that feels like a purposeful instrument and never dumps them into a wall or blank foreground;
- encounter Beta Bridge/traditions as real place-based rituals rather than generic quests;
- use a quiet interface that stays out of the world;
- optionally hear the Grounds without being forced into sound;
- do all of this at stable frame cost with production-rendered proof.

That outcome is more valuable than parity with any other campus simulator.
