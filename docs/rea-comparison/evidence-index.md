# Evidence index

Date: 2026-12-05
Lane: `rea-comparison-synthesis-v2-20261205a`

## 1. Purpose and boundary

This index records where the synthesis came from, how much confidence each evidence class deserves, and which limitations must travel with any implementation decision. It does **not** commit the raw artifacts. The artifact root `.artifacts/rea-comparison/` is ignored by git and may not exist in other checkouts; paths below are provenance references in inline code, not local Markdown links.

Committed documents in this set:

- [README.md](README.md)
- [feature-comparison.md](feature-comparison.md)
- [ux-flow-comparison.md](ux-flow-comparison.md)
- [rendering-lessons.md](rendering-lessons.md)
- [differentiation-roadmap.md](differentiation-roadmap.md)
- [evidence-index.md](evidence-index.md)

Primary project authorities:

- [DESIGN.md](../../DESIGN.md) — design contract and product truth.
- [AGENTS.md](../../AGENTS.md) — validation, visual-gate, and multi-agent operating rules.

## 2. Evidence strength labels

| Label | Meaning in this synthesis |
|---|---|
| High | Direct source/document/data-pack/runtime evidence or complete repository inspection. |
| Medium-high | Strong evidence with a narrow temporal, coverage, or interpretation caveat. |
| Medium | Plausible synthesis grounded in evidence but requiring fresh rendered or runtime proof before implementation. |
| Low/unknown | Not established; retained as an explicit unknown rather than silently filled. |

The Stanford artifact used `[E]` established, `[I]` inferred, and `[U]` unverified. This index preserves those distinctions in prose.

## 3. UVA current-state artifact set

Artifact root: `.artifacts/rea-comparison/uva-current/`

| File | What it contributed | Confidence | Important caveat |
|---|---|---|---|
| `evidence.md` | Source-evidence register for design contract, world data, app shell, UI, engine, terrain, materials, vegetation, sky, collision, gameplay, realtime, persistence, quality, audio search, runtime artifacts, registry. | High for static architecture | Target was a checkout rooted at `2de57d3`, not final synthesis HEAD `7cabaa3`. |
| `features.md` | Inventory of UX and simulator systems with state labels. | High/medium-high | Some UI/default findings changed in later commits. |
| `weaknesses.md` | Evidence-backed gaps: default emotional register, sensory thinness, material resolution, close corridor richness, UI contract concerns, progression visibility, audio absence, LOTL installation absence. | Medium-high | Visual severity requires fresh production-rendered proof; several specific UI findings may now be stale. |
| `ux-flow.md` | Narrative flow for boot, menu, spawn, HUD, interactions, map, pause/settings/customize, palette, chat, touch, leaving/resuming. | High for artifact checkout | Not a fresh browser run in this synthesis lane. |
| `ux-flow.mmd` | Mermaid flow graph. | High as artifact documentation | Used conceptually; target diagrams in this doc set are rewritten. |
| `simulator-systems.mmd` | Systems architecture graph. | High as artifact documentation | Same temporal caveat. |

### Key UVA established facts used

- Generated world snapshot: schema v2, 5,002 buildings, 5,698 lines, 1,158 areas, 2,769 points, 1,813 trees, 29 landmarks, outer 10 m plus inner 2 m terrain.
- Strong circulation/hardscape implementation and collision/terrain integration.
- 29 curated landmarks with uneven evidence fidelity.
- Semantic lighting/time/season rig, quality profiles, adaptive governor, NPC ambient life, Beta Bridge painting, traditions/events, realtime presence/chat/emote/paint sync, local persistence.
- Bounded negative findings in the artifact checkout: no weather system, no Lighting-of-the-Lawn installation geometry, no environmental audio system, no user-facing reset-progress control, no durable position checkpoint.

### UVA evidence boundaries

- Static analysis did not measure subjective visual quality.
- Prior matrix artifacts were useful but not fresh proof for this synthesis HEAD.
- Prior orchestration test output was not treated as current whole-repo status.
- Bounded negative evidence means "not found in the searched source scope," not mathematical proof of absence.

## 4. External-reference artifact set

Artifact root: `.artifacts/rea-comparison/stanford/`

### Core synthesis artifacts

| File | What it contributed | Confidence | Important caveat |
|---|---|---|---|
| `evidence.md` | Target inventory, methods, established/inferred/unverified split, tooling limitations, compliance notes. | High | REA MCP/CLI path failed; manual static/runtime analysis was used. |
| `features.md` | Feature inventory covering world directory, loading, title, movement, map, multiplayer, minigames, time/weather, customization, settings, sharing. | High for client-side established items | Server behavior, mobile depth, audio absence, seasonal foliage, exact production GPU numbers remain uncertain. |
| `rendering-quality.md` | Rendering techniques: unified fog, hue-preserving shade, keyframed lighting, weather modulation, turf/ground agreement, vegetation LOD, facade chunking, minimap cartography, shadows, budgets. | High for documented/client-read techniques | Exact production performance not independently profiled. |
| `ux-flow.md` | Player journey narrative and transferable UX lessons. | High/medium-high | Some flow details depend on client inference or partial module reads. |
| `ux-flow.mmd` | External user-journey Mermaid. | High as artifact documentation | Not copied verbatim into this synthesis. |
| `simulator-systems.mmd` | External systems architecture Mermaid. | High as artifact documentation | Solid/dotted evidence distinction retained conceptually. |

### Supporting artifacts inspected

| Artifact | Use in synthesis |
|---|---|
| `screens/01-play-spawn.jpg` | Visual evidence of cohesive evening ambience, warm windows, lamp readability, grass/ground treatment, atmospheric depth. |
| `screens/stanford-test.jpg` | Visual evidence of night skyline/fog/landmark readability. |
| `downloads/pack-manifest.json` | Data-pack byte/raw sizes supporting honest-loading and wire-size discussion. |
| `rea-stanford-app.stderr.txt` | Proof that the REA CLI fallback failed because the installed Node version did not satisfy the tool's engine range. |
| `extracted/campus-simulator/campus-simulator/SKILL.md` | Public workflow: real-data pipeline, landmark process, sky/light/fog, UI/loading, performance, review loop, identity boundaries. |
| `extracted/campus-simulator/campus-simulator/references/look.md` | Conceptual look recipe: real-first geometry, flat/procedural color, hue-preserving shade, unified fog, painted sky, time-of-day table, gentle post. |
| `extracted/campus-simulator/campus-simulator/references/performance.md` | Budgets, batching/instancing/LOD, shader cost, quality tiers/auto mode, loading and measurement discipline. |
| `extracted/campus-simulator/campus-simulator/references/data-pipeline.md` | Offline OSM/DEM/terrain/packing/licensing architecture. |
| `extracted/campus-simulator/campus-simulator/references/landmarks.md` | Photo-first landmark workflow, ownership, iteration, budgets, review rules. |
| `extracted/campus-simulator/campus-simulator/references/checklist.md` | Ship gates for identity, place, look, performance, loading/failure, legal/credits, deploy. |
| `extracted/campus-landmarks/campus-landmarks/SKILL.md` | Same landmark workflow packaged independently; corroborates process evidence. |
| `extracted/campus-toolkit/campus-toolkit/README.md` | Starter-kit architecture, debug handles, budgets, attribution, "make it yours" boundary. |
| `extracted/campus-toolkit/campus-toolkit/src/landmarks/README.md` | Per-landmark builder registration, modeling scale, triangle/draw-call budgets, z-fighting/photo rules. |

### Compliance boundary preserved

The artifacts state that no external code, shaders, geometry, data, or assets were copied into UVA. This synthesis likewise extracts conceptual techniques only. Small proper nouns and artifact names appear solely as provenance/analysis references, not as product identity or reusable implementation material.

### External-reference unverified/uncertain items retained

- Exact server-side behavior for multiplayer/auth/notes endpoints.
- Whether audio is truly absent; no module was identified, but absence was not proven.
- Whether seasonal foliage/snow exists; solar seasonal math exists but no foliage system was identified.
- Exact production triangle/draw-call counts and frame times.
- Mobile experience depth beyond DOM/control evidence.
- Detailed behavior of partially read area/landmark modules.
- Exact movement tuning feel.

## 5. Design-system artifact set

Artifact root: `.artifacts/rea-comparison/design-systems/`

| File | What it contributed | Confidence | Important caveat |
|---|---|---|---|
| `evidence.md` | Provenance for Emil upstream repository revision/hash, local skill drift, adjacent design-system skills, Vercel `design.md` hash, UVA host observations, explicit inferences/unknowns. | High | Public web documents and upstream repos can change; hashes apply to captured copies. |
| `features.md` | Inventory of upstream Emil skills, local drift, adjacent design-system skills, and transferable Vercel operating principles. | High | Local installed skills differ from upstream; upstream treated as canonical for Emil workflow. |
| `ux-flow.md` | Full redesign workflow from player/job framing through inventory, contract, primitives, prototypes, implementation, motion, review, production validation, and learn/ratchet. | High as process synthesis | Not a mandate to run every skill verbatim. |
| `reusable-lessons.md` | Binding rules, validation gates U1-U10, implementation techniques, adopt/do-not-copy boundaries. | High | Must be adapted to UVA rather than treated as a second design contract. |
| `design-workflow.mmd` | Mermaid workflow graph. | High | Rewritten into recommendations rather than copied. |
| `ui-audit-loop.mmd` | Mermaid audit/evidence loop. | High | Same. |

### Key design-system lessons used

- World-primary UI; composition and density depend on the canvas.
- Semantic tokens and canonical primitives beat screen-local forks.
- Keyboard/focus/mobile/reduced-motion behavior are invariants, not polish.
- Motion passes frequency/purpose/tool/property/interruption/exit/performance gates.
- Rendered acceptance beats source-only taste.
- Worst-case content should be realistic/schema-backed and enter through data boundaries.
- Mobile/native behavior requires real hardware or closest available evidence.
- Layout-shift and UI-over-3D frame cost need dedicated proof.
- Approved corrections should become contract clauses, automated checks, or ratchets.

## 6. Temporal evidence reconciliation

The UVA artifact lane analyzed a checkout rooted at `2de57d3`. This synthesis HEAD is `7cabaa3`; the following commits are ancestors after that artifact baseline:

| Commit | Relevance |
|---|---|
| `e92fa1e` | Evening material/lighting realism. Bounded source inspection shows shared default settings now use `timeOfDay: "sunset"`; material/lighting shader behavior changed. |
| `9e7ed5a` | Boot/start-menu redesign. The specific oversized-title finding in the artifact is likely stale. |
| `7b4f703` | HUD/chat/touch-control redesign plus tests. |
| `6076a95` | Panels/map/command-palette redesign. |
| `7cabaa3` | Hardened visual-proof image gates. |

Consequences:

1. Artifact facts remain valid as evidence of what the research lane observed.
2. Implementation recommendations must be revalidated at HEAD before editing.
3. The strongest surviving high-confidence gaps are the missing Lighting-of-the-Lawn installation and environmental audio system. Bounded HEAD searches found no implementation, and the `2de57d3..7cabaa3` file diff did not touch audio, event, or quest modules.
4. The most important surviving uncertainty is whether the new evening material/lighting and UI redesign actually satisfy the contract in production-rendered motion.

## 7. Negative evidence summary

| Negative finding | Scope boundary | Current interpretation |
|---|---|---|
| No LOTL installation geometry in UVA artifact | Bounded source search in artifact checkout | Still supported at HEAD by a narrow search finding Lighting of the Lawn only in event/quest/clock files. High confidence as a product gap. |
| No environmental audio in UVA artifact | Bounded source search in artifact checkout | Still supported at HEAD; only UI sound infrastructure and a textual ambience reference appeared. High confidence. |
| No UVA weather system | Bounded artifact source search | Still treat as absent unless a newer lane proves otherwise. |
| No external audio module identified | Module inventory and partial bundle inspection | Uncertain, not proof of absence. |
| No evidence of external photo textures | Public look recipe and bundle evidence | High confidence as a design choice, but not directly binding on UVA. |
| No broad raw UI color violation in UVA bounded search | UI source text search in design-system lane | Medium-high; not a compiler-enforced invariant. |

## 8. Confidence-weighted conclusions

| Conclusion | Confidence | Why |
|---|---|---|
| UVA circulation/pedestrian infrastructure is the strongest axis. | High | Direct source inventory and design-contract alignment. |
| UVA sensory completeness was the weakest axis in the artifact snapshot. | Medium-high | Strong static evidence, but subjective severity needs fresh rendered proof. |
| Lighting-of-the-Lawn installation remains absent. | High | Artifact negative search plus bounded HEAD confirmation. |
| Environmental audio remains absent. | High | Artifact negative search plus bounded HEAD confirmation. |
| Unified fog/hue-preserving shade/warm evening lighting are appropriate transferable techniques. | High | Strong external technique evidence plus explicit UVA contract alignment. |
| Strict frame budgets and rendered acceptance should gate further visual work. | High | External performance discipline plus UVA visual-gate rules. |
| External social/arcade feature parity is undesirable. | High | Direct conflict with UVA product truth and differentiation boundary. |
| Design-system gates should be adopted as process machinery. | High | Strong process evidence and alignment with existing verification culture. |
| Current HEAD already solves the sensory/UI weaknesses. | Low/unknown | Recent commits are promising, but no fresh production proof was run in this research/documentation lane. |

## 9. How future lanes should cite this evidence

Implementation lanes should not treat this document set as permission to skip fresh evidence. A correct lane handoff should say:

1. which artifact conclusion it relies on;
2. whether that conclusion is high, medium-high, medium, or uncertain;
3. what HEAD validation has been performed;
4. which acceptance views/metrics will prove the new work;
5. which evidence remains out of scope.

The shortest honest summary is: **use the artifacts for direction, use HEAD for current truth, and use production-rendered evidence for acceptance.**
