# World data pipeline notes

How `public/data/world.json` is produced and where the numbers are uncertain.

## Provenance

- Source data: OpenStreetMap via Overpass API, ODbL, plus elevation from the USGS National Geospatial Program / 3D Elevation Program (3DEP). The outer terrain uses the 3DEP Bare Earth DEM dynamic service; the measured Central Grounds core uses the public-domain USGS 3DEP VA_Central_D24 / VA_Central_1_D24 OPR hydro-flattened bare-earth DEM. The combined attribution string is embedded in `world.json` (`attribution` field) and must stay visible in the app menu and README.
- Bbox: `38.020,-78.522,38.052,-78.490` (south,west,north,east), matching the plan's central-plus-extended Grounds extent.
- Raw Overpass responses live in `data/cache/osm-*.json` plus `manifest.json`. Raw outer 3DEP responses live in `data/cache/usgs-3dep-elevation-*.bsq`. The nine D24 COG tiles live in `data/cache/USGS_OPR_VA_Central_D24_17SQC*.tif` (about 117 MB total) and are not committed. `npm run world:build` reads the cache when present; `npm run world:build -- --fetch` re-fetches OSM through the chunked backoff path (`scripts/lib/overpass.ts`), the outer elevation raster, and the nine D24 tiles. Runtime never fetches terrain. `UVA_OSM_CACHE_DIR` or `--cache-dir=` overrides the cache location.
- Cache snapshot timestamp: `2026-12-01T18:30Z` (per `manifest.json`). Re-fetching later may shift counts.
- Machine-readable source, license, redistribution, lineage, and generated-artifact metadata lives in `data/source-registry.json`; `scripts/lib/source-registry.ts` is the typed schema/validator. World build and validation treat the terrain provenance `sourceId` values as registry keys and reject attribution/linkage drift without adding fields to the runtime pack.

## Output contract

- Snapshot type: `WorldSnapshot` in `src/types/world.ts`; current builds use `schemaVersion: 2`. The runtime binary artifact is exactly pack version 5: per-building facade architecture metadata, outer decimeter heights, optional centimeter inner heights/blend width, terrain provenance, and east-up-south coordinate semantics in one deterministic contract. Pack v4 was the measured-terrain/facade contract before the coordinate cutover. Because runtime and data ship together, the decoder intentionally rejects v1/v2/v3/v4/unknown packs instead of maintaining migration shims; regenerate `world.bin` with the current pipeline when code and data are updated. Production build/artifact validation additionally requires the measured inner core and D24 provenance, while small synthetic test worlds may omit terrain.
- Coordinates: meters relative to the Rotunda origin `38.03564,-78.50339`. `x` is east-positive, `y` is up-positive, and `z` is south-positive (equirectangular projection, `cos(38.03564°)` longitude scale). Quantized to 0.1 m. North of the Rotunda therefore has negative z; south of it has positive z.
- Player/camera yaw uses the runtime mathematical convention rather than compass bearing: yaw 0 looks north along `-z`, camera/right movement at yaw 0 is east along `+x`, and forward is `(-sin(yaw), -cos(yaw))` in x/z. Positive yaw turns from north toward west; do not present it as a clockwise compass bearing.
- Maps are north-up: SVG/canvas x is world x east, SVG/canvas y is world z south, so north decreases screen y and east is screen-right. `playerArrowRotation(yaw) = 180 + degrees(yaw)` matches the upward arrow asset under that convention.
- Rings are stored open: the closing vertex is not repeated. Renderers and earcut should treat rings as implicitly closed.
- `nameIndex` indexes into `names[]`; landmark-linked buildings take the curated landmark name, which also normalizes the OSM "Pavillion" misspelling to "Pavilion".

## Terrain elevation bake

- Outer terrain uses the USGS 3DEP Bare Earth DEM dynamic image service (`3DEPElevation/ImageServer/exportImage`), whose seamless campus source is the USGS 1/3 arc-second (~10 m) DEM. The measured inner terrain uses nine VA_Central_1_D24 OPR DEM tiles (`17SQC180110` through `17SQC200130` in the 3 x 3 neighborhood), acquired 2025-03-04 through 2025-05-11, published 2026-08-12, QL1, EPSG:6346 horizontally and EPSG:5703 vertically.
- The outer grid covers the derived world bounds plus a 30 m margin at a 10 m node spacing. Node coordinates are `x=originX+col*cellSize`, `z=originZ+row*cellSize`; column 0 is west and row 0 is the north edge. Increasing row moves south with positive z. Heights are meters relative to the Rotunda local origin, quantized to decimeters.
- The inner grid is exactly `[-1000,1000] x [-1000,1000]` in local meters: 1001 x 1001 nodes at 2 m spacing, aligned to the outer 10 m lattice. D24 0.5 m pixel-as-area values are projected from the local equirectangular coordinates into UTM 17N and bilinearly interpolated at pixel-center coordinates, including seamless interpolation across adjacent source-tile boundaries. Isolated nodata would use deterministic nearest-valid fill; the current core has zero nodata samples. A robust median constant inner/outer overlap bias (-0.015 m in the current bake) is removed before centimeter quantization.
- The runtime sampler precomputes blended inner lattice nodes over a 40 m ring measured inward from the core boundary. Boundary-node weight is zero (exactly outer terrain), interior weight is one (exactly measured D24 terrain), with smoothstep transition. Rendering, collision, placement, terrain-following ribbons, and pads consume the same anti-diagonal triangulated surface. Collision and placement always sample the full 2 m inner lattice; rendering uses crack-stitched LOD tiles at effective 2/4/8/16 m spacing with inner transitions at 60/180/420 m, while the outer 10 m grid keeps its existing 150/350/650 m transitions.
- `scripts/lib/elevation.ts` converts the node lattice corners through the same equirectangular unprojection as the OSM build, expands the requested envelope by half a pixel so export pixels are centered on terrain nodes, and makes one `exportImage` request with `bboxSR=4326&imageSR=4326&format=bsq&pixelType=F32&interpolation=RSP_BilinearInterpolation&adjustAspectRatio=false`. `adjustAspectRatio=false` is essential: the service otherwise pads the latitude extent to make degree units square, vertically stretching the sample lattice and corrupting exactly the campus relief this bake is meant to preserve.
- BSQ payloads are little-endian float32 followed by a most-significant-bit-first nodata bitmask. The bake validates the exact byte length, treats mask-zero and implausible sentinel values as nodata, fills rare holes from the nearest valid sample, keeps the service's north-to-south rows in the world's north-to-south row order, samples the local Rotunda origin on the same triangulated heightfield contract, subtracts that elevation, and quantizes to 0.1 m before pack encoding.
- Current integrated bake: outer 434 x 464 nodes (201,376 heights), no outer nodata samples, origin elevation 174.90 m, relative range -72.5..94.0 m; inner 1001 x 1001 nodes (1,002,001 heights), 100% D24 coverage and zero nodata samples. The regenerated east-up-south artifacts are 1,729,455 bytes for `world.bin` and 14,827,539 bytes for the diagnostic uncompressed `world.json`. The binary pack is the runtime artifact; JSON remains diagnostic/test data and the offline lidar extractor input.
- Exact same-world binary accounting is deterministic rather than migration-decoded: architecture metadata remains in each building record, outer terrain is row-delta quantized at decimeter precision, inner terrain is row-delta quantized at centimeter precision, and provenance is trailing metadata. Decode allocates about 9.63 MB of JS number heights for outer+inner and the runtime blending cache adds about 8.02 MB, so the measured core's principal in-memory cost is roughly 16 MB beyond the pre-inner baseline before small object overhead; mesh LOD geometry and GPU/headless rendering costs are separate.
- Spot checks after bilinear outer sampling at landmark centroids: Rotunda +0.2 m (the local origin itself samples 0.0 m), Old Cabell Hall -10.4 m (reference roughly -9 m from ~175 m to ~166 m), Scott Stadium -17.3 m (reference roughly -17 m from ~175 m to ~158 m). These checks catch north/south row-orientation regressions; they are printed by `npm run world:validate`.
- Terrain elevation is a smooth bare-earth heightfield even at 2 m scale. It will not represent retaining-wall steps, stadium seating, curbs, or building pads exactly; runtime owners should treat it as measured ground truth for continuous relief, not as a replacement for architecture-specific collision or hardscape modeling.

## Element handling

- `building:part`-only ways/relations are used for massing and taller accents rather than emitted as parent outlines. Elements tagged both `building` and `building:part` are emitted as buildings in their own right and are also considered as parts of other containing parents; this preserves central-Lawn orphan masses such as Pavilion III and the range/roof pieces.
- Multipolygon relations are ring-assembled from member geometries (`scripts/lib/osm.ts`); inner rings are assigned to the outer ring that contains their first vertex. Current extraction: zero dropped ring segments, zero orphan holes, 23 buildings with holes (e.g. Rotunda with two courtyard inners, Shannon Library).
- Member ways of emitted building relations are not re-emitted; member ways of area relations still emit their own feature, which is what keeps the serpentine garden walls as `wall` lines.
- The OSM way "The Rotunda" (1042675571) duplicates the Rotunda multipolygon relation (4809573) with a coarser outline. `dropDuplicates` on the rotunda registry entry keeps the relation and drops the way.
- Elements are deduplicated by `type/id` across overlapping cache files (e.g. JPJ Arena appears in both buildings and landuse extractions; tree nodes appear in trees and landuse).
- Closed `highway=pedestrian` ways only become `plaza` areas when tagged `area=yes`; otherwise they emit as `path` loops. The Memorial to Enslaved Laborers arrives as a `highway=pedestrian` + `historic=memorial` multipolygon relation and becomes a `plaza` area with one hole.

## Heights are inferred, not measured

Only 3 of ~5000 building elements carry an explicit `height` tag. Order of precedence:

1. `height` tag (`m` or `ft` parsed).
2. `building:levels` * 3.1 m, plus a 1.5 m bonus when the roof is not flat.
3. Kind default: academic 11, residential 9, athletics 14, medical 15, parking 8, religious 13, commercial 9, service 5, other 9, landmark 12.

Expected error: probably ±20-30% on large halls and stadiums. Treat `height` as visual massing, not surveying. Roof kinds are likewise inferred when `roof:shape` is absent: academic/residential default hipped/gabled (Jeffersonian), parking/medical/commercial flat, athletics `custom` for renderer overrides.

## Landmark registry

All 29 required landmarks resolved against OSM geometry in the current extraction (`landmark <id>: osm` in the build log). Curated `fallback` coordinates exist for every entry and were derived from the same OSM positions; if a future extraction loses an element the build still emits the landmark, but the build log will report `fallback` instead of `osm` — watch that line. OSM way/relation anchors use polygon area centroids in projected meters, with relation holes subtracted, rather than vertex-density averages.

Known position caveats:

- `the-lawn` position is the area centroid of the Lawn polygon near the middle of the central Lawn axis. Radius 140 covers the terraces.
- `observatory-hill` is anchored on the Observatory Mountain Engineering Research Facility (way 44528715), not McCormick Observatory proper; McCormick sits ~300 m west. Within the 130 m radius only marginally.
- `scott-stadium` and `john-paul-jones-arena` positions are leisure/building outline centroids; the stadium bowl needs custom geometry from the rendering owner.
- `beta-bridge` position is the `man_made=bridge` way / artwork node on Rugby Road. The railroad underneath is not in the extraction (no `railway` coverage in the cached queries).
- Landmark `radius` values are hand-chosen discovery radii, not measured extents.

## Data hazards for downstream owners

- No railways, no power lines, no `natural=tree_row` linear features in the cache (tree_row ways do exist in the trees extraction and emit as `wood` areas only when closed).
- `highway=street_lamp` was not extracted; `lamp` points are effectively absent. The `lamp` kind is reserved for a future fetch or procedural placement.
- Kerb/gate/bollard barrier nodes (717) are intentionally dropped; only barrier *ways* (fence/wall/hedge/retaining_wall) become collision lines.
- Building outlines clipped by the bbox edge produce partial polygons; no clipping cleanup is applied. Out-of-bounds geometry is still emitted.
- 1621 buildings classify as `other` (mostly `building=yes` houses and garages with no stronger signal).
- `amenity=parking` ways (371) emit as `parking` areas, not buildings.
- Transit stop positions are the signpost node, not the vehicle stop.

## Terrain cost measurements

Measurements in `.artifacts/perf` are environment-dependent but give the current cost shape. In the Node terrain probe, binary decode increased from 25.42 ms outer-only to 45.36 ms with the measured core; scene build increased from 720.10 ms to 1,223.35 ms. Meshes increased from 842 to 926, with 256 lazily swapped inner heightfield tiles; total terrain triangles increased only from 595,154 to 616,244 because high-detail inner tiles are distance-dependent. At the Rotunda viewpoint, visible triangles increased from 46,652 to 196,478. In the headless browser probe, median frame time increased from 233.4 ms/4.28 fps to 316.7 ms/3.16 fps, JS heap from 34.64 MiB to 50.58 MiB, startup from 291.6 ms to 366.5 ms, network from 914.9 KiB to 1,704.6 KiB, draw calls from 175 to 221, and rendered triangles from 137,639 to 216,721. Treat the browser fps numbers as a headless-environment comparison rather than real GPU throughput; the memory/network/draw/triangle deltas are the useful product costs.

## Integration conflict semantics

- The facade/terrain binary merge is a union, not a priority pick: architecture metadata remains in each building record before footprint rings exactly as the facade grammar writer emitted it, while nested inner terrain and provenance remain in the trailing terrain section exactly as the terrain writer emitted it. There are no version-dependent encode/decode branches in the integrated runtime.
- `world.bin` and `world.json` were regenerated from cached inputs after the merge; conflicted artifact bytes were never hand-merged.
- The offline lidar extractor now requires the current `schemaVersion: 2` world JSON. It remains an offline evidence extractor and does not create a runtime dependency.
- Facade performance budgets are interpreted marginally in the integrated product because measured terrain intentionally adds terrain-following tessellation. At the current bake, chunk geometry is 974,500 triangles with facade grammar versus 1,094,482 when architecture metadata is stripped, so the facade grammar still reduces rather than increases merged geometry cost; total chunk geometry is bounded below 1,000,000 triangles in the regression test.

## Verification

- `npm run world:build` regenerates `world.json`/`world.bin` from cache (or fetches when cache is absent).
- `npm run world:validate` checks attribution, stats consistency, ring sanity, nameIndex ranges, bounds, all 29 required landmark ids, outer terrain dimensions and finite decimeter heights, inner centimeter heights, exact lattice alignment/coverage/blend width, required D24 provenance and acquisition/publication metadata, terrain coverage, origin-relative range, a near-zero Rotunda origin, and Old Cabell/Scott Stadium relief spot ranges; it also prints terrain relief statistics, inner validation metadata, and landmark spot heights.
- `test/world.test.ts` covers projection, ring assembly, multipolygon holes, height inference, classification, landmark matching/resolution, deduplication, and validation failure modes. `test/elevation.test.ts` covers synthetic BSQ bytes, nodata masks/filling, north-to-south row orientation, node-centered request construction, cache reuse, and terrain validation failure modes without network access. `test/coordinate-contract.test.ts` pins the x-east/z-south projection, yaw-zero movement, south-facing left/right behavior, Rice Hall versus Engineer's Way, north-up map projection, teleport yaw alignment, and terrain row contract against the regenerated world. `test/inner-terrain.test.ts`, `test/terrain-sampler.test.ts`, `test/terrain-lod.test.ts`, and `test/world-pack.test.ts` cover the D24 grid contract, deterministic pixel-center and seamless source-tile-boundary sampling, nodata fill, lattice blending/fallback, nested rendering/clipping/lazy LOD behavior, the single current v5 pack contract, facade architecture round-trip, explicit rejection of legacy/unknown pack versions, production measured-inner validation, provenance round-trip, centimeter quantization, and malformed payloads.
