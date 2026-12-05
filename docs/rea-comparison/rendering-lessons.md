# Rendering and sensory lessons

Date: 2026-12-05
Scope: conceptual lessons extracted from the external reference's shipped-artifact research and public technique documents, compared with UVA's current-state evidence and [DESIGN.md](../../DESIGN.md). This file does not vendor or reproduce external code, shaders, geometry, data, assets, or UI.

## 1. Core rendering thesis

The external reference does not succeed because it has "more detail" in a naive sense. It succeeds because a small set of systems agree with one another:

- real measured massing and terrain;
- one atmospheric perspective model shared by materials;
- hue-preserving shade instead of gray/purple shadow drift;
- a keyframed lighting day carried through sky, fog, lamps, stars, clouds, and grading;
- grass blades and ground color derived from one cover description;
- procedural surface breakup at scales the player actually sees;
- warm windows/lamps carrying the evening scene;
- landmark craft concentrated in the places people photograph;
- strict budgets and photo/frame comparison for every visual change.

That lesson maps directly onto UVA's contract: stylised realism, walking-scale truth, Jeffersonian materials, soft Blue Ridge atmosphere, warm evening light, and hue-preserving shade. UVA should adopt the **systems discipline**, not the external look.

## 2. Evidence-aware reading of UVA's current renderer

The UVA artifact snapshot established these structural strengths:

- procedural material breakup, facade/window encoding, palette work, and sky presets;
- terrain/land-cover meshes with inner/outer elevation data and LOD;
- hardscape/circulation terrain conformance;
- tree archetypes, seasonal color, leaf texture, ground tufts/leaves, lamps and benches;
- semantic solar time, clouds/stars/fireflies, lamp glow, lit windows;
- quality profiles and an adaptive governor;
- visual-proof matrices for teleport, lighting, hardscape, and vegetation.

The same artifact also bounded the weaknesses:

- close-range material severity was not freshly proven visually;
- terrain material response remained lower-frequency than terrain elevation data;
- measured vegetation coverage was limited and partially experimental;
- Lighting of the Lawn existed as an event condition, not an installation;
- no environmental audio system was found;
- the effective default was autumn/day in the analyzed checkout.

At this synthesis HEAD, `e92fa1e` has already changed material/lighting behavior and the shared default toward sunset. That reduces the stale parts of the artifact, but it does not close the issue: the project still needs fresh rendered proof of the evening register, and bounded search still finds no LOTL installation or environmental audio system.

## 3. Adopt / adapt / avoid rendering recommendations

### Adopt

| Lesson | UVA application | Acceptance signal |
|---|---|---|
| Unified aerial perspective | Audit every world material/sky/terrain/vegetation/facade path for one coherent fog/horizon model. UVA already has atmosphere uniforms; prove consistency rather than assuming it. | Distant Lawn, ridge, trees, roofs, and sky share believable atmospheric falloff in stills and motion; no unfogged or popping layer. |
| Hue-preserving shade audit | Evaluate brick, grass, slate, trim, concrete, asphalt, glass, and foliage at day/sunset/dusk/night. Shade should darken/cool without turning dead gray or lavender. | Side-by-side lit/shade samples preserve material identity; no purple brick or dead green lawns in acceptance captures. |
| Strict frame budgets | Treat frame cost as a design constraint. UVA should write explicit scene and per-feature budgets into its verification practice and enforce degradation order. | Before/after frame time, draw calls, triangles, memory/pixel-ratio notes, and quality-tier behavior accompany visual changes. |
| Noise/data-driven shader economy | Hot shader noise should be stable and cheap. If current procedural hash/noise costs become measurable, move toward texture-backed or precomputed noise rather than expensive per-fragment hashing. | GPU/frame-time evidence, not micro-optimization folklore; no visible shimmer or temporal instability. |
| Teleport validation/fallback discipline | Continue enforcing outdoor, collision-free, terrain-stable destinations and add/verify nearest-safe-outdoor fallback semantics where missing. | Teleport matrix includes invalid interior/out-of-bounds/steep/occluded cases and proves composed arrivals. |
| Photo-comparison iteration | Hero UVA places should be compared against real ground-level reference views. Compare massing, roofline, color, openings, trees, and ground; fix the largest differences iteratively. | Rotunda/Lawn/pavilions/colonnades proof notes name reference views, changes made, and remaining inferred areas. |
| Rendered acceptance over subjective taste | Quantitative tests alone are insufficient for visual work. | Every rendering lane names its acceptance views and records machine-readable screenshots/metrics/contact sheets. |

### Adapt

| Lesson | Required UVA adaptation |
|---|---|
| Cohesive evening ambience | UVA should make Lighting-of-the-Lawn/evening its signature register, but through UVA places: the Lawn, Rotunda, pavilions, colonnades, serpentine walls, student-life paths, and warm interior windows. Do not copy the external campus's exact sky, palette, or night composition. |
| Warm windows and lamps | Use warm emissive windows/lamp pools as composition and wayfinding cues. They should reinforce routes and occupation, not become uniform orange noise. |
| Textured grass without photographic texture | UVA's user asked for real texture/shader feel. Use multi-scale color variation, mowing bands, worn desire lines, blade/ground agreement, clumping, and edge transitions. Avoid literal photo-texture dependency and avoid noisy microdetail everywhere. |
| Shared turf/ground relationship | Near grass geometry, ground color, and distant lawn color should be derived from compatible cover semantics so close blades do not sit on mismatched flat green. |
| Tree crown coherence | Adapt branching-volume/leaf-cluster principles to UVA species and seasons. Validate measured scale and canopy volume at Lawn-axis and close-range proof views; avoid blob/card shimmer. |
| Keyframed lighting day | UVA can evolve semantic time into a richer palette table where sky, fog, lamps, windows, stars, clouds, grade, and shadow intensity are tuned together. Keep user-selectable time/season and the sunset/evening default deliberate. |
| Live weather modulation | If added, weather should modulate existing atmosphere gently: cloud cover, haze, rain/wetness, lamp strength, sound. It should not override the signature evening default or become a technical demo. |
| Cartographic minimap painting | Preserve UVA parchment-and-ink cartography. Adopt the operational idea of a precomposed cartographic layer and cheap frame compositing where beneficial, plus clear road/path/building hierarchy. |
| Shadow cadence/scaling | Evaluate shadow-map size/update cadence by quality tier. A slow sun does not always need per-frame full-map updates, but player/contact shadows must remain stable. |
| Landmark budget craft | Adapt the one-file/one-owner/photo-loop workflow to UVA's existing lane rules. Hero landmarks deserve most manual craft; ordinary buildings remain data-driven. |
| Loading perceived performance | Keep UVA boot identity while adopting a three-part truth model: data bytes, world construction, first rendered frame. Include slow-device acknowledgement and precise failure copy. |

### Avoid

| Avoid | Reason |
|---|---|
| Copying external shader code, sky/fog formulas, tree functions, minimap artwork, geometry, data, or UI | Explicitly prohibited and unnecessary; the transferable value is conceptual discipline. |
| Copying the external campus palette, tile-roof material language, or exact night look | UVA is Jeffersonian red brick/white trim/slate/Blue Ridge atmosphere, not another campus. |
| Full PBR/photo-texture escalation as a default answer | It can explode memory/cost and still look wrong at stylised low-poly scale. UVA needs deliberate material response, not texture_count as a proxy for realism. |
| Decorative post-processing heavy enough to band skies, blur the world, or cost the frame budget | The design contract prioritizes legibility and calm atmosphere. |
| Microdetail everywhere | Detail should concentrate where the player walks and looks: corridors, entrances, edges, landmarks, tree canopies, and lighting pools. |
| Arcade traversal as a way to make the world feel richer | Movement slop would undermine the grounded walking-simulator thesis. |
| Weather/live-time complexity before the signature evening scene is proven | It adds system cost and visual variance before the core emotional target is stable. |

## 4. Highest-value rendering workstreams

### A. Evening/LOTL sensory scene

**Objective:** make the first impression read as a cohesive UVA evening, not merely a darker daytime scene.

Key elements:

1. sunset/dusk sky, fog, shade, and sun/moon balance tuned as one system;
2. warm windows with varied occupancy and intensity;
3. lamp pools that clarify pedestrian corridors;
4. Lighting-of-the-Lawn installation geometry across the Lawn with real scale and rhythm;
5. crowd/ambient staging appropriate to the event or default atmosphere;
6. environmental audio bed and event accents, if audio is in scope;
7. seasonal/meteorological variations only after the base evening scene is accepted.

Acceptance views should include at minimum: Rotunda down the Lawn, Lawn axis looking back toward Rotunda, colonnade/pavilion edge, close-range grass/path/lamp pool, and a walking-motion stability capture. Measure frame time and inspect for shimmering, z-fighting, unfogged layers, and black/dead shade.

### B. Pedestrian-corridor material truth

**Objective:** close the gap between correct circulation geometry and a believable walking eye-level environment.

Invest in systematic detail around the first 5–30 meters of paths:

- curb/gutter/edge elevation and material transitions;
- path joints, wear, stains, small cracks, drains, tactile strips where appropriate;
- entrances, thresholds, steps, rails, ramps, walls, fences, signs;
- grass margins, desire lines, planting beds, tree wells;
- lamp pools, shadow contact, base-course grime/depth;
- localized transitions at plazas, crossings, stairs, covered ways, and building pads.

Acceptance must be walking-scale and glancing-angle stable. A top-down or static noon capture is not enough.

### C. Vegetation canopy and ground agreement

**Objective:** preserve measured scale while making trees and ground read as coherent living volume.

Focus on:

- branching/crown volume rather than uniform blobs;
- seasonal hue/value variation that stays plausible in shade;
- dither/transition behavior that does not screen-door;
- near-camera behavior that avoids leaf shimmer;
- ground color/blades/tufts sharing cover semantics;
- measured canopy expansion only where evidence supports it.

Use the existing vegetation proof gates before widening the pilot.

### D. Landmark craft concentration

**Objective:** make the places people recognize first carry the realism burden.

Prioritize the Rotunda/Lawn/pavilions/colonnades as one spatial system, not isolated objects. Then Shannon Library, Old Cabell, Beta Bridge/Corner edge, Memorial, Newcomb spine, and the major sports/arts landmarks according to user value and evidence availability. Use photo-informed iteration and honest confidence notes.

## 5. Measurement discipline

Every visual enhancement should answer these questions before merge:

1. **Look:** which named acceptance views changed, and what do before/after captures show?
2. **Motion:** does the effect shimmer, pop, z-fight, or detach during walking or camera rotation?
3. **Cost:** frame time, draw calls, triangles, memory/texture impact, shadow cost, and pixel-ratio behavior by quality tier.
4. **Fallback:** what happens on Low/Medium, reduced motion, mobile, or degraded GPU?
5. **Contract:** does the result strengthen pedestrian truth, Jeffersonian material character, evening atmosphere, and world-primary UI?
6. **Evidence confidence:** what is measured, what is inferred, and what remains unverified?

## 6. Immediate validation sequence at current HEAD

Because HEAD already includes evening material/lighting and UI redesign work, the next rendering task should be validation-first:

1. production build and preview;
2. capture evening Lawn/Rotunda, close grass/path, colonnade shade, ordinary facade, tree canopy, and minimap/map composition;
3. measure frame time and renderer counts at the same views;
4. compare against the contract and the artifact weakness list;
5. only then choose implementation lanes for LOTL installation, corridor detail, audio, vegetation, or landmark polish.

This avoids re-solving problems the recent commits may already have improved while preserving the artifact's core warning: engineered infrastructure is not the same as a believable sensory first impression.
