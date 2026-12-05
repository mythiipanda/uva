# REA comparison synthesis

Date: 2026-12-05
Lane: `rea-comparison-synthesis-v2-20261205a`
Status: committed synthesis of completed research artifacts; no runtime code or tests are changed by this document set.

## Purpose

This directory converts the external/current-state research under the ignored artifact root `.artifacts/rea-comparison/` into durable project documentation. It answers three questions:

1. What does the current UVA Simulator already do well?
2. Which techniques from the external campus-simulator reference and the design-system research are worth transferring?
3. What should UVA do differently instead of becoming a feature-for-feature copy?

The binding product authority remains [DESIGN.md](../../DESIGN.md). These documents are decision support, not a second design contract.

## Reading order

| Document | Use |
|---|---|
| [feature-comparison.md](feature-comparison.md) | Side-by-side inventory of UVA, the external reference, and design-system/process capabilities. Start here for factual comparison. |
| [ux-flow-comparison.md](ux-flow-comparison.md) | Player-journey comparison with inline Mermaid diagrams and UX recommendations. |
| [rendering-lessons.md](rendering-lessons.md) | Conceptual rendering, atmosphere, terrain, vegetation, minimap, loading, and performance lessons. |
| [differentiation-roadmap.md](differentiation-roadmap.md) | Prioritized adopt/adapt/avoid roadmap that preserves UVA's identity. |
| [evidence-index.md](evidence-index.md) | Artifact provenance, evidence strength, limitations, negative searches, and temporal caveats. |

## Executive synthesis

1. **UVA's strongest axis is pedestrian and circulation truth.** The current repository has an unusually deep hardscape/circulation stack: roads, paths, sidewalks, plazas, crossings, stairs, retaining edges, layered ways, collision, terrain conformance, pedestrian routing, teleport safety, and proof harnesses. This is the axis to protect and deepen.
2. **UVA's weakest axis in the research snapshot was sensory completeness and the default emotional register.** The world was broad and engineered, but the effective default was autumn/day, Lighting of the Lawn existed only as an attendance event, there was no environmental audio, and close-range material richness was unproven. Subsequent commits at this worktree's HEAD have partially changed that picture; see the temporal caveat below.
3. **The external reference's lesson is disciplined coherence, not feature copying.** Its strongest transferable ideas are unified fog/aerial perspective, hue-preserving shade, a keyframed lighting day, ground/grass color agreement, warm evening windows, cartographic minimap painting, honest loading, validated teleport fallback, photo-comparison iteration, and strict frame budgets.
4. **The design-system research contributes process, not visual identity.** UVA should adopt rendered acceptance, canonical primitives, focus/keyboard invariants, strict motion gates, worst-case content fixtures, mobile/native checks, layout-shift proof, UI-over-3D performance measurement, and production browser proof. UVA should not import Vercel, Apple, or generic design-system surface identity.
5. **UVA differentiation should be evening pedestrian realism plus real UVA rituals.** The winning direction is a calm, believable Grounds explorer organized around the Lawn, measured circulation, Jeffersonian materials, Lighting-of-the-Lawn atmosphere, Beta Bridge repainting, real traditions, and an interface that disappears into place. It is not bikes, gliders, tag, accounts, leaderboards, or a campus-simulator distribution ecosystem.

## Temporal caveat that matters

The UVA current-state artifact analyzed a checkout rooted at commit `2de57d3` (`Add REA reverse engineering skill`). This synthesis was written at parent HEAD `7cabaa3`, which includes later integrated work:

- `e92fa1e` — evening material/lighting realism, including a sunset default in source inspection.
- `9e7ed5a` — boot/start-menu redesign.
- `7b4f703` — HUD/chat/touch-control redesign.
- `6076a95` — panels/map/command-palette redesign.
- `7cabaa3` — hardened visual-proof image gates.

Therefore some artifact findings are already partially addressed at HEAD. The recommendations are framed as **validate, finish, or extend** rather than blindly re-implement. Fresh rendered production proof is still required before declaring the sensory or UI gaps closed.

## Evidence confidence in one paragraph

UVA claims are strong for static architecture because the complete source repository was read, but visual-quality severity is only medium confidence until fresh rendered inspection. External-reference claims are strong where they come from shipped modules, public skill documents, data-pack manifests, or captured frames; server behavior, audio absence, exact production GPU cost, seasonal foliage, and mobile depth remain uncertain or unverified. Design-system claims are high-confidence process evidence because they come from complete source documents, but they do not by themselves prove any current UVA screen quality. See [evidence-index.md](evidence-index.md).

## Top five implementation implications

1. **Prove the new evening default visually before adding more atmosphere.** Run production rendered acceptance at the Lawn/Rotunda, close-range grass/path, colonnade shade, and a walking-motion sequence. Confirm warm windows, hue-preserving shade, fog cohesion, and frame-time stability at HEAD.
2. **Build the missing Lighting-of-the-Lawn installation as a scene system, not just an event condition.** The installation needs authored Lawn-scale light geometry, crowd/ambient staging, warm emissive behavior, and acceptance views; it should not be a generic particle effect.
3. **Invest in the last 5–30 meters around pedestrian corridors.** Add systematic curbs/gutters/thresholds/edge wear/lamp pools/planting/material transitions where they read at walking eye level, while preserving collision and terrain stability.
4. **Adopt strict rendering budgets and measurement discipline before visual escalation.** Every expensive enhancement should carry before/after frame time, draw-call/triangle counts, quality-tier behavior, and a glancing-angle stability check.
5. **Use the design-system gates as acceptance machinery.** Rendered UI evidence, keyboard/focus passes, strict motion review, hostile content fixtures, mobile hardware checks, layout-shift proof, and UI-over-3D frame measurement should decide whether the recent UI redesign is done.

## Boundary

No Stanford code, shaders, geometry, data, assets, product name, or UI layout are copied here. All external lessons are conceptual technique extraction. Artifact paths cited in [evidence-index.md](evidence-index.md) are provenance references only; the raw artifacts remain ignored local evidence and are not committed.
