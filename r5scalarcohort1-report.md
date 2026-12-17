# R5SCALARCOHORT1 measured scalar cohort report

Lane: `r5scalarcohort1-v1-20261217a`  
Baseline: `/tmp/uva-r5scalarcohort1-base` at `origin/main` `94c6cef1534ab511cb9fe7c4a80005b1c7ac1e4e`  
Candidate worktree: `/home/ubuntu/uva-r5scalarcohort1-integration`  
Binding evidence: `.artifacts/orchestrate/uva/r5scalarev0/r5scalarcohort-contract.json` and `r5scalarev0-report.md`

## Scope implemented

Implemented all 11 contracted measured scalar corrections exactly as binding rows in `src/game/world/measured-building-evidence.ts`:

- Seven dormitory-family pitched scalar rows: Woody House `w44528364`, Bonnycastle House `w44528229`, Page House `w338429292`, Echols House `w44528738`, Lefevre House `w44528657`, Humphreys House `w338429291`, and Emmet House `w44528235`.
- Peripheral pitched scalar rows: Casa Bolivar - Spanish House `w44528746` and Gibson Hall `w153041024`.
- Flat membrane roofplate rows: Leake Building `w44528308` and Astronomy Building `w44528604`.

No `public/data/world.json` height, roof tag, footprint, or hole was edited. No roof regeometry, footprint edit, landmark broadening, push, or PR was performed.

## Evidence labels

### Measured evidence consumed

- The eleven row objects are used verbatim, including `target`, `confidence`, `measuredRoofMeters`, `measuredPeakMeters`, `proceduralRiseMeters`, and `compactnessMeters`.
- The nine pitched rows are pipeline-native nDSM-q98 solver rows calibrated to the existing Kent/Dabney/Hancock measured-evidence semantics.
- Leake and Astronomy are intentionally different direct-LAZ horizontal-plane roofplate rows registered to the production terrain pad. They are not substituted with broad-scan or degraded tile-boundary solver values.
- R5 provenance in the runtime evidence module records the binding contract path, exact inclusion/exclusion IDs, datum split, and validation artifact hash `caa33c733992e51c8e0ea7f6f5554e9c34de5b03f60b7bd76b4e99681bafe5de`.

### Derived implementation behavior

- Ordinary massing continues to consume measured scalars through `resolveBuildingHeight()`.
- Straight-skeleton roofs continue to consume only `target:"peak"` rows through the existing measured-evidence path; no solver or roof geometry rule was changed.
- The McCormick custom dorm landmark already consumed measured evidence; the added rows therefore flow through its existing measured-wall path. A narrow row-inference separation was added so pipeline-native solver wall heights do not invent extra architectural floor rows: the conservative packed OSM level/height envelope remains the row-count census bound while the measured value controls actual wall massing. This preserves the baseline landmark topology exactly (29,529 triangles before and after).
- Woody/`w44528364` is consumed by the Alderman Road custom landmark, so that custom replacement now reads the measured scalar instead of the packed 16.5 m envelope.
- Leake and Astronomy use a narrow proxy-based emission override in `src/game/world/buildings.ts`. Only their two IDs are reclassified to the existing flat-roof emission family at render time. This is not a world-data roof edit and does not touch the Dell pair.

### Inferred or deliberately not claimed

- The pipeline-native measured pitched rows are not raw architectural storey evidence on sloped pads. They are wallplate/massing datums only.
- Generic flat-roof parapet/coping behavior comes from the existing flat emission family. No exact parapet thickness, membrane material, roof penetration, or architectural roof furniture is claimed as measured.
- Straight-skeleton rise remains bounded by the pre-existing complex-footprint pitch gate. The lane did not reinterpret the contract's representative peak diagnostics as permission to change solver geometry.
- Top-level canonical error metrics in the generated module remain labeled to the original 111-row canonical artifact selection. The R5 supplement is separately labeled in provenance; the validation-only 128-row two-tile selection was not broadened into production.

## Negative controls and exclusions

The following remain absent from measured evidence and unchanged in `world.json` data:

- Dell Building 1 `w44528331`
- Dell Building 2 `w44528219`
- Metcalf `w338429400`
- Shea `w44528165`
- French House `w44528287`

Deterministic tests assert the absence of these IDs, their packed roof/height controls, and continued pitched emission for the Dell pair.

## Deterministic validation

Focused validation passed:

```text
npx vitest run test/r5-scalar-cohort.test.ts test/measured-building-evidence.test.ts test/mccormick-georgian-dorm.test.ts test/mccormick-georgian-dorms.test.ts test/alderman-road-consumption.test.ts test/buildings.test.ts test/roof-skeleton.test.ts test/roof-form.test.ts test/central-mccormick-route-evidence.test.ts
9 files passed, 56 tests passed
```

Additional focused registry/provenance tests passed. `npm run typecheck` passed. Production `npm run build` passed. A full `npm run verify` pass completed with agent rules, typecheck, 261 test files / 1818 tests, and production build; the final verification status is recorded below after the final post-proof rerun.

Key deterministic assertions now include:

- all 11 rows byte-for-byte/value-for-value as contracted;
- exact height resolution through `resolveBuildingHeight()`;
- measured-evidence straight-skeleton consumption for Gibson and Casa;
- zero pitched roof solver outcomes for Leake/Astronomy after the narrow flat override;
- upward horizontal membrane-cap vertices at the measured roofplate heights in local pad space;
- exact negative-control absence and Dell pitched-emission preservation;
- R5 provenance IDs, datum split, contract path, and validation artifact hash;
- McCormick 9-measured/1-derived wall-height provenance with Metcalf as the lone derived control.

## Triangle/resource budget

Hard resource ceilings are met in same-pose production captures:

- draw calls: +0 in all six acceptance views;
- geometries: +0;
- textures: +0;
- programs: +0;
- mesh count / visible mesh count / unique geometry count: +0.

Renderer triangle deltas were view-dependent and small:

```text
McCormick walking court:       0
McCormick oblique roofscape:   0
Casa Bolivar:                 0
Gibson Hall:                 -86
Astronomy Building:          -76
Leake Building:              +42
```

The isolated deterministic shell audit in `.artifacts/r5scalarcohort1/triangle-audit.json` gives a net +44 triangles across the contracted ordinary fabric shells (+12 Leake, +32 Astronomy, +0 Gibson/Casa), with McCormick exactly 0 and both Dell controls exactly 0. This is the small flat-emission parapet/coping topology exchange, not roof regeometry.

## Visual acceptance proof

Production builds were served simultaneously:

- baseline `/tmp/uva-r5scalarcohort1-base` on `http://localhost:4445`;
- candidate integration worktree on `http://localhost:4444`.

Same-pose, same-settings, high-quality autumn/day production captures are in:

- `.artifacts/r5scalarcohort1/visual-proof/baseline/`
- `.artifacts/r5scalarcohort1/visual-proof/candidate/`
- `.artifacts/r5scalarcohort1/visual-proof/visual-summary.json`
- `.artifacts/r5scalarcohort1/visual-proof/before-after-contact.jpg`

The required views were captured at full 1280x800 size and inspected as actual pixels, not only quantitative state:

1. `mccormick-walking-scale-court` — walking-scale courtyard composition;
2. `mccormick-oblique-roofscape` — sloped oblique dorm fabric/roofscape;
3. `monroe-hill-casa-bolivar`;
4. `gibson-hall-east-walk`;
5. `astronomy-building-southwest-walk`;
6. `leake-building-northwest-walk`.

Visual acceptance observations:

- No corrected building floats above or sinks below its pad beyond the existing skirt/foundation semantics.
- The McCormick houses remain mutually consistent on shared sloped terrain; the corrected central houses are lower and more consistent while preserving roof forms, facades, entrances, paths, and courtyard negative space.
- Casa Bolivar - Spanish House reads materially lower but still pitched. The direct south walking-scale gap view deliberately frames the small contracted shell between the unchanged Shea/French negative-control masses; the candidate wallplate and pitched roof drop clear of the walking sightline visible in the baseline capture.
- Gibson reads materially taller while retaining a non-flat pitched/hipped roof.
- Astronomy reads as a low horizontal flat membrane/parapet roof rather than its prior pitched cap.
- Leake reads as a long low horizontal flat membrane/parapet roof rather than its prior tall pitched shell.
- The Dell negative-control pair is not reclassified.

## Frame proof

Frame proof command:

```text
npx tsx .artifacts/r5scalarcohort1-proof.mjs frame \
  http://localhost:4445 http://localhost:4444 \
  .artifacts/r5scalarcohort1/frame-proof mccormick-walking-scale-court
```

The proof uses fresh-browser fresh-context ABABBAAB measurement, 120 exact frame census rows, drained `EXT_disjoint_timer_query_webgl2` samples, and an immediate same-session baseline-vs-baseline control. Final results in `.artifacts/r5scalarcohort1/frame-proof/frame-summary.json`:

- frame proof `ok: true`, complete 120/120 frame census in every run, zero browser/GPU errors;
- candidate GPU p50 delta `-0.08493 ms` (negative means no measured regression), GPU p95 delta `+0.04347 ms` under the `0.100 ms` gate;
- candidate fixed-high wall p95 `16.8 ms`, zero frames over 33 ms;
- renderer resources unchanged and renderer triangle delta `0` in the frame pose;
- same-session baseline-self noise floor was `0.54115 ms` at GPU p50, so the small favorable p50 delta is disclosed as at/below noise rather than claimed as a performance improvement.

## Final validation status

Final full verification completed successfully on the integration worktree before commit:

```text
npm run verify
agent-rules: pass (948 files, 15 rules)
typecheck: pass
tests: 261 files passed, 1818 tests passed
production build: pass
VERIFY_EXIT=0
```

The only post-verify edit was this report's final status/documentation text; no runtime or test code changed after the passing verification run.
