# R5W442ROOF1 measured circular-tower flat roofplate correction report

Lane: `r5w442roof1` (worker id `R5W442ROOF1`)
Baseline: `/tmp/uva-r5w442roof1-base` at clean integrated main tip `d551811` (`origin/main` `f52ad78` plus the already-integrated `d551811` Bavaro batch lane; the fetch showed no newer upstream commit, and the binding contract's precedent machinery is the Bavaro/scalar pipeline in that tip)
Candidate worktree: `/home/ubuntu/uva-r5w442roof1-integration`
Primary proof artifacts: `.artifacts/orchestrate/uva/r5w442roof1/`

Evidence labels: `[M]` measured source evidence, `[D]` derived through the production coordinate/geometry chain, `[I]` interpretation or minimum non-architectural closure choice, `[U]` unresolved and intentionally not represented.

## Binding scope and evidence inputs

Binding contract: `.artifacts/orchestrate/uva/r5batchev0/r5w44528642roof1-contract.json` (`implementable-narrow`).

Implemented scope is exactly the unnamed circular academic tower `w44528642`. Observatory Hill Dining `w44528179`, Brooks Hall `w44528321`, Claude Moore Nursing `w240403215`, the Leake/Astronomy scalar flat pair, and the Bavaro measured gable were used only as exact negative controls. No unrelated roof ID was reclassified.

[M] The packed input falsely emitted a hipped straight-skeleton roof at wallplate `8.7m` over production pad `z145.395116m NAVD88` (procedural hip peak only about `z158.01m`). The dense direct-LAZ evidence is instead one broad horizontal circular roofplate plane0 center `z172.437m NAVD88` (slope `0.088deg`, 5454 inliers, RMSE `0.092m`) with shell-edge walltop/eave `z172.4009-172.4313m` covering `100%` of the circular shell boundary, plus a smaller central cap plane1 `z172.707m` that the contract explicitly leaves outside this narrow scalar correction. Both major planes reproduce in seed/noise perturbation replicates and independent planarity crossvalidation; exact occupied-cell ownership closes `100%` of roofed `0.5m` cells within `0.5m`.

[M] The binding implementation row is exactly:

```json
{"buildingId":"w44528642","heightMeters":27.0,"target":"roofplate","confidence":100,"measuredRoofMeters":27.04,"measuredPeakMeters":27.31,"proceduralRiseMeters":0,"compactnessMeters":0.47}
```

## Implementation

`src/game/world/measured-building-evidence.ts` now carries the single measured scalar row in evidence version `6`; `scripts/lib/measured-building-evidence.ts` pins the same exact direct-LAZ implementation row (`R5_W44528642_MEASURED_HEIGHT_BUILDING_IDS` / `R5_W44528642_EXACT_IMPLEMENTATION_ROWS`) and cohort provenance, so the selection pipeline regenerates the exact row even when canonical tile rows are boundary-degraded. The production datum is the live recomputed terrain pad; the two-tile nDSM scalar is corroboration only.

`src/game/world/buildings.ts` adds the single-ID `MEASURED_CIRCULAR_FLAT_ROOF_EMISSION_OVERRIDE_BUILDING_IDS = ["w44528642"]` emission override — the contract-licensed identical single-target proxy of the scalar Leake/Astronomy flat-override path. The packed world record remains `roof: "hipped"`, `height: 8.7`; only the emission-time proxy sees `roof: "flat"`, so the existing ordinary polygon cap owns the full circular shell at the measured scalar wallplate. `public/data/world.json`, collision/physics ownership code, and all unrelated roof IDs are unchanged. No dome, cone, seam, dormer, vent, equipment, or rooftop fragment was invented; the measured `0.27m` central cap plane is deliberately not represented.

[D] The 19-vertex circular ring survives production `simplifyRing` intact (probe-verified 19/19 vertices at the live epsilon), so the ordinary simplified-shell path binds the evidence-bearing perimeter without a special case. The live recomputed pad is exactly the contract registration `base -29.505` (`z145.395116m NAVD88`).

## Explicit omissions / non-claims

[U] The measured central cap plane1 (`z172.707m`, about `0.27m` above the broad field, `68.5m2`) is outside the narrow correction and is not represented. No claim is made that it is absent in reality.

[I] The contracted proxy is identical to the scalar Leake/Astronomy path and therefore inherits the ordinary shared flat-roof parapet/coping course (about `0.44m`, dark brick family) that the pipeline emits for every non-measured-plane flat roof. It is not target-specific measured detail and is not claimed as measured; it is the standard pipeline behavior the contract licenses by naming the existing emission override path. No geometry rises more than `0.45m` above the measured cap.

[U] The implementation does not claim architectural copings, rooftop equipment, or exact facade ornament beyond what the pre-existing procedural wall/opening pipeline already emits.

## Deterministic geometric validation

Focused validation before the full gate:

```text
npm run typecheck
npx vitest run test/r5-w44528642-roof.test.ts test/measured-building-evidence.test.ts test/source-registry.test.ts test/r5-scalar-cohort.test.ts test/r5-flat-pair.test.ts test/r5-bavaro-roof.test.ts
```

Result: typecheck passed; **6 focused test files / 38 tests passed**.

The focused test pins:

- the exact contract row and selection-time regeneration through `selectMeasuredBuildingEvidence`;
- packed input remaining `hipped`/`8.7m` while measured wallplate resolution returns `27.0m`;
- the single-ID circular flat override leaving the prior flat/gabled override sets byte-exact;
- live recomputed pad `base -29.505` and cap `z172.395m NAVD88`, inside the measured walltop/eave band at centimetre rounding of the binding scalar `27.0m`;
- zero pitched-solver outcomes, zero sloped roof vertices, upward cap vertices at the measured wallplate, walltop rows on every shell edge, and nothing beyond the ordinary shared parapet course above the cap;
- negative controls `w44528179`, `w44528321`, `w240403215` outside both the evidence rows and override with exact packed input records.

Artifact-only isolated probe: `.artifacts/orchestrate/uva/r5w442roof1/geometry-delta-proof.json` (probe script copy `probe-r5-w44528642-geometry.mjs`).

| metric | baseline | candidate | delta |
|---|---:|---:|---:|
| target total triangles | 127 | 169 | **+42** |
| target solid triangles | 127 | 169 | **+42** |
| target window triangles | 0 | 0 | **0** |
| hipped skeleton roof triangles | 51 | 0 | -51 |
| flat circular cap triangles | 0 | 17 | +17 |
| ordinary shared flat parapet/coping course triangles | 0 | 76 | +76 |
| all other triangles (walls/foundation/detail, count-identical) | 76 | 76 | **0** |

The `+42` net delta is fully explained and minimal: the false hip is replaced by the smaller flat cap while the contracted proxy emits the same ordinary parapet course the pipeline applies to every non-measured-plane flat roof (Leake/Astronomy inclusive). No openings/glazing triangles exist on this shell in either build. The candidate maximum roof vertex is `y-2.07` (`z172.83m`, the parapet top); the cap plane itself is `y-2.505` = `z172.395116m NAVD88`, `4.2cm` below the measured broad-plane center — exactly the binding scalar `27.0m` — and inside the measured walltop band `z172.4009-172.4313m` within centimetre rounding.

Exact geometry-hash negative controls all match baseline byte-for-byte: `w240441117`, `w44528308`, `w44528604`, `w44528179`, `w44528321`, `w240403215`, and ordinary control `w338430128`. `allControlsExact: true`; every control triangle delta is zero.

## Static validation

Completed before commit on the implementation source state:

- `npm run typecheck` — passed.
- Production `npm run build` — passed.
- Full `npm run verify` — passed: agent rules, typecheck, **267 test files / 1860 tests**, and production build. Final log copy: `.artifacts/orchestrate/uva/r5w442roof1/final-verify.log`.

## Browser visual acceptance proof

Proof tooling copy: `.artifacts/orchestrate/uva/r5w442roof1/proof-r5-w44528642-roof.mjs`
Visual artifacts: `.artifacts/orchestrate/uva/r5w442roof1/visual-proof/`
Summary: `.artifacts/orchestrate/uva/r5w442roof1/visual-proof/visual-summary.json`

The proof used production preview builds, fixed high quality, fixed winter/day lighting, fixed 1280x800 viewport, hidden local avatar/NPCs, exact same-camera baseline/candidate poses, and outdoor first-person collision-free walking-scale poses. Baseline preview `4447`, candidate preview `4448` (port `4444` is owned by another lane on this shared VM). Bundle identity was checked in the capture manifests: baseline `GameEngine-rtTNX-Lm.js`, candidate `GameEngine-BAXvYuvW.js`.

Renderer deltas for both accepted views:

| view | draw calls | triangles | geometries | textures | programs | mesh count | visible meshes | unique scene geometries |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `w44528642-north-walking` | 0 | **+42** | 0 | 0 | 0 | 0 | 0 | 0 |
| `w44528642-northeast-walking` | 0 | **+42** | 0 | 0 | 0 | 0 | 0 | 0 |

The `+42` renderer triangle delta in each view is exactly the isolated, fully decomposed target delta above — the hard ceilings on draw calls/materials/textures/programs/lights/network are all exactly zero.

Actual full-size pixels were inspected for both baseline/candidate pairs:

- `w44528642-northeast-walking`: [D] the baseline shows the false low circular drum (`8.7m` wallplate) with a dark pitched hip cap sitting far below the neighboring medical-complex roofscape. The candidate shows the measured tall circular tower rising roughly `14m` above the old hip with a flat/near-flat high cap silhouette — no dome, no cone, no double-rendered hip. Trees, roads, and neighboring buildings are unchanged context.
- `w44528642-north-walking`: [D] the baseline again shows the low drum plus dark hip cap; the candidate shows the full-height brick cylinder with its flat cap edge and ordinary parapet course at walking scale, centered in a collision-free outdoor composition with reasonable foreground.
- [U] the intentionally omitted `0.27m` central cap plane is not visible or claimed in either view.

## Frame proof

Frame artifacts: `.artifacts/orchestrate/uva/r5w442roof1/frame-proof/`
Summary: `.artifacts/orchestrate/uva/r5w442roof1/frame-proof/frame-summary.json`

Method: fresh-browser fresh-context exact `ABABBAAB`, 360 warmup frames, exactly 120 censused frames per run, drained `EXT_disjoint_timer_query_webgl2` samples, no deliberate frame drops, fixed high quality, and an immediate same-session baseline-versus-baseline self-control. The measured pose was `w44528642-north-walking`.

| pose | candidate fixed-high wall p95 | frames over 33ms | wall p95 delta | GPU p50 delta | hard GPU p50 limit | GPU p95 delta | hard GPU p95 limit | complete | resources unchanged | triangles explained |
|---|---:|---:|---:|---:|---:|---:|---|---|---|---|
| `w44528642-north-walking` | `16.8ms` | 0 | `+0.025ms` | `+0.01981ms` | `+0.05ms` | `+0.02465ms` | `+0.1ms` | yes | yes | yes, delta +42 fully decomposed |

The strict frame gate passed outright: signed mean GPU p50 regression `+0.01981ms` is below the `+0.05ms` hard limit, GPU p95 regression `+0.02465ms` is below the `+0.1ms` hard limit, fixed-high wall p95 `16.8ms`, zero frames over `33ms`, complete censuses with no errors, renderer resources exactly unchanged, and the script-level `ok` flag is `true`.

The same-session baseline-self control was again noisy on the shared SwiftShader VM: GPU p50 noise floor `0.12957ms`, mean absolute baseline-self GPU p50 delta `0.06772ms`, GPU p95 noise floor `0.14909ms`, wall p95 noise floor `0.1ms`. The candidate GPU deltas are therefore additionally below the measured baseline-self noise floor and are disclosed as noise-inconclusive rather than claimed as a timing improvement; the regression ceiling gates themselves passed.

## Resource and integration budget result

- Draw calls: **+0** in both visual poses and in the frame census.
- Materials/geometries/textures/programs/mesh counts/visible mesh counts/scene unique geometry counts: **+0**.
- Lights/network/assets/collision ownership code: unchanged; no new runtime system was introduced.
- Isolated target triangle delta: **+42** total (fully decomposed: hip -51, flat cap +17, ordinary shared parapet course +76, everything else exactly 0), within the contract's minimality ceiling and disclosed rather than hidden.

## Conclusion

The lane is implementable-narrow and implemented narrowly. It corrects exactly the unnamed circular academic tower `w44528642` from the false packed hipped shell (`8.7m` wallplate, peak about `z158.01m NAVD88`) to the measured scalar flat roofplate at `27.0m` above the live recomputed production pad (`z172.395m NAVD88` cap), using the contracted identical single-target flat-emission proxy. No dome, cone, seam, or invented rooftop detail was emitted; the measured central cap plane is disclosed as omitted; negative controls are byte-exact; and the zero-added-resource hard ceilings are satisfied.
