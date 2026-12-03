# Roof-form extraction validation v1

Generator: `uva-roof-form-extract/0.1.0`; method: `laz-format6-eroded-footprint-ground-annulus-upper-surface-ransac-planes`.
Validation status: **PASS**.

## Acquisition and cache boundary

LAZ bytes are cached under `.artifacts/cache/usgs-va-central-d24-laz` (ignored by git) with manifest `.artifacts/cache/usgs-va-central-d24-laz/manifest.v1.json`.
Cache bytes represented by this artifact: 255,649,683 total; 0 downloaded and 255,649,683 reused during the generating run. No raw LAZ or DEM bytes are committed.

| tile | bytes | SHA-256 | points | classes (class:count) | bounds easting/northing |
| --- | ---: | --- | ---: | --- | --- |
| 17SQC180120 | 133,229,732 | `3716a8892596000786318e64718cc520a0853f40f6f968a674fb92f0abfe4752` | 29,775,416 | 1:21,218,938<br>2:8,538,478<br>7:5,671<br>17:11,243<br>18:1,086 | 718000.01..718999.99 / 4212000.01..4212999.99 |
| 17SQC190120 | 122,419,951 | `ff9d0877cddca2c40da446a354d17156891e998712e81a0a18488f5997097974` | 27,361,473 | 1:19,615,405<br>2:7,719,285<br>7:5,963<br>17:19,478<br>18:1,342 | 719000.01..719999.99 / 4212000.01..4212999.99 |

## Cohort measurements

| building | status | density pts/m² | ground m | eave q20 m | ridge q95 m | peak q98 m | planes | coverage | RMSE m | confidence | flags/rejections |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| Rotunda<br>`r4809573` | measured | 9.10 | 174.87m | 3.44m | 23.41m | 24.17m | 6 | 75.6% | 0.06m | 89 high | large-or-complex-footprint |
| Old Cabell Hall<br>`w339366928` | measured | 21.67 | 166.00m | 13.15m | 18.38m | 18.60m | 6 | 80.3% | 0.09m | 91 high | tile-boundary-straddle |
| Shannon Library<br>`r4866579` | measured | 21.14 | 165.94m | 15.08m | 21.75m | 22.98m | 6 | 88.8% | 0.09m | 91 high | large-or-complex-footprint |
| Rice Hall<br>`w44528406` | measured | 23.41 | 166.72m | 22.53m | 27.72m | 27.90m | 6 | 87.5% | 0.08m | 98 high | none |
| Aquatic and Fitness Center<br>`w44528462` | measured | 23.83 | 171.49m | 10.53m | 17.71m | 18.08m | 6 | 74.3% | 0.06m | 89 high | large-or-complex-footprint |

## Validation checks

- **PASS** cache provenance: 2 LAZ tiles have nonzero byte counts and SHA-256 digests
- **PASS** 17SQC180120 LAS contract: LAS 1.4 compressed point format 6, 29,775,416 decoded points
- **PASS** 17SQC180120 CRS: WKT names NAD83(2011) UTM zone 17N and NAVD88 height
- **PASS** 17SQC180120 ground returns: 8,538,478 ASPRS class-2 ground returns
- **PASS** 17SQC180120 semantic classification boundary: no class-5 vegetation or class-6 building returns; extraction remains geometric rather than semantic
- **PASS** 17SQC190120 LAS contract: LAS 1.4 compressed point format 6, 27,361,473 decoded points
- **PASS** 17SQC190120 CRS: WKT names NAD83(2011) UTM zone 17N and NAVD88 height
- **PASS** 17SQC190120 ground returns: 7,719,285 ASPRS class-2 ground returns
- **PASS** 17SQC190120 semantic classification boundary: no class-5 vegetation or class-6 building returns; extraction remains geometric rather than semantic
- **PASS** r4809573 quantile ordering: height quantiles are monotonic
- **PASS** r4809573 plausible height band: peak 24.17m within 8..28m
- **PASS** r4809573 point density: 9.099 interior points/m²
- **PASS** w339366928 quantile ordering: height quantiles are monotonic
- **PASS** w339366928 plausible height band: peak 18.6m within 6..28m
- **PASS** w339366928 point density: 21.674 interior points/m²
- **PASS** r4866579 quantile ordering: height quantiles are monotonic
- **PASS** r4866579 plausible height band: peak 22.98m within 4..28m
- **PASS** r4866579 point density: 21.145 interior points/m²
- **PASS** w44528406 quantile ordering: height quantiles are monotonic
- **PASS** w44528406 plausible height band: peak 27.9m within 4..32m
- **PASS** w44528406 point density: 23.415 interior points/m²
- **PASS** w44528462 quantile ordering: height quantiles are monotonic
- **PASS** w44528462 plausible height band: peak 18.08m within 2..28m
- **PASS** w44528462 point density: 23.829 interior points/m²
- **PASS** cohort completeness: all 5 cohort buildings produced measured evidence

## Method semantics and limitations

- Heights are relative to a local ground reference fit from ASPRS class-2 returns in a 12m annulus where available. LAS absolute heights remain NAVD88 Geoid18 meters; relative roof heights cancel the vertical datum offset.
- `eaveMeters`, `ridgeMeters`, and `peakMeters` are q20, q95, and q98 statistical horizontal-surface heights, not direct semantic edge or ridge detections.
- Plane records are deterministic RANSAC orientation/support clusters over 0.75m upper-surface cells. They are evidence for renderer roofscape design, not watertight roofplate geometry.
- The source point clouds have no semantic building or vegetation classification in the cohort tiles. Tree overhang, facade returns, roof equipment, antennas, and adjacent structures can remain in the geometric surface evidence.
- Old Cabell Hall intentionally crosses the 719000m tile boundary and requires both acquired tiles. Other cohort buildings are contained in the listed tiles.
- UVA local geometry is transformed through the existing WGS84 longitude/latitude projection chain into EPSG:6346 UTM zone 17N. Residual local-projection rotation or OSM footprint error is not corrected.

## Reproduction

```bash
npx tsx scripts/extract-roof-form-evidence.ts \
  --out=data/roof-form-evidence.v1.json \
  --report=data/roof-form-validation-v1.md
```

Coordinate transform: UVA local -> WGS84 longitude/latitude -> EPSG:6346 UTM zone 17N; LAZ heights retained as NAVD88 Geoid18 meters.
Tuning: {"erosionMeters":0.65,"groundBufferMeters":12,"minimumRoofHeightMeters":2,"maximumRoofHeightMeters":70,"surfaceCellSizeMeters":0.75,"planeResidualMeters":0.24,"maximumPlaneCount":6,"ransacIterations":220}.
The extraction is deterministic for the same input world snapshot, LAZ bytes, cohort, and tuning. Re-running reuses validated cached files unless `--force-fetch` is supplied.
