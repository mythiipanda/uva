# R5FLATPAIR1 measured simple flat-roof pair report

Lane: `r5flatpair1`  
Baseline: `/tmp/uva-r5flatpair1-base` at `origin/main` `439b6ffbd30cf000bad148a60136515613c7776e`  
Candidate worktree: `/home/ubuntu/uva-r5flatpair1-integration`  
Primary proof artifacts: `.artifacts/orchestrate/uva/r5flatpair1/`

Evidence labels: `[M]` measured source evidence, `[D]` derived from that evidence through the production coordinate/geometry chain, `[I]` interpretation or minimum non-architectural closure choice, `[U]` unresolved and intentionally not represented.

## Binding scope and evidence inputs

The orchestration directory did not contain a literal combined `r5flatpair1-contract.json`. The two per-building binding contracts actually present were used exactly:

- [M] `.artifacts/orchestrate/uva/r5nexttierev0/r5claudelibraryroof1-contract.json` for Claude Moore Health Sciences Library `w344842944`.
- [M] `.artifacts/orchestrate/uva/r5nexttierev0/r5w1290085121roof1-contract.json` for unnamed building `w1290085121`.

Implemented scope is exactly those two shells. No other building was regeometried. The scalar flat-emission override pair `w44528308`/`w44528604` remains separate and unchanged, and the Dell adjacent controls `w44528331`/`w44528219` were not added to this lane.

## Implementation

`src/game/world/measured-flat-roof-planes.ts` carries only the two measured primary planes:

- [M] `w344842944`: UTM 17N centroid `(719309.4554, 4212327.35819)`, plane zero `156.407123m NAVD88`, slopes `+0.00029325/m` easting and `+0.0000009/m` northing, measured tilt `0.0168°`, RMSE `0.06733m`, interior coverage within `0.5m` of `0.9969`.
- [M] `w1290085121`: UTM 17N centroid `(718579.46287, 4212019.67673)`, plane zero `173.618089m NAVD88`, slopes `-0.00090965/m` easting and `-0.00126393/m` northing, measured tilt `0.0892°`, RMSE `0.04919m`, interior coverage within `0.5m` of `0.9832`.

Both measured tilts and fit statistics are inside the contract tolerances (tilt below `0.25°`, RMSE below `0.09m`, coverage at or above `0.98`).

[D] Production local XZ points are transformed back through the same equirectangular world-origin plus WGS84-to-UTM 17N chain used by the existing measured-roof evidence code. Renderer height is `zNAVD88 - outerOriginElevationMeters - liveTerrainPadBase`; the terrain pad is recomputed by production rather than copied as a roof height. The packed scalar building height is not used as a roof datum for these shells.

[D] `src/game/world/buildings.ts` now detects only these two IDs and:

1. keeps the complete unchanged OSM ring instead of applying the ordinary half-metre simplification, preserving small indentations/sawteeth;
2. terminates each exterior wall edge with two exact measured-plane endpoint knots through the existing piecewise walltop system;
3. clips the measured plane to the unchanged ring with ordinary earcut triangulation and emits it into the existing merged solid sink;
4. suppresses the inherited hipped/gabled/straight-skeleton roof family and the generic coping/parapet/rooftop-detail roofline system for these two shells;
5. uses zero wall outset jitter at this wall/roof contact so horizontal shell movement remains exactly zero in the implementation path.

[I] The cap uses the existing merged roof-slate material family. This is a minimum non-architectural roof-surface closure, not a claim about membrane, seams, fascia, parapet width, or equipment.

No mesh, material, texture, shader program, light, network payload, collision surface, or draw-call owner was added. The roof cap is emitted into the already merged solid geometry sink.

## Explicit omissions / non-claims

[U] For Claude Moore Library, decimeter-scale spatially coherent striping is unvalidated as architectural seams and sparse positive rooftop/parapet residuals are unresolved. They are omitted.

[U] For `w1290085121`, the low positive perimeter band (typically `+0.15m` to `+0.31m` in the contract evidence) and sparse central positive residual clusters are unresolved parapet/equipment-like microgeometry. They are omitted.

No seam, vent, fan, skylight, railing, photovoltaic panel, equipment box, dormer, ridge, valley, hip, or exact parapet width was invented. The visual result is therefore intentionally a clean measured primary plane; it must not be read as a claim that the unresolved residual microgeometry is absent in reality.

## Deterministic geometric validation

Focused test: `npx vitest run test/r5-flat-pair.test.ts` — **5/5 passed**.

The test pins:

- exactly the two contracted IDs and all measured plane constants;
- representative absolute NAVD88 edge heights through the production coordinate chain;
- zero straight-skeleton or legacy pitched-roof outcomes for both targets;
- every original footprint vertex present in the roof-cap triangulation (`34` vertices for Claude, `19` for `w1290085121`);
- exact cap/walltop contact numerically (`<=1e-5m` test tolerance; generated values are far tighter);
- no solid vertex above the measured plane, excluding any coping/parapet/vent/equipment/pitched remnant;
- exact scalar-pair and Dell negative-control separation.

Additional isolated plane-reproduction sampling is in `.artifacts/orchestrate/uva/r5flatpair1/plane-reproduction-error.json`:

| building | cap triangle interior max abs error | walltop edge max abs error |
|---|---:|---:|
| `w344842944` | `9.943e-9m` | `3.776e-9m` |
| `w1290085121` | `7.362e-9m` | `7.362e-9m` |

These residuals are numerical coordinate-transform noise only and are far inside the contract's `0.08m` absolute-height and `0.09m` RMSE tolerances.

Negative controls were audited by exact isolated geometry hash, not merely by eyeballing a view. `.artifacts/orchestrate/uva/r5flatpair1/control-exact-proof.json` compares baseline and candidate positions/normals/colors/triangle counts for Flats `r5941063`, Shea `w44528165`, French House `w44528287`, Elson `w44528527`, Dell `w44528331`/`w44528219`, and scalar-pair controls `w44528308`/`w44528604`. Every control is an exact hash match (`allExact: true`), with zero triangle and zero vertex-byte change.

The isolated geometry audit is `.artifacts/orchestrate/uva/r5flatpair1/geometry-delta-proof.json`:

| building | baseline solid triangles | candidate solid triangles | delta | exact cap vertices | exact walltop-plane vertices | max above plane |
|---|---:|---:|---:|---:|---:|---:|
| `w344842944` | 534 | 416 | **-118** | 96 | 102 | 0 |
| `w1290085121` | 292 | 229 | **-63** | 51 | 57 | 0 |
| total | 826 | 645 | **-181** | — | — | 0 |

The negative delta is the removal of false pitched roof volume plus generic parapet/coping topology, partially offset by exact irregular cap/walltop triangulation. No positive triangle ceiling was exceeded; the net delta is negative.

## Static validation

Completed before commit on the implementation source state:

- `npm run typecheck` — passed.
- Production `npm run build` — passed.
- Full `npm run verify` — passed: agent rules, typecheck, **264 test files / 1839 tests**, and production build. Final log: `.artifacts/orchestrate/uva/r5flatpair1/final-verify.log`.

## Browser visual acceptance proof

Proof tooling copy: `.artifacts/orchestrate/uva/r5flatpair1/proof-r5-flat-pair.mjs`  
Visual artifacts: `.artifacts/orchestrate/uva/r5flatpair1/visual-proof/`  
Summary: `.artifacts/orchestrate/uva/r5flatpair1/visual-proof/visual-summary.json`

The proof used production preview builds, fixed high quality, fixed winter/sunset lighting, fixed 1280x800 viewport, hidden local avatar/NPCs, exact same-camera baseline/candidate poses, and collision-free outdoor walking-scale teleports. Bundle identity was checked: baseline used `GameEngine-CGZybhYB.js`; candidate used `GameEngine-D84WqGle.js`.

Renderer deltas for every accepted view:

| view | draw calls | triangles | geometries | textures | programs | mesh count | visible meshes | unique scene geometries |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `claude-west-southwalking` | 0 | **-124** | 0 | 0 | 0 | 0 | 0 | 0 |
| `claude-north-eastwalking` | 0 | **-201** | 0 | 0 | 0 | 0 | 0 | 0 |
| `w129-east-northeastwalking` | 0 | **-79** | 0 | 0 | 0 | 0 | 0 | 0 |
| `w129-west-southwalking` | 0 | **-201** | 0 | 0 | 0 | 0 | 0 | 0 |

Actual full-size pixels were inspected for all baseline/candidate pairs. Acceptance notes:

- `claude-west-southwalking`: [D] the baseline false pitched roof mass and upper sloping silhouette are gone in the candidate. The long irregular brick perimeter remains, including the indented/sawtooth wall plan; the wall top meets the nearly horizontal measured plane without a visible slit or floating cap at walking scale. Context, openings, terrain, and adjacent buildings remain stable.
- `claude-north-eastwalking`: [D] the same-camera candidate preserves the broad shell footprint and irregular perimeter while replacing the prior sloped roof volume with a nearly level measured termination. Some perceived small vertical steps in the silhouette are perspective across the unchanged irregular shell/end walls, not geometry above the plane; deterministic probing found `maxAbovePlane = 0`.
- `w129-east-northeastwalking`: [D] the baseline broad sloping roof/end silhouette is absent in the candidate. The target remains visible at walking scale with the neighboring unchanged building for spatial context. The initial too-close proof pose was rejected and replaced because it filled the frame with a nearly blank wall; the accepted pose is collision-free and shows the building/context rather than a blank-wall closeup.
- `w129-west-southwalking`: [D] the baseline pitched roof planes/ridges are visibly replaced by the measured nearly horizontal wallplate plane. The small western/southern footprint teeth remain present. No floating roof edge or vertical slit is visible. As above, slight apparent undulation in the walking-scale silhouette is the irregular vertical wall perimeter seen in perspective, not a measured-plane violation.
- [U] both buildings intentionally read as clean primary planes because unresolved parapet/equipment/striping residuals are omitted; this is a documented omission, not represented architecture.

## Frame proof

Frame artifacts: `.artifacts/orchestrate/uva/r5flatpair1/frame-proof/`  
Summary: `.artifacts/orchestrate/uva/r5flatpair1/frame-proof/frame-summary.json`

Method: fresh-browser fresh-context exact `ABABBAAB`, 360 warmup frames, exactly 120 censused frames per run, drained `EXT_disjoint_timer_query_webgl2` samples, no deliberate frame drops, fixed high quality, and an immediate same-session baseline-versus-baseline self-control for each pose. One pose per contracted building was measured: `claude-west-southwalking` and `w129-west-southwalking`.

| pose | candidate fixed-high wall p95 | frames over 33ms | GPU p50 delta | hard GPU p50 limit | wall p95 delta | complete | resources unchanged | result |
|---|---:|---:|---:|---:|---:|---|---|---|
| `claude-west-southwalking` | `16.8ms` | 0 | `-0.04235ms` | `+0.05ms` | `-0.025ms` | yes | yes | pass |
| `w129-west-southwalking` | `16.7ms` | 0 | `+0.04243ms` | `+0.05ms` | `-0.025ms` | yes | yes | pass |

Same-session baseline-self noise floors were substantial on the shared VM:

- Claude: GPU p50 noise floor `0.33811ms`, mean absolute baseline-self GPU p50 delta `0.14665ms`.
- `w129`: GPU p50 noise floor `0.23869ms`, mean absolute baseline-self GPU p50 delta `0.14747ms`.

Therefore both candidate GPU deltas are at or below the measured baseline-self noise floor and are honestly marked noise-inconclusive; no timing improvement or regression is claimed beyond the hard gates. The hard gates still passed: candidate fixed-high wall p95 remained below `17ms`, there were zero frames over `33ms`, frame census was complete, renderer resources were unchanged, and renderer triangle deltas were negative (`-124` Claude pose, `-201` w129 pose).

## Resource and integration budget result

- Draw calls: **+0** in every visual and frame pose.
- Materials/geometries/textures/programs/mesh counts/visible mesh counts/scene unique geometry counts: **+0** in every visual and frame pose.
- Lights/network/assets/collision ownership: unchanged; no new runtime system was introduced.
- Isolated target solid triangle delta: **-181 total** (`-118` Claude, `-63` w129).

## Conclusion

The lane is implementable-narrow and implemented narrowly. It replaces only the contracted false roof/walltop ownership for exactly `w344842944` and `w1290085121` with the measured primary nearly horizontal planes clipped to unchanged OSM shell vertices. It does not invent unresolved microgeometry, does not move footprints horizontally, does not alter negative controls, and satisfies the zero-added-resource hard ceilings with a net triangle reduction.
