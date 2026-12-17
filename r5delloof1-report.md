# R5DELLROOF1 measured Dell Building 1+2 roof regeometry report

Lane: `r5delloof1`  
Baseline: `/tmp/uva-r5delloof1-base` at clean `origin/main` `439b6ffbd30cf000bad148a60136515613c7776e`  
Candidate worktree: `/home/ubuntu/uva-r5delloof1-integration`  
Binding evidence: `/home/ubuntu/repos/uva/.artifacts/orchestrate/uva/r5nexttierev0/r5delloof1-contract.json` and `r5nexttierev0-report.md`

Evidence labels used below: **[M]** measured/binding evidence, **[D]** deterministic derivation or implementation audit, **[I]** interpretation limited to the contract. No visual/architectural detail is inferred from NAIP.

## Scope implemented

Implemented exactly the contracted measured roof-family regeometry for:

- Dell Building 1 `w44528331` — unchanged 5-vertex tapered shell, packed scalar 9.8 m;
- Dell Building 2 `w44528219` — unchanged 6-vertex tapered shell, packed scalar 10.2 m.

The production straight-skeleton hipped roof family is now suppressed only for these two IDs and replaced by exactly two measured planar roof surfaces per building. Wall tops terminate at the measured two-plane boundary, including triangular/gable-end vertical infill on the short end edges. Footprint XY coordinates, OSM packed data, collision ownership, opening-plan ownership, neighboring buildings, materials, and chunk structure are unchanged. No push or PR was performed.

## Evidence consumed and implementation derivation

### Measured evidence [M]

`src/game/world/dellroof-data.ts` pins the binding rows and their provenance:

- LAZ tile `USGS_LPC_VA_Central_D24_17SQC180120.laz`, SHA256 `3716a8892596000786318e64718cc520a0853f40f6f968a674fb92f0abfe4752`;
- Dell 1 ownership share `0.9989`, interior coverage within 0.5 m `0.9995`;
- Dell 2 ownership share `0.9996`, interior coverage within 0.5 m `1.0`;
- production pads: Dell 1 `168.48299` NAVD88, Dell 2 `168.15055` NAVD88;
- exact long-eave start/mid/end rows:
  - Dell 1 edge 2 plane 1 `[172.4618, 172.4439, 172.426]`; edge 4 plane 0 `[172.4758, 172.4782, 172.4807]`;
  - Dell 2 edge 1 plane 1 `[172.2126, 172.1842, 172.1558]`; edge 4 plane 0 `[172.1091, 172.1562, 172.2033]`;
- ridge endpoint heights preserving the measured end-to-end variation:
  - Dell 1 `174.5895 -> 174.6192` NAVD88;
  - Dell 2 `174.2277 -> 174.3154` NAVD88.

### Derived implementation geometry [D]

The UTM/NAVD88 plane evidence is converted once into stable production-local x/z coefficients in `dellroof-data.ts`; runtime code does not subtract million-meter UTM plane offsets. The exact production-local plane-intersection line is used as the split so the planes meet with zero vertical step. Independent inverse geodetic validation reproduces the original UTM plane equations at contracted long-eave positions within 0.00002 m; split endpoints remain within 0.0001 m horizontally and 0.00005 m vertically of inverse-registered contract ridge endpoints, far inside the binding 0.15 m/0.1 m tolerance.

`src/game/world/dellroof-massing.ts` implements the narrow geometry path:

- clips each infinite measured plane to the unchanged shell polygon;
- assigns semantic plane 0 to the exact negative side of the implemented plane-height-difference split and plane 1 to the positive side; in contract ridge-frame cross coordinates this is plane 0 on the positive-cross long eave and plane 1 on the negative-cross long eave, matching the dominant measured eave assignments;
- emits upward-wound earcut triangulation for exactly the two clipped measured roof polygons;
- constructs piecewise wall-top profiles by evaluating the owning measured plane along every shell edge and inserting the exact ridge crossing on short gable edges;
- registers absolute NAVD88 heights through live terrain provenance plus the freshly measured terrain pad, rather than treating the packed scalar as architectural truth;
- leaves the measured slight ridge slope end-to-end intact.

`src/game/world/buildings.ts` applies this ownership only when `isDellMeasuredRoofBuilding()` is true. It bypasses simplification so all 5/6 tapered shell vertices survive, suppresses the false straight skeleton/flat cap/roofline/chimney/vent/equipment family for the removed hip volume, and filters additive detail by whole-triangle ownership below the measured termination. Whole triangles are either preserved complete or omitted; no invented clipped fragments are created.

### Not claimed / not implemented [I]

- This is not a scalar height correction and no world-data packed scalar or roof tag was edited.
- No rectangle substitution, taper removal, horizontal footprint movement, generic symmetric pitch, straight-skeleton hip/end plane, overhang, gutter, fascia thickness, dormer, skylight, vent, railing, equipment, panel seam, or NAIP-inferred material/color detail was added.
- Existing facade/opening systems below the measured termination remain generic production facade behavior; the lane claims only their vertical truncation/ownership, not new measured facade architecture.

## Negative controls and exclusions

The lane owns only `w44528331` and `w44528219`. Explicit negative controls remain outside the Dell measured-roof ownership, including:

- Metcalf `w338429400`;
- Shea `w44528165`;
- French House `w44528287`;
- Leake `w44528308`;
- Astronomy `w44528604`;
- Physics `w44528404`;
- McCormick `w44528527`.

The prior scalar-cohort Dell test was updated because the Dell pair is no longer a negative control for regeometry ownership: it now asserts that the scalar flat override is not applied and that no straight-skeleton outcomes remain. The Physics measured-roof negative-control census no longer treats Dell as unchanged, by design; all neighboring/scoped negative-control censuses remain exact.

## Deterministic validation

Focused validation passed:

```text
npx vitest run test/dellroof-massing.test.ts test/physicsroof-massing.test.ts test/r5-scalar-cohort.test.ts
3 files passed, 25 tests passed
```

`npm run typecheck` also passed after the final source/test edit. The independent inverse-geodetic plane-equation audit is preserved in ignored `.artifacts/r5delloof1/geodetic-audit.json`; its maximum absolute long-eave error against the original UTM plane equations is `1.3659308081059862e-05` m. Key deterministic assertions in `test/dellroof-massing.test.ts` include:

- exact scope and negative-control exclusion;
- unchanged packed 5/6-vertex tapered shell censuses;
- measured ownership/coverage rows and shallow plane tilts;
- exactly two clipped plane polygons per shell;
- clipped plane area closure within `1e-5` relative area of the unchanged shell;
- exactly two shared ridge vertices per shell with zero vertical step at `<1e-8` m;
- inverse-registered ridge endpoints within the binding 0.15 m horizontal and 0.1 m vertical tolerances;
- rendered triangle normals within 0.1 degrees of measured plane normals;
- measured plane centroid heights within 0.08 m of the contract rows;
- exact long-eave start/mid/end heights within 0.1 m;
- three-node triangular/gable-end profiles on the short end edges and two-node dominant-plane profiles on long eave edges;
- nominal wallplate local height in the low one-story measured range rather than the false packed 9.8/10.2 m roof volume;
- no extra resource-owning chunks.

## Triangle/resource budget

The measured roof surfaces themselves contain 5 triangles for Dell 1 and 6 triangles for Dell 2 after earcut clipping (11 surface triangles total). The net production-shell result is negative because false high-wall/hip/detail topology is removed:

```text
Dell 1 isolated census: baseline 68/66/2 -> candidate 61/59/2 = -7 triangles
Dell 2 isolated census: baseline 80/78/2 -> candidate 78/76/2 = -2 triangles
Net isolated generated-shell delta: -9 triangles
```

Same-pose production captures report `-19` rendered triangles in every fixed acceptance view (`renderer.info` triangle census, not a one-to-one generated-shell census), while all hard resource ceilings are exactly zero:

- draw calls `+0`;
- geometries `+0`;
- textures `+0`;
- programs `+0`;
- mesh count / visible mesh count / scene unique geometry count `+0`;
- no network resources added.

## Visual acceptance proof

Production builds were served simultaneously:

- literal baseline `/tmp/uva-r5delloof1-base` on `http://localhost:4445`;
- candidate integration worktree on `http://localhost:4444`.

Same-pose, same-settings high-quality autumn/day production captures are in ignored artifacts:

- `.artifacts/r5delloof1/visual-proof-final/baseline/`
- `.artifacts/r5delloof1/visual-proof-final/candidate/`
- `.artifacts/r5delloof1/visual-proof-final/visual-summary.json`

The full-size 1280x800 pixels were inspected for these collision-free walking-scale views:

1. `dell-pair-south-context` — both low longitudinal roofs in context;
2. `dell-building2-east-walk` — close short-end/gable approach with surrounding context;
3. `dell-building1-west-walk` — walking-scale end and adjacent long facade composition;
4. `dell-pair-southwest-oblique` — oblique pair composition showing gable ends and the two-plane roof read.

Accepted visual differences are deliberate and large: the baseline pair reads as tall false hip/straight-skeleton masses with high blank wall volume, while the candidate pair reads as low shallow two-plane longitudinal gable roofs on the same tapered footprints. The triangular end-wall infill meets the roof boundary without a visible gap, vertical ridge step, floating roof, sinking wall, horizontal footprint movement, or neighboring-building change. Existing ground contact and facade alignment are preserved. No invented roof furniture appears.

## Frame proof

Frame proof command:

```text
npx tsx .artifacts/r5delloof1/proof.mjs frame \
  http://localhost:4445 http://localhost:4444 \
  .artifacts/r5delloof1/frame-proof dell-pair-south-context
```

The proof uses fresh-browser fresh-context exact ABABBAAB measurement, 360 warmup frames, fixed exactly-120-frame censuses, drained `EXT_disjoint_timer_query_webgl2` samples, and an immediate same-session baseline-vs-baseline control. Final results are in `.artifacts/r5delloof1/frame-proof/frame-summary.json`:

- frame proof `ok: true`, complete census, zero browser/GPU errors;
- GPU p50 delta `-0.26878 ms` (negative means no measured regression), within the `+0.05 ms` hard limit;
- GPU p95 delta `-0.28275 ms`, within the `+0.10 ms` hard limit;
- wall p95 delta `0 ms`; candidate fixed-high wall p95 `16.8 ms`;
- zero frames over 33 ms;
- renderer resources unchanged and triangle delta explained;
- same-session baseline-self GPU p50 noise floor `1.39056 ms`, mean absolute baseline-self GPU p50 noise `0.42335 ms`; therefore the favorable candidate timing is explicitly **not** claimed as a performance improvement. The proof is used as a no-regression/resource-ceiling gate under the disclosed noise floor.

## Final validation status

Final full verification completed successfully on the integration worktree before commit:

```text
npm run verify
agent-rules: pass (958 files, 15 rules)
typecheck: pass
tests: 264 files passed, 1844 tests passed
production build: pass
VERIFY_EXIT=0
```
