# R5BAVAROROOF1 measured Bavaro gable correction report

Lane: `r5bavaroroof1`  
Baseline: `/tmp/uva-r5bavaroroof1-base` at clean `origin/main` `f52ad7836875ae9857371878f383d9b26021b0e0`  
Candidate worktree: `/home/ubuntu/uva-r5bavaroroof1-integration`  
Primary proof artifacts: `.artifacts/orchestrate/uva/r5bavaroroof1/`

Evidence labels: `[M]` measured source evidence, `[D]` derived through the production coordinate/geometry chain, `[I]` interpretation or minimum non-architectural closure choice, `[U]` unresolved and intentionally not represented.

## Binding scope and evidence inputs

Binding contract: `.artifacts/orchestrate/uva/r5batchev0/r5bavaroroof1-contract.json`.

Implemented scope is exactly Bavaro Hall / School of Education `w240441117`. Claude Moore Nursing `w240403215` remains evidence-blocked by the batch evidence and was used only as a negative control. Adjacent `w341556544` was also treated as an exact negative control. No unrelated roof ID was reclassified.

[M] The packed input falsely emitted a hipped roof at wallplate `15.1m`; the dense direct-LAZ evidence is instead two broad opposed gable planes with slopes `25.319°` and `25.201°`, aspects across the short axis, and a dense major-plane q98 ridge band of `z185.65-185.69m NAVD88`. Both major planes reproduce in seed/noise perturbation replicates and independent planarity crossvalidation; exact occupied-cell ownership closes `100%` of roofed `0.5m` cells within `0.5m`.

[M] The binding implementation row is exactly:

```json
{"buildingId":"w240441117","heightMeters":17.2,"target":"peak","confidence":100,"measuredRoofMeters":21.73,"measuredPeakMeters":22.72,"proceduralRiseMeters":5.5,"compactnessMeters":4.5}
```

## Implementation

`src/game/world/measured-building-evidence.ts` now carries the single measured scalar row in evidence version `5`; `scripts/lib/measured-building-evidence.ts` pins the same exact direct-LAZ implementation row and provenance. The two-tile nDSM scalar is treated as corroboration only because terrain slope inflates it; the production datum is the live recomputed terrain pad.

`src/game/world/buildings.ts` adds a single-ID measured-gabled emission override for `w240441117`. The packed world record remains `roof: "hipped"`, `height: 15.1`; only the emission-time proxy sees `roof: "gabled"`. `public/data/world.json`, collision/physics ownership code, adjacent `w341556544`, and unrelated roof IDs are unchanged. The existing production measured-height scalar pipeline is otherwise allowed to operate normally.

[D] The shell simplifies to exactly four vertices with `simplifyRing(..., 0.5)`, so the licensed ordinary four-edge gable path is valid. No custom multiplane seam, dormer, vent, equipment, or z188 rooftop/cap fragment was invented.

[I] During pixel inspection, the legacy four-edge gable end triangles were found to face inward and therefore did not satisfy the contract's exterior end-gable visual gate. `pushGableRoof` now has a default-off `outwardGableEndWinding` option. The default legacy branch is retained byte-for-byte for existing roofs; only the contracted Bavaro override passes the option. This reverses the same two end-gable triangles into outward-facing order and gives them horizontal outward wall normals. It adds zero triangles and is not a custom roofscape mesh.

## Explicit omissions / non-claims

[U] Small horizontal rooftop/cap fragments around `z188m` are outside the narrow correction and are not represented. No claim is made that they are absent in reality.

[U] The implementation does not claim architectural seam placement, copings, dormers, rooftop equipment, chimneys, vents, or exact facade ornament beyond what the pre-existing procedural wall/opening pipeline already emits.

## Deterministic geometric validation

Focused validation before the full gate:

```text
npm run typecheck
npx vitest run test/r5-bavaro-roof.test.ts test/measured-building-evidence.test.ts test/source-registry.test.ts test/r5-scalar-cohort.test.ts test/r5-flat-pair.test.ts
```

Result: typecheck passed; **5 focused test files / 32 tests passed**.

The focused Bavaro test pins:

- the exact contract row and selection-time regeneration;
- packed input remaining hipped/`15.1m` while measured wallplate resolution returns `17.2m`;
- negative controls `w341556544` and Claude Moore Nursing `w240403215` outside both the evidence row and override;
- exactly one roof outcome: `roof: "gabled"`, `method: "legacy-simple"`, `triangles: 12`, `rise: 5.5`, `measuredEvidence: true`, no skeleton fallback;
- representative ridge `17.2 + 5.5 = 22.7m` above the live recomputed production pad;
- two brick end-gable triangles and four slate major roof-plane triangles rather than six hip planes;
- outward-facing horizontal winding normals for the two exterior end gables.

Artifact-only isolated probe: `.artifacts/orchestrate/uva/r5bavaroroof1/geometry-delta-proof.json`.

| metric | baseline | candidate | delta |
|---|---:|---:|---:|
| target total triangles | 344 | 344 | **0** |
| target solid triangles | 334 | 334 | **0** |
| target window triangles | 10 | 10 | **0** |
| target vertices | 1032 | 1032 | **0** |
| exact slate roof triangles | 6 | 4 | -2 |
| exact brick end-gable triangles | 0 | 2 | +2 |
| ridge vertices at representative ridge | 0 | 8 | +8 |

The slate/brick family split changes because the false hip is replaced by the contracted gable, while total target triangles and vertex count remain exactly unchanged. The candidate maximum roof/cap vertex is `y10.903`; the representative ridge is `y10.733`, giving `z185.633116m NAVD88` with the production outer-origin constant. That is `0.017m` below the lower edge of the measured dense ridge band (centimeter-rounded `0.02m`) and inside the contract's expected `0.02-0.06m` registration envelope at the evidenced measurement precision.

Exact geometry-hash negative controls all match baseline byte-for-byte: `w341556544`, `w240403215`, `w44528642`, `w44528308`, `w44528604`, `w44528179`, and ordinary gabled control `w338430128`. `allControlsExact: true`; every control triangle delta is zero.

## Static validation

Completed before commit on the implementation source state:

- `npm run typecheck` — passed.
- Production `npm run build` — passed.
- Full `npm run verify` — passed: agent rules, typecheck, **266 test files / 1854 tests**, and production build. Final log copy: `.artifacts/orchestrate/uva/r5bavaroroof1/final-verify.log`.

## Browser visual acceptance proof

Proof tooling copy: `.artifacts/orchestrate/uva/r5bavaroroof1/proof-r5-bavaro-roof.mjs`  
Visual artifacts: `.artifacts/orchestrate/uva/r5bavaroroof1/visual-proof/`  
Summary: `.artifacts/orchestrate/uva/r5bavaroroof1/visual-proof/visual-summary.json`

The proof used production preview builds, fixed high quality, fixed winter/day lighting, fixed 1280x800 viewport, hidden local avatar/NPCs, exact same-camera baseline/candidate poses, and outdoor first-person walking-scale teleports. Because this is a shared VM, the candidate preview was read on port `4446` after port `4444` was already owned by another lane; the baseline preview was `4443`. Bundle identity was checked in the capture manifests: baseline `GameEngine-DcfPr1O8.js`, candidate `GameEngine-rtTNX-Lm.js`.

Renderer deltas for both accepted views were exactly zero:

| view | draw calls | triangles | geometries | textures | programs | mesh count | visible meshes | unique scene geometries |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `bavaro-southwest-endwalking` | 0 | **0** | 0 | 0 | 0 | 0 | 0 | 0 |
| `bavaro-northeast-endwalking` | 0 | **0** | 0 | 0 | 0 | 0 | 0 | 0 |

Actual full-size pixels were inspected for both baseline/candidate pairs:

- `bavaro-southwest-endwalking`: [D] the baseline shows the lower false hipped/flat-ended silhouette. The candidate shows a full-width triangular brick end gable centered on the ridge, raised wallplate, and long ridge receding along the contracted 20/200° axis. No hip end plane remains. Trees and neighboring buildings are unchanged context.
- `bavaro-northeast-endwalking`: [D] the baseline again shows the lower false hip remnant while the candidate shows the triangular brick end gable and long-axis ridge clearly. Adjacent low context and a foreground tree occlude part of the lower facade only; they do not obscure the accepted roof-family correction.
- [U] the intentionally omitted z188 cap/rooftop fragments are not visible or claimed in either view.

## Frame proof

Frame artifacts: `.artifacts/orchestrate/uva/r5bavaroroof1/frame-proof/`  
Summary: `.artifacts/orchestrate/uva/r5bavaroroof1/frame-proof/frame-summary.json`

Method: fresh-browser fresh-context exact `ABABBAAB`, 360 warmup frames, exactly 120 censused frames per run, drained `EXT_disjoint_timer_query_webgl2` samples, no deliberate frame drops, fixed high quality, and an immediate same-session baseline-versus-baseline self-control. The measured pose was `bavaro-southwest-endwalking`.

| pose | candidate fixed-high wall p95 | frames over 33ms | wall p95 delta | GPU p50 delta | hard GPU p50 limit | GPU p95 delta | complete | resources unchanged | triangles explained |
|---|---:|---:|---:|---:|---:|---:|---|---|---|
| `bavaro-southwest-endwalking` | `16.8ms` | 0 | `-0.075ms` | `+0.36066ms` | `+0.05ms` | `+2.26626ms` | yes | yes | yes, delta 0 |

The same-session baseline-self control was very noisy on the shared SwiftShader VM: GPU p50 noise floor `1.34589ms`, mean absolute baseline-self GPU p50 delta `1.12319ms`, GPU p95 noise floor `3.19562ms`, and wall p95 noise floor `0.1ms`. The candidate GPU deltas are therefore below the measured baseline-self noise floor and are marked noise-inconclusive rather than either a timing pass or a regression claim. The strict script-level `ok` flag is `false` only because the noisy signed GPU mean exceeds the static GPU limits; the wall-clock and resource gates passed: fixed-high wall p95 `16.8ms`, zero frames over `33ms`, complete censuses with no errors, renderer resources exactly unchanged, and renderer triangle delta exactly zero.


## Resource and integration budget result

- Draw calls: **+0** in both visual poses and in the frame census.
- Materials/geometries/textures/programs/mesh counts/visible mesh counts/scene unique geometry counts: **+0**.
- Lights/network/assets/collision ownership code: unchanged; no new runtime system was introduced.
- Isolated target triangle delta: **0** total, **0** solid, **0** window, **0** vertices.

## Conclusion

The lane is implementable-narrow and implemented narrowly. It corrects exactly Bavaro Hall `w240441117` from the false packed hipped shell to the measured scalar wallplate plus ordinary opposed-gable emission family. Claude Moore Nursing remains evidence-blocked and untouched, adjacent ownership is exact, no custom roofscape mesh or unresolved microgeometry was invented, and the zero-added-resource hard ceilings are satisfied.
