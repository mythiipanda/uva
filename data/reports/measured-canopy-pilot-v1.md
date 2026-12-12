# Measured canopy visual integration pilot v1.1

Deterministic reviewed pilot derived from `data/evidence/tree-canopy-measurements.v1.json`. This report has no generation timestamp; input hashes and the committed runtime module are the reproducibility boundary.

## Result

- Selected unmatched insertion candidates: **24** out of **33** accepted evidence candidates inside the reviewed comparison areas.
- Default renderer behavior: **unchanged**. The pilot is off unless the bounded comparison path is explicitly enabled.
- Comparison/QA path: append `?measuredCanopyPilot=1` to the local simulator URL and compare it with the same URL without that parameter. There is one cohort-wide opt-in flag and no per-area runtime toggle.
- Runtime evidence artifact: `src/game/world/measured-canopy-pilot.ts` (generated TypeScript, no runtime JSON fetch).
- Evidence artifact SHA-256: `c71f81e700f5e0ba39e20297e8f72ad37b2bad3e5337cbf8d98d5504c6f7a1bf`.
- Current canonical mask/join world SHA-256: `a3454d3b167238d129444247cf2e20ad98626483a78a59d946c45b02e444ee43`.

## Reviewed comparison areas

| Area | Area ID | x bounds (m) | z bounds (m) | Evidence candidates | Selected | Excluded |
|---|---|---:|---:|---:|---:|---:|
| Central Grounds southeast fringe / The Corner edge | `central-grounds-southeast-fringe` | 330..420 | 220..290 | 2 | 2 | 0 |
| Northeast woodland edge | `northeast-woodland-edge` | -100..230 | -910..-740 | 10 | 7 | 3 |
| East residential green edge | `east-residential-green-edge` | 730..910 | 450..600 | 7 | 4 | 3 |
| Fifeville Park / Carter-Harrison green corridor | `fifeville-carter-harrison-corridor` | 130..370 | 675..860 | 14 | 11 | 3 |

## Why these areas

The strict Central Grounds priority envelope contains **4** accepted unmatched evidence candidates, and **0** pass the unchanged visual-insertion gates. Their OSM duplicate distances and edge clearances are reported below rather than weakening the gates to force a central insertion. The nearest defensible Central Grounds-adjacent strict-passing cohort is the southeast fringe / The Corner edge rectangle, which contributes 2 trees. The northeast woodland, east residential green edge, and Fifeville Park / Carter-Harrison corridor rectangles add independent visual comparison settings while retaining the reviewed Fifeville cohort unchanged as a subset.

Central priority-envelope diagnostics:

| Candidate ID | x (m) | z (m) | Gate failures | OSM tree dist. (m) | Building edge (m) | Path edge (m) |
|---|---:|---:|---|---:|---:|---:|
| `lidar-canopy-e7189855-n42131805` | -108.13 | 473.13 | `crown-radius-outside-pilot-range`, `osm-tree-distance-below-pilot-margin`, `path-edge-below-pilot-margin` | 88.47 | 16.02 | 3.85 |
| `lidar-canopy-e7190125-n42131885` | -80.96 | 480.43 | `osm-tree-distance-below-pilot-margin` | 84.37 | 12.95 | 10.56 |
| `lidar-canopy-e7190205-n42131845` | -73.09 | 476.20 | `osm-tree-distance-below-pilot-margin` | 75.93 | 19.84 | 11.40 |
| `lidar-canopy-e7191505-n42127245` | 44.35 | 11.62 | `osm-tree-distance-below-pilot-margin`, `path-edge-below-pilot-margin` | 10.49 | 12.16 | 4.15 |

## Quantitative selection contract

A candidate must already be an accepted unmatched insertion candidate in the evidence artifact, then pass all of these stricter pilot gates:

1. confidence exactly 100 and no extraction caution flags;
2. height 8–25 m and crown radius 2–7 m;
3. at least 100 m from every current-world OSM tree;
4. at least 7.5 m from building footprints, 5 m from road edges, 5 m from path edges, 5 m from water/wall/barrier edges, and 10 m from plaza/water/parking/sports/construction hardscape areas;
5. outside the upper-Lawn clear zone;
6. deterministic greedy spacing, ordered by ascending crown radius then candidate ID, requiring at least max(15 m, 1.5× the adjacent crown-radius sum) from every previously selected pilot tree;
7. cohort cap of 25 trees.

The selected cohort's minimum pairwise center distance is **18.16 m**, and its minimum crown-edge gap is **8.33 m**. Distances in the table are positive clearances to the named current-world masks; OSM distance is center-to-center duplicate-avoidance distance.

| Candidate ID | Area ID | x (m) | z (m) | Height (m) | Crown radius (m) | OSM tree dist. (m) | Building edge (m) | Road edge (m) | Path edge (m) | Water/wall/barrier edge (m) | Hardscape edge (m) | Weakest mask edge (m) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `lidar-canopy-e7190445-n42118535` | `northeast-woodland-edge` | -84.81 | -858.58 | 19.32 | 3.43 | 395.86 | 39.91 | 47.72 | 33.16 | 90.25 | 53.54 | 33.16 |
| `lidar-canopy-e7191925-n42118915` | `northeast-woodland-edge` | 63.93 | -824.48 | 16.86 | 4.89 | 459.43 | 15.97 | 40.20 | 36.75 | 229.83 | 140.76 | 15.97 |
| `lidar-canopy-e7192085-n42119075` | `northeast-woodland-edge` | 80.33 | -808.87 | 11.41 | 4.26 | 479.93 | 11.64 | 39.86 | 36.18 | 242.51 | 131.32 | 11.64 |
| `lidar-canopy-e7192245-n42133955` | `fifeville-carter-harrison-corridor` | 136.22 | 682.20 | 15.83 | 2.59 | 105.30 | 28.81 | 70.66 | 68.72 | 52.91 | 13.62 | 13.62 |
| `lidar-canopy-e7192355-n42119535` | `northeast-woodland-edge` | 108.51 | -763.49 | 20.78 | 3.43 | 497.36 | 14.55 | 13.09 | 37.50 | 261.73 | 107.99 | 13.09 |
| `lidar-canopy-e7192365-n42134095` | `fifeville-carter-harrison-corridor` | 148.57 | 695.91 | 13.32 | 2.19 | 119.62 | 33.75 | 59.80 | 65.33 | 51.84 | 31.24 | 31.24 |
| `lidar-canopy-e7192385-n42134275` | `fifeville-carter-harrison-corridor` | 151.05 | 713.90 | 24.15 | 6.56 | 137.77 | 17.11 | 41.81 | 47.33 | 60.79 | 48.50 | 17.11 |
| `lidar-canopy-e7192535-n42118255` | `northeast-woodland-edge` | 123.04 | -892.27 | 15.25 | 5.81 | 424.40 | 14.99 | 42.49 | 38.14 | 300.34 | 215.25 | 14.99 |
| `lidar-canopy-e7192705-n42118355` | `northeast-woodland-edge` | 140.27 | -882.71 | 13.59 | 5.56 | 441.66 | 8.42 | 39.10 | 43.25 | 316.60 | 224.35 | 8.42 |
| `lidar-canopy-e7192815-n42134035` | `fifeville-carter-harrison-corridor` | 193.33 | 688.69 | 13.87 | 6.15 | 125.41 | 25.18 | 49.06 | 41.92 | 17.81 | 47.54 | 17.81 |
| `lidar-canopy-e7193065-n42135565` | `fifeville-carter-harrison-corridor` | 222.40 | 841.37 | 21.28 | 4.82 | 266.18 | 11.58 | 10.28 | 8.14 | 172.38 | 43.67 | 8.14 |
| `lidar-canopy-e7193095-n42134965` | `fifeville-carter-harrison-corridor` | 223.78 | 781.15 | 12.85 | 4.33 | 222.12 | 17.77 | 36.57 | 27.67 | 114.17 | 18.42 | 17.77 |
| `lidar-canopy-e7193205-n42135705` | `fifeville-carter-harrison-corridor` | 236.75 | 855.03 | 10.56 | 3.66 | 255.79 | 10.50 | 27.39 | 25.23 | 182.03 | 49.53 | 10.50 |
| `lidar-canopy-e7193335-n42133965` | `fifeville-carter-harrison-corridor` | 245.06 | 680.27 | 12.45 | 5.84 | 149.90 | 18.39 | 29.75 | 31.27 | 26.48 | 24.18 | 18.39 |
| `lidar-canopy-e7193345-n42118275` | `northeast-woodland-edge` | 203.94 | -892.45 | 9.83 | 6.93 | 471.59 | 7.57 | 5.51 | 94.79 | 328.27 | 268.39 | 5.51 |
| `lidar-canopy-e7194115-n42135435` | `fifeville-carter-harrison-corridor` | 326.87 | 825.51 | 18.81 | 5.70 | 306.91 | 7.59 | 34.74 | 31.36 | 192.33 | 66.50 | 7.59 |
| `lidar-canopy-e7194335-n42135255` | `fifeville-carter-harrison-corridor` | 348.35 | 806.87 | 17.25 | 3.09 | 279.80 | 18.59 | 37.19 | 35.93 | 189.75 | 84.14 | 18.59 |
| `lidar-canopy-e7194445-n42135465` | `fifeville-carter-harrison-corridor` | 359.89 | 827.63 | 21.11 | 3.61 | 278.08 | 7.98 | 23.39 | 17.27 | 213.12 | 98.71 | 7.98 |
| `lidar-canopy-e7194635-n42129695` | `central-grounds-southeast-fringe` | 363.36 | 248.76 | 12.77 | 2.39 | 155.73 | 17.51 | 36.81 | 30.80 | 135.43 | 70.22 | 17.51 |
| `lidar-canopy-e7194955-n42129805` | `central-grounds-southeast-fringe` | 395.60 | 258.92 | 11.11 | 4.15 | 183.37 | 36.89 | 26.27 | 20.77 | 163.21 | 82.89 | 20.77 |
| `lidar-canopy-e7198465-n42132655` | `east-residential-green-edge` | 753.64 | 535.11 | 14.06 | 4.41 | 187.91 | 10.23 | 14.16 | 9.45 | 115.53 | 62.10 | 9.45 |
| `lidar-canopy-e7199145-n42132175` | `east-residential-green-edge` | 820.22 | 485.16 | 12.01 | 2.82 | 196.81 | 27.15 | 28.32 | 25.53 | 165.22 | 31.63 | 25.53 |
| `lidar-canopy-e7199195-n42133135` | `east-residential-green-edge` | 827.80 | 581.25 | 14.81 | 6.86 | 224.68 | 7.87 | 30.64 | 27.65 | 202.80 | 50.90 | 7.87 |
| `lidar-canopy-e7199775-n42132255` | `east-residential-green-edge` | 883.33 | 491.48 | 12.74 | 3.61 | 136.11 | 17.88 | 12.52 | 34.65 | 228.63 | 17.79 | 12.52 |

## Collision and crown clearance

The pilot does not add collision objects: trees remain visual-only and the collision system still consumes only the immutable shipped world. The focused vitest harness resolves a player-radius circle at every inserted trunk center and requires zero collision hits. Quantitatively, after subtracting each measured crown radius from the center-to-mask distance, the cohort minimum crown-edge gap is **0.64 m** to buildings, **11.66 m** to water/wall/barrier lines, and **11.03 m** to hardscape areas. Road and path center-to-edge distances remain at least 5 m and 5 m respectively before considering crown overhang.

## Reviewed in-area exclusions

These accepted evidence candidates are inside the reviewed rectangles but are intentionally not scene trees in this pilot:

| Candidate ID | Area ID | Exclusion reason | Building edge (m) | Crown radius (m) |
|---|---|---|---:|---:|
| `lidar-canopy-e7190865-n42118265` | `northeast-woodland-edge` | `building-edge-below-pilot-margin` | 2.78 | 2.11 |
| `lidar-canopy-e7192455-n42134115` | `fifeville-carter-harrison-corridor` | `selected-spacing-conflict:lidar-canopy-e7192365-n42134095` | 29.22 | 4.92 |
| `lidar-canopy-e7193265-n42134175` | `fifeville-carter-harrison-corridor` | `building-edge-below-pilot-margin` | 6.32 | 5.89 |
| `lidar-canopy-e7193355-n42118805` | `northeast-woodland-edge` | `building-edge-below-pilot-margin` | 2.39 | 3.95 |
| `lidar-canopy-e7193415-n42119395` | `northeast-woodland-edge` | `building-edge-below-pilot-margin` | 6.13 | 2.59 |
| `lidar-canopy-e7194225-n42135255` | `fifeville-carter-harrison-corridor` | `selected-spacing-conflict:lidar-canopy-e7194335-n42135255` | 14.83 | 3.99 |
| `lidar-canopy-e7198915-n42133155` | `east-residential-green-edge` | `building-edge-below-pilot-margin` | 1.90 | 6.38 |
| `lidar-canopy-e7199025-n42132105` | `east-residential-green-edge` | `selected-spacing-conflict:lidar-canopy-e7199145-n42132175` | 24.85 | 4.69 |
| `lidar-canopy-e7199645-n42132245` | `east-residential-green-edge` | `selected-spacing-conflict:lidar-canopy-e7199775-n42132255` | 12.24 | 5.29 |

Rejection reasons, counting each reason at most once per candidate:

| Reason | Candidates |
|---|---:|
| `building-edge-below-pilot-margin` | 5 |
| `selected-spacing-conflict` | 4 |

## Evidence warnings carried forward

- measurement artifact input world hash 2dc94b1103c9a15b7a6b4311b15109abc3a26d102de1a411aa838fa19af66a93 differs from current world hash fd0a40f4a31a11c07ef87ce57baaae02459e082cac5ce9fcff39b8e3b7929357; matched-tree joins and clear-zone masks were evaluated against the current schema-v2 world
- measurement artifact was extracted from world schema v1; current masks and joins use schema v2
- evidence artifact recorded mask/join world hash fd0a40f4a31a11c07ef87ce57baaae02459e082cac5ce9fcff39b8e3b7929357, but this pilot recomputed all masks against the canonical current worktree world hash a3454d3b167238d129444247cf2e20ad98626483a78a59d946c45b02e444ee43

## Renderer integration and cost discipline

The generated module contains only the 24 reviewed unmatched candidates. Runtime integration synthesizes temporary tree points only when the comparison parameter is enabled; it never mutates `public/data/world.json`, OSM tree positions, the existing 126 OSM-matched measured records, clear-zone masks, collision, teleport destinations, terrain, landmarks, hardscape, or broad scatter vegetation. Rendering reuses the existing trunk/canopy archetypes, per-cell instancing, color variation, quality scaling, and detailed/far LOD path.

The cohort spans 6 512 m tree cells: 4 already contain OSM trees and 2 are newly populated. Each newly populated cell allocates nine tree meshes (one trunk batch, one legacy branch-scaffold batch, three winter LOD scaffold batches, three detailed canopy archetype batches, and one far canopy batch), so the exact loaded mesh/scene-object delta is **+18**; visible object delta is viewpoint-dependent and bounded by 0..+18. At high quality in the detailed band, the exact analytical visible addition is 24 × (16 trunk + 18 branch scaffold + 120 detailed canopy) = **3,696 triangles**. The persistent loaded LOD allocation adds 24 × (16 + 18 + 120 + 12 far canopy) = **3,984 triangles**. Detailed and far canopy LODs are never visible for the same tree at the same time.

The focused vitest harness recomputes vegetation-only off/on scene graphs, asserts the same loaded triangle and object deltas analytically, and emits these deterministic visible deltas at high quality after view/quality stabilization. Visible totals are viewpoint-dependent because adding trees can change cell LOD/visibility bands for nearby pre-existing vegetation; they are exact harness outputs, not scene-wide budgets.

| Area ID | Viewpoint x, z (m) | Visible object delta | Visible mesh-object delta | Visible triangle delta |
|---|---:|---:|---:|---:|
| `central-grounds-southeast-fringe` | 380, 255 | +3 | +3 | +2,690 |
| `northeast-woodland-edge` | 80, -825 | +8 | +8 | +1,410 |
| `east-residential-green-edge` | 820, 520 | +5 | +5 | +3,612 |
| `fifeville-carter-harrison-corridor` | 245, 765 | +4 | +4 | +4,890 |

No browser, dev server, production build, or deployment is required for that harness.

## Risks and follow-up review

- Positions reuse the extractor's approximate Rotunda-local transform. They are appropriate for a gated visual comparison, not for default-on placement or legal/survey use.
- Species are unknown; the renderer reuses existing archetypes and measured dimensions only.
- The evidence artifact carries schema/hash provenance warnings listed above. The mitigation is that every insertion gate, spacing decision, clearance, and join in this pilot is recomputed against the canonical current worktree world hash.
- Central Grounds proper remains excluded because nearby mapped OSM trees and tight path/building margins fail the unchanged duplicate/clearance gates. Only the southeast fringe contributes central-adjacent comparisons.
- The cohort remains opt-in and visual-only; it does not alter collision, navigation, teleporting, world payload bytes, or default renderer cost.
