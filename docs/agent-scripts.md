# Script inventory for agents

Inventory snapshot: integration HEAD `86d7fc3`, updated with Batch A evidence-pack cleanup guidance. **No script was deleted in the cleanup lane.** A script being absent from `package.json` is not proof that it is dead; equally, a root `proof-*.mjs` file is not automatically canonical. Use the classes below before choosing a validation or cleanup path.

Use `docs/agent-swarm.md` before parallel work. The canonical command/evidence boundary is executable through `npm run check:agent-rules`; do not duplicate that logic in prose-only prompts.

## Canonical proof and reproducibility chain

Preserve these as working canonical infrastructure. If they need to change, update the executable contract, documentation, and validation in the same owning lane.

| Script | Role |
| --- | --- |
| `check-agent-rules.mjs` | Executable agent/design/product-rule gate used by `npm run check:agent-rules`. |
| `visual-proof-matrix.mjs` | Canonical fixed player-height browser matrix used by `npm run visual:proof`; gate definitions live in `scripts/lib/visual-proof-gates.ts`. |
| `perf-harness.ts` | Canonical performance probe used by `npm run perf`; schema-v3 consumption is supported by `scripts/lib/perf-attribution-consumption.mjs`. |
| `browser-perf-probe.mjs` | Browser-side performance evidence helper consumed by perf/e2e tooling. |
| `perf-attribution-batch.mjs` | Batch performance-attribution runner covered by focused tests. |
| `perf-report.mjs` | Performance comparison/report reducer used by e2e/release evidence. |
| `release-preflight.mjs` | Release evidence/preflight reducer; core logic lives in `scripts/lib/release-preflight-core.mjs`. |
| `build-world.ts` | Canonical offline world-data build used by `npm run world:build`. |
| `validate-world.ts` | Canonical world-pack validation used by `npm run world:validate`. |
| `verify-realtime.mjs` | Canonical local realtime two-client proof; also runs in CI. |
| `smoke-shots.mjs` | Canonical production smoke screenshot proof; also runs in CI. |
| `run-route-proof.mjs` | Route-proof orchestration runner covered by focused tests. |

`perf-attribution-batch.d.mts` and `run-route-proof.d.mts` are type companions, not separate executable lanes.

## Evidence pipeline and package-wired maintenance

These scripts regenerate or migrate intentional source/evidence data. Run them only in lanes that own the generated outputs and understand source-registry consequences.

- `acquire-circulation-evidence.ts` — acquire/build circulation evidence packs.
- `acquire-naip-ortho.ts` — reproducible NAIP ortho acquisition/generation input.
- `extract-lidar-objects.ts` — extract lidar objects into curated evidence.
- `extract-roof-form-evidence.ts` — extract measured roof-form evidence.
- `generate-measured-building-evidence.ts` — compile measured building evidence modules.
- `generate-measured-canopy-evidence.ts` — compile measured canopy evidence.
- `generate-measured-canopy-expansion.ts` — reproducible measured-canopy expansion generator.
- `generate-measured-canopy-pilot.ts` — package-wired measured-canopy pilot generator.
- `migrate-world-circulation.ts` — package-wired circulation migration command; deliberate maintenance tooling, not an unlabeled experiment.

## Focused manual evidence tools to preserve for now

These are not canonical release gates, but they are current targeted measurement/proof tools. Do not delete them merely because package.json does not reference them. Their long-term home should be decided by the lane that owns the corresponding visual or measurement surface.

- `measure-newcomb-construction.ts` — Newcomb construction cost measurement.
- `measure-renderer-triangles.mjs` — renderer triangle-count measurement.
- `measure-terrain-storage.ts` — terrain height-storage representation measurement.
- `proof-campbell-hall.mjs` — Campbell Hall focused proof.
- `proof-chemistry-massing.mjs` — Chemistry Building measured-massing fixed-view visual/frame proof.
- `proof-clark-massing.mjs` — Clark Hall measured multi-hip roofscape fixed-view visual/frame proof.
- `proof-bookstore-parts.mjs` — University Bookstore nested-part union fixed-view visual/frame proof plus orthographic NAIP emission diagnostic.
- `proof-robertson-massing.mjs` — Robertson Hall measured mixed flat/pitched roofscape fixed-view visual/frame proof.
- `proof-graduate-hotel-massing.mjs` — Graduate Hotel measured podium/tower massing fixed-view visual/frame proof.
- `proof-wilsdorf-massing.mjs` — Wilsdorf Hall measured terraced roofscape fixed-view visual/frame proof plus orthographic NAIP/nDSM diagnostic.
- `proof-saint-paul-massing.mjs` — Saint Paul Memorial Episcopal Church measured wallplate/steeple massing fixed-view visual/frame proof.
- `proof-wilson-part-union.mjs` — Wilson Hall measured nested-part union fixed-view visual/frame proof plus NAIP/nDSM ownership diagnostic.
- `proof-central-parking-massing.mjs` — Central Grounds Parking measured canopy/deck massing fixed-view visual/frame proof.
- `proof-stacey-hall-massing.mjs` — Stacey Hall measured flat-deck massing fixed-view visual/frame proof.
- `proof-draftsman-massing.mjs` — Draftsman Hotel measured tower/podium massing fixed-view visual/frame proof plus orthographic NAIP/nDSM diagnostic.
- `proof-battle-massing.mjs` — Battle Building measured low/middle/high flat massing fixed-view visual/frame proof plus orthographic NAIP/nDSM diagnostic.
- `proof-corner-pair-massing.mjs` — north Corner pair measured pitched-roof massing fixed-view visual/frame proof.
- `proof-central-corner-hardscape.mjs` — central Corner hardscape proof.
- `proof-clemons-library.mjs` — Clemons Library focused proof.
- `proof-gilmer-hall.mjs` — Gilmer Hall focused proof.
- `proof-james-monroe-hall.mjs` — James Monroe Hall focused proof.
- `proof-kerchof-hall.mjs` — Kerchof Hall focused proof.
- `proof-mccormick-georgian-dorms.mjs` — McCormick/Georgian dorm focused proof.
- `proof-nau-hall.mjs` — Nau Hall focused proof.
- `proof-serpentine-walls.mjs` — serpentine garden-wall fixed-view and centerline/coping measurement proof.
- `proof-southlawn-sequence.mjs` — South Lawn sequence proof.
- `proof-tonal-coherence.mjs` — tonal coherence proof.

## Lane-scoped fold-or-retire candidates after Batch A

The evidence pack names these as active-lane-adjacent scripts to fold into canonical named gates or retire after Batch A, not to delete during active visual work:

- `proof-vegetation-canopy.mjs`
- `proof-turf-depth.mjs`
- `proof-turf-surface.mjs`
- `proof-hardscape-depth.mjs`
- `proof-circulation-runtime-expansion.mjs`
- `proof-campus-route-continuity.mjs`
- `proof-route-sequence.mjs`

Policy: if one contains a useful acceptance view, fold that view into `scripts/lib/visual-proof-gates.ts` as a named canonical gate in the owning visual lane. If it is only historical debugging, move or archive it after Batch A with date/context. Do not leave root `scripts/` as an unlabeled accumulation of experiments.

## One-off diagnostic candidates from the cleanup audit

These are manual-review candidates, not proven dead code. They should not be deleted in this lane. After Batch A, either fold useful checks into canonical gates/tests or move them into a clearly marked diagnostics area with date/context in the header.

- `analyze-frontage-evidence.ts`
- `atmosphere-proof-matrix.mjs`
- `audit-teleports.ts`
- `benchmark-frontage-compatibility.ts`
- `diagnose-selective-depth-seam.mjs`
- `mccormick-browser-proof.mjs`
- `measure-jpj-arena-cost.mjs`
- `measure-merged-geometry.mjs`
- `measure-npc-visual-cost.ts`
- `measure-scott-stadium-cost.mjs`
- `measure-shannon-cost.mjs`
- `proof-corner-urban-fabric.mjs`
- `proof-facade-speckle.mjs`
- `proof-ordinary-fabric-depth.mjs`
- `prove-central-measured-massing.mjs`
- `start-menu-visual-proof.mjs`
- `verify-loading-trust.mjs`
- `verify-navigation-trust.mjs`
- `visual-proof-beta-rail.mjs`
- `write-circulation-phase-a-diagnostics.ts`

## Legacy or suspect diagnostics

- `smoke-traversal.mjs` — **stale legacy diagnostic**: it still looks for the removed skyline-hitch mechanic and must not be treated as current product truth. Keep it untouched in this cleanup lane because script deletion is out of bounds; a future owning lane should either rewrite it around legitimate walking/sprint/jump traversal or deliberately remove it.

Lexical matches for retired mechanic names are not automatically proof of slop: canonical browser probes may reset or reject old persistence keys for compatibility evidence. Judge by behavior and ownership, not grep output alone.

## Cleanup recommendations not performed here

1. Decide the fate of `smoke-traversal.mjs` in a lane that owns traversal verification scripts.
2. After Batch A, execute the fold-or-retire policy for the lane-scoped and one-off diagnostic lists above.
3. Consider package-script wiring or clearer CLI help for high-value manual proofs only after active visual lanes finish; do not churn those scripts merely for tidiness.
4. Keep generated outputs under `.artifacts/`; only curated source evidence belongs in tracked `data/` paths.
