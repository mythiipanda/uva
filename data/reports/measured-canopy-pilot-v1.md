# Measured canopy visual integration pilot v1

Deterministic reviewed pilot derived from `data/evidence/tree-canopy-measurements.v1.json`. This report has no generation timestamp; input hashes and the committed runtime module are the reproducibility boundary.

## Result

- Selected unmatched insertion candidates: **11** out of **14** accepted candidates inside the pilot rectangle.
- Default renderer behavior: **unchanged**. The pilot is off unless the bounded comparison path is explicitly enabled.
- Comparison/QA path: append `?measuredCanopyPilot=1` to the local simulator URL and compare it with the same URL without that parameter.
- Runtime evidence artifact: `src/game/world/measured-canopy-pilot.ts` (generated TypeScript, no runtime JSON fetch).
- Evidence artifact SHA-256: `c71f81e700f5e0ba39e20297e8f72ad37b2bad3e5337cbf8d98d5504c6f7a1bf`.
- Current mask/join world SHA-256: `5df0f144a4bbdde41f3e29925922cd27156afbdc50b900bde8b7a6dfcd20c59e`.

## Why this area

The preferred Central Grounds priority envelope contains only **4** accepted unmatched candidates, below the reviewed 10-candidate pilot floor before applying stricter visual-insertion margins. The selected rectangle instead uses the densest contiguous strict-clearance cohort currently available: the Fifeville Park / Carter-Harrison green corridor, bounded by x 130–370 m and z 675–860 m in Rotunda-local coordinates. It is visually important because it is a large contiguous green edge inside the playable Grounds, but it is far enough from dense OSM tree coverage to avoid duplicating mapped trees.

## Quantitative selection contract

A candidate must already be an accepted unmatched insertion candidate in the evidence artifact, then pass all of these stricter pilot gates:

1. confidence exactly 100 and no extraction caution flags;
2. height 8–25 m and crown radius 2–7 m;
3. at least 100 m from every current-world OSM tree;
4. at least 7.5 m from building footprints, 5 m from road edges, 5 m from path edges, 5 m from water/wall/barrier edges, and 10 m from plaza/water/parking/sports/construction hardscape areas;
5. outside the upper-Lawn clear zone;
6. deterministic greedy spacing, ordered by ascending crown radius then candidate ID, requiring at least max(15 m, 1.5× the adjacent crown-radius sum) from every previously selected pilot tree.

The selected cohort's minimum pairwise center distance is **18.16 m**, and its minimum crown-edge gap is **9.41 m**. Distances in the table are positive clearances to the named current-world masks; OSM distance is center-to-center duplicate-avoidance distance.

| Candidate ID | x (m) | z (m) | Height (m) | Crown radius (m) | OSM tree dist. (m) | Building edge (m) | Road edge (m) | Path edge (m) | Water/wall/barrier edge (m) | Hardscape edge (m) | Weakest mask edge (m) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `lidar-canopy-e7192245-n42133955` | 136.22 | 682.20 | 15.83 | 2.59 | 105.30 | 28.81 | 70.66 | 68.72 | 52.91 | 13.62 | 13.62 |
| `lidar-canopy-e7192365-n42134095` | 148.57 | 695.91 | 13.32 | 2.19 | 119.62 | 33.75 | 59.80 | 65.33 | 51.84 | 31.24 | 31.24 |
| `lidar-canopy-e7192385-n42134275` | 151.05 | 713.90 | 24.15 | 6.56 | 137.77 | 17.11 | 41.81 | 47.33 | 60.79 | 48.50 | 17.11 |
| `lidar-canopy-e7192815-n42134035` | 193.33 | 688.69 | 13.87 | 6.15 | 125.41 | 25.18 | 49.06 | 41.92 | 17.81 | 47.54 | 17.81 |
| `lidar-canopy-e7193065-n42135565` | 222.40 | 841.37 | 21.28 | 4.82 | 266.18 | 11.58 | 10.28 | 8.14 | 172.38 | 43.67 | 8.14 |
| `lidar-canopy-e7193095-n42134965` | 223.78 | 781.15 | 12.85 | 4.33 | 222.12 | 17.77 | 36.57 | 27.67 | 114.17 | 18.42 | 17.77 |
| `lidar-canopy-e7193205-n42135705` | 236.75 | 855.03 | 10.56 | 3.66 | 255.79 | 10.50 | 27.39 | 25.23 | 182.03 | 49.53 | 10.50 |
| `lidar-canopy-e7193335-n42133965` | 245.06 | 680.27 | 12.45 | 5.84 | 149.90 | 18.39 | 29.75 | 31.27 | 26.48 | 24.18 | 18.39 |
| `lidar-canopy-e7194115-n42135435` | 326.87 | 825.51 | 18.81 | 5.70 | 306.91 | 7.59 | 34.74 | 31.36 | 192.33 | 66.50 | 7.59 |
| `lidar-canopy-e7194335-n42135255` | 348.35 | 806.87 | 17.25 | 3.09 | 279.80 | 18.59 | 37.19 | 35.93 | 189.75 | 84.14 | 18.59 |
| `lidar-canopy-e7194445-n42135465` | 359.89 | 827.63 | 21.11 | 3.61 | 278.08 | 7.98 | 23.39 | 17.27 | 213.12 | 98.71 | 7.98 |

## Reviewed in-area exclusions

These accepted evidence candidates are inside the pilot rectangle but are intentionally not scene trees in this pilot:

| Candidate ID | Exclusion reason | Building edge (m) | Crown radius (m) |
|---|---|---:|---:|
| `lidar-canopy-e7192455-n42134115` | `selected-spacing-conflict:lidar-canopy-e7192365-n42134095` | 29.22 | 4.92 |
| `lidar-canopy-e7193265-n42134175` | `building-edge-below-pilot-margin` | 6.32 | 5.89 |
| `lidar-canopy-e7194225-n42135255` | `selected-spacing-conflict:lidar-canopy-e7194335-n42135255` | 14.83 | 3.99 |

## Evidence warnings carried forward

- measurement artifact input world hash 2dc94b1103c9a15b7a6b4311b15109abc3a26d102de1a411aa838fa19af66a93 differs from current world hash fd0a40f4a31a11c07ef87ce57baaae02459e082cac5ce9fcff39b8e3b7929357; matched-tree joins and clear-zone masks were evaluated against the current schema-v2 world
- measurement artifact was extracted from world schema v1; current masks and joins use schema v2
- evidence artifact recorded mask/join world hash fd0a40f4a31a11c07ef87ce57baaae02459e082cac5ce9fcff39b8e3b7929357, but this pilot recomputed all masks against the canonical current worktree world hash 5df0f144a4bbdde41f3e29925922cd27156afbdc50b900bde8b7a6dfcd20c59e

## Renderer integration and cost discipline

The generated module contains only the 11 reviewed unmatched candidates. Runtime integration synthesizes temporary tree points only when the comparison parameter is enabled; it never mutates `public/data/world.json`, OSM tree positions, the existing 126 OSM-matched measured records, clear-zone masks, collision, teleport destinations, terrain, landmarks, hardscape, or broad scatter vegetation. Rendering reuses the existing trunk/canopy archetypes, per-cell instancing, color variation, quality scaling, and detailed/far LOD path.

All 11 candidates fall inside an existing populated 512 m tree cell, so the pilot adds zero mesh or scene objects. At high quality in the near detailed band, the exact analytical visible addition is 11 × (34 trunk + 80 detailed canopy) = **1254 triangles**. The persistent loaded LOD allocation adds 11 × (34 + 80 + 8 far canopy) = **1342 triangles**. Detailed and far canopy LODs are never visible for the same tree at the same time.

Full-renderer measurement in this worktree at the pilot-area viewpoint x=245 m, z=765 m (high quality, summer, shadows disabled for the harness, steady-state LOD) matched those analytical deltas exactly: visible triangles **1,277,715 → 1,278,969 (+1,254)**; loaded triangles **1,465,741 → 1,467,083 (+1,342)**; visible scene objects **2,348 → 2,348 (+0)**; visible mesh objects **1,520 → 1,520 (+0)**; loaded scene objects **2,971 → 2,971 (+0)**; loaded mesh objects **2,140 → 2,140 (+0)**.
