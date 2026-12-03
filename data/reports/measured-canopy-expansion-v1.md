# Measured canopy expansion evidence v1

Deterministic offline validation report for `data/evidence/tree-canopy-measurements.v1.json`. This report has no generation timestamp; input and artifact hashes are the reproducibility boundary.

## Result

- Accepted measured canopy records: **345** (126 OSM-matched + 219 unmatched insertion candidates).
- Renderer integration: **none**. No runtime module, world pack, renderer, or gameplay system consumes this artifact, so renderer cost impact is exactly zero.
- Evidence artifact size: **153,598 bytes** (budget 262,144 bytes).
- Evidence artifact SHA-256: `c71f81e700f5e0ba39e20297e8f72ad37b2bad3e5337cbf8d98d5504c6f7a1bf`.
- Validation status: `pass-with-warnings`.

## Counts

| Count | Value |
|---|---:|
| raw canopy candidates | 9,067 |
| high-confidence candidates | 1,066 |
| medium/low candidates excluded before insertion review | 8,001 |
| high-confidence one-to-one OSM matches | 126 |
| high-confidence unmatched candidates | 940 |
| accepted OSM-matched records | 126 |
| accepted unmatched insertion candidates | 219 |
| rejected unmatched high-confidence candidates | 721 |
| rejected high-confidence candidates total | 721 |
| matched high-confidence IDs missing from current world | 0 |

## Primary rejection partition

Each rejected unmatched high-confidence candidate is counted once at the first failing gate in the deterministic evaluation order. Overlapping hazards are therefore not double-counted. In this input, extraction caution flags collapse exactly onto the sub-100 confidence scores; because implausible dimensions and numeric confidence are evaluated first, `extraction-caution-flags` can be zero in the primary partition while the no-flag gate remains enforced.

| Primary rejection reason | Candidates |
|---|---:|
| `implausible-dimensions` | 3 |
| `confidence-below-100` | 402 |
| `extraction-caution-flags` | 0 |
| `osm-duplicate-risk` | 22 |
| `building-clear-zone` | 161 |
| `road-clear-zone` | 64 |
| `path-clear-zone` | 33 |
| `water-barrier-clear-zone` | 4 |
| `hardscape-area-clear-zone` | 31 |
| `lawn-clear-zone` | 0 |
| `accepted-candidate-spacing` | 1 |
| `cohort-size-cap` | 0 |

Hardscape-area primary rejections by area kind:

| Area kind | Candidates |
|---|---:|
| plaza | 2 |
| water | 0 |
| parking | 16 |
| sports | 8 |
| construction | 5 |

## Input provenance and compatibility

- Measurement artifact: `.artifacts/lidar-object-measurements.v1.json`, SHA-256 `9bf233ed6926d3d227703f2270930df9597cfe441bd2a47f94510d8e76f3b075`.
- Measurement artifact input world: schema v1, SHA-256 `2dc94b1103c9a15b7a6b4311b15109abc3a26d102de1a411aa838fa19af66a93`.
- Current mask/join world: `public/data/world.json`, schema v2, SHA-256 `fd0a40f4a31a11c07ef87ce57baaae02459e082cac5ce9fcff39b8e3b7929357`.
- Current world layers used for masks/joins: 5,002 buildings, 5,698 lines, 1,158 areas, 1,813 OSM trees.

Warnings:
- measurement artifact input world hash 2dc94b1103c9a15b7a6b4311b15109abc3a26d102de1a411aa838fa19af66a93 differs from current world hash fd0a40f4a31a11c07ef87ce57baaae02459e082cac5ce9fcff39b8e3b7929357; matched-tree joins and clear-zone masks were evaluated against the current schema-v2 world
- measurement artifact was extracted from world schema v1; current masks and joins use schema v2

## Selection contract

Unmatched insertion candidates are data-only candidates, not approved scene trees. A candidate enters the cohort only when all gates pass:

1. extractor confidence class `high`, numeric confidence at least 100, and no extraction caution flags;
2. height within 5–35 m and crown radius within 1.5–14 m;
3. at least 8 m from every current-world OSM tree and every artifact canopy position already matched to OSM at any confidence;
4. center at least 1.5 m from building massing, road-edge clearance at least 1 m, path-edge clearance at least 0.75 m, and water/wall/barrier edge clearance at least 0.75 m;
5. outside plaza, water, parking, sports, and construction areas with 0.25 m boundary clearance, and outside the upper-Lawn clear zone;
6. deterministic greedy spacing of at least 8 m or 0.8× the adjacent crown-radius sum, whichever is larger;
7. cohort cap of 240 unmatched insertion candidates.

## Recommended visual integration lane

Do **not** scatter this cohort wholesale. The safe next visual lane is a reviewed pilot of roughly 10–25 accepted unmatched candidates in one representative area, rendered behind a comparison/QA toggle and checked against imagery or LAZ before any default-on integration. Use the flagged confidence-80/90 cohort only after LAZ or higher-resolution canopy-continuity segmentation, because those flags currently collapse exactly onto the sub-100 confidence scores.
