# Offline measured-object extraction

This unit adds an offline extraction foundation for USGS 3DEP VA_Central_D24 measured-object evidence. It does not change world packing, runtime decoding, terrain sampling, rendering, gameplay, or UI.

## Inputs and cache

The extractor uses only the two bounded raster products named in the measured-reality plan:

- OPR 0.5 m hydro-flattened bare-earth DEM tiles.
- Contractor-provided 1 m Maximum Surface Height Raster tiles.

The default coverage is the central 3 by 3 tile set around Central Grounds:

```text
17SQC180110 17SQC180120 17SQC180130
17SQC190110 17SQC190120 17SQC190130
17SQC200110 17SQC200120 17SQC200130
```

LAZ is not part of this raster extractor's default input and `lidarProductDescriptors` still emits only raster products. Selective LAZ acquisition is handled separately by the bounded roof-form evidence pipeline.

The cache is ignored by git and defaults to `data/cache/usgs-va-central-d24`:

```text
opr/USGS_OPR_VA_Central_D24_<tile>.tif
mshr/<tile>.tif
manifest.v1.json
```

Downloads are sequential, atomic, and resume-safe. A partial transfer remains in `<file>.part` and is never treated as a source product. A completed file is validated by byte count when the endpoint supplies one, hashed with SHA-256, and reused without network access on later runs. If a manifest exists, its digest is checked before reuse; mismatched or missing files are fetched again. `UVA_LIDAR_CACHE_DIR` overrides the cache location.

`manifest.v1.json` is the provenance boundary. It records product kind, tile, URL, cache-relative path, byte count, SHA-256 digest, and endpoint ETag or Last-Modified values when available. It intentionally has no fetch timestamp, so successful repeated acquisition converges to the same manifest.

## Extraction method

The extraction grid remains in EPSG:6346. Horizontal positions use NAD83(2011) UTM zone 17N. Vertical values remain NAVD88 Geoid18 meters. Object heights are vertical differences, so the vertical datum offset cancels.

For each tile:

1. Decode and validate one-band OPR DEM and MSHR GeoTIFFs.
2. Require EPSG:6346 and EPSG:5703 metadata.
3. Require the same tiepoint and exact 2:1 DTM-to-MSHR resolution ratio.
4. Aggregate the DTM by exact 2 x 2 cell means.
5. Compute `heightAboveGround = MSHR - aggregatedDEM`.
6. Treat a cell as invalid when either input is nodata or non-finite.
7. Mosaic tiles on their native integer grid and report overlapping or unoccupied seam cells.

UVA local coordinates are transformed through WGS84 longitude/latitude into EPSG:6346. This preserves the existing world projection chain while making the approximation explicit. The UTM inverse is used only to return tree candidate positions to local coordinates. Residual local-projection rotation or datum mismatch is not corrected in this unit.

## Building output contract

Every input building receives exactly one record.

Measured records contain:

- footprint area, sample count, valid fraction, negative-value fraction, and erosion actually applied;
- raw nDSM quantiles `q10`, `q50`, `q80`, `q90`, `q95`, `q98`, and `max`;
- estimated `eaveMeters`, `roofMeters`, and `peakMeters` derived from clamped q20, q80, and q98 values;
- numeric confidence in `0..100`, a confidence class, deterministic flags, and a typed recommendation.

Fallback records are explicit. `out-of-coverage` means the footprint does not intersect the extracted raster mosaic. `insufficient-data` means valid measured support is too weak. Both carry `retain-existing` recommendations. They do not present inference as measurement.

The confidence classes mean:

- `high`: integration may use the measured representative height directly.
- `medium`: integration may merge cautiously with OSM or curated evidence.
- `low`: diagnostic only.
- `complex`: the footprint is large, merged, or height-dispersed; one scalar should not replace existing massing without roofplate work.
- `insufficient-data`: no defensible measured height exists.

The measured height fields are statistical evidence, not semantic roof labels. In particular, MSHR can include tree overhang, vertical-wall effects, roof equipment, and adjacent structures.

## Tree candidate output contract

`treeCanopyCandidates` is a bounded first-pass canopy-maximum layer, not a confirmed tree layer. The default window is a 900 m square radius around the Rotunda local origin. Candidates are local maxima of the clamped, lightly smoothed nDSM outside buffered OSM building masks.

Each candidate contains:

- stable quantized-position ID;
- EPSG:6346 and approximate UVA-local positions;
- raw and smoothed heights;
- crown area and equivalent radius from bounded region growing;
- confidence, class, flags, and `unclassified-canopy-maximum` source semantics;
- optional deterministic one-to-one OSM tree match within 8 m.

Unmatched OSM trees are not deleted or demoted by this artifact. The integration worker owns any merge policy. High-confidence candidates are still canopy candidates because the source rasters do not semantically classify vegetation.

## Running

```bash
npx tsx scripts/extract-lidar-objects.ts \
  --tiles=central \
  --tree-radius-m=900 \
  --out=.artifacts/lidar-object-measurements.v1.json
```

Useful narrower probe:

```bash
npx tsx scripts/extract-lidar-objects.ts \
  --tiles=17SQC190120 \
  --tree-radius-m=300 \
  --out=.artifacts/lidar-object-measurements.probe.json
```

The output artifact is deterministic for the same input world snapshot, source products, tile selection, and tree radius. It excludes extraction timestamps. Artifact ordering is stable: cache products follow sorted tile/product order, building records sort by ID, and tree candidates sort by stable candidate ID.

## Integration handoff

A later world-pack worker should consume `.artifacts/lidar-object-measurements.v1.json` as offline evidence. It should not re-download rasters at runtime and should not treat this artifact as a binary world pack.

Recommended consumption rules:

1. Join building records by existing world building ID.
2. Honor `recommendation.kind` rather than reading quantiles blindly.
3. For `use-measured`, use `estimatedHeights.roofMeters` as the first representative measured massing height and preserve `estimatedHeights.peakMeters` as roof-rise evidence.
4. For `merge-cautiously`, compare with explicit OSM `height` or level-derived height before overriding.
5. For `retain-existing`, keep current OSM, landmark, curated, or fallback behavior.
6. Never force one height onto a `complex` hospital-like or merged footprint without a roofplate design.
7. Treat tree records as candidates. Merge one-to-one with OSM using the supplied match first, then decide separately whether high-confidence unmatched candidates earn insertion.
8. Preserve the provenance product list and attribution in any downstream diagnostic world metadata.

## Bounded measured-canopy expansion evidence

`npm run canopy:expand` implements the first insertion-review slice without changing the renderer. It reads `.artifacts/lidar-object-measurements.v1.json` (or a caller-supplied equivalent), joins the 126 high-confidence one-to-one OSM matches, and evaluates unmatched high-confidence candidates against the current `public/data/world.json` vector masks. It writes:
```text
data/evidence/tree-canopy-measurements.v1.json
data/reports/measured-canopy-expansion-v1.md
```
The committed evidence artifact is deterministic, provenance-hashed, capped at 240 unmatched insertion candidates, and budgeted at 256KiB. Unmatched insertion candidates are data-only review candidates: they must have confidence 100, no extraction caution flags, plausible dimensions, at least 8m duplicate-reference clearance, building/road/path/water-barrier/hardscape/upper-Lawn clear-zone clearance, and deterministic spacing from other accepted candidates. They are not approved scene trees and have zero renderer cost because no runtime consumer exists.
Known first-pass extraction gaps are external canopy-continuity estimation for buildings, roof-form classification, road/water masks inside the extractor itself, automated complex-roofplate splitting, and correction of any residual UVA-local-to-UTM rotational misalignment. The expansion artifact applies current-world masks downstream; it does not close those extraction gaps or semantically classify vegetation.
Known first-pass gaps are external canopy-continuity estimation for buildings, road/water masks for tree extraction, automated complex-roofplate splitting, and correction of any residual UVA-local-to-UTM rotational misalignment. This raster artifact still does not classify roof form; bounded point-cloud roof-plane evidence is generated separately by `scripts/extract-roof-form-evidence.ts`.