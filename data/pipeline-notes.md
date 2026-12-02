# World data pipeline notes

How `public/data/world.json` is produced and where the numbers are uncertain.

## Provenance

- Source data: OpenStreetMap via Overpass API, ODbL, plus elevation from the USGS National Geospatial Program / 3D Elevation Program (3DEP) Bare Earth DEM dynamic service. The combined attribution string is embedded in `world.json` (`attribution` field) and must stay visible in the app menu and README.
- Bbox: `38.020,-78.522,38.052,-78.490` (south,west,north,east), matching the plan's central-plus-extended Grounds extent.
- Raw Overpass responses live in `data/cache/osm-*.json` plus `manifest.json`. Raw 3DEP responses live in `data/cache/usgs-3dep-elevation-*.bsq`. The cache is not committed (multi-megabyte). `npm run world:build` reads the cache when present; `npm run world:build -- --fetch` re-fetches OSM through the chunked backoff path (`scripts/lib/overpass.ts`) and re-fetches the single elevation raster. The dataset selectors mirror the extraction manifest. `UVA_OSM_CACHE_DIR` or `--cache-dir=` overrides the cache location.
- Cache snapshot timestamp: `2026-12-01T18:30Z` (per `manifest.json`). Re-fetching later may shift counts.

## Output contract

- Snapshot type: `WorldSnapshot` in `src/types/world.ts`, `schemaVersion: 1`.
- Coordinates: meters relative to the Rotunda origin `38.03564,-78.50339`. `x` is east-positive, `z` is north-positive (equirectangular projection, `cos(38.03564°)` longitude scale). Quantized to 0.1 m.
- Rings are stored open: the closing vertex is not repeated. Renderers and earcut should treat rings as implicitly closed.
- `nameIndex` indexes into `names[]`; landmark-linked buildings take the curated landmark name, which also normalizes the OSM "Pavillion" misspelling to "Pavilion".

## Terrain elevation bake

- Terrain uses the USGS 3DEP Bare Earth DEM dynamic image service (`3DEPElevation/ImageServer/exportImage`), whose seamless campus source is the USGS 1/3 arc-second (~10 m) DEM. The pipeline does not download the much larger 1 m GeoTIFF tiles.
- The grid covers the derived world bounds plus a 30 m margin at a 10 m node spacing. Node coordinates are `x=originX+col*cellSize`, `z=originZ+row*cellSize`; column 0 is west and row 0 is south. Heights are meters relative to the Rotunda local origin, quantized to decimeters.
- `scripts/lib/elevation.ts` converts the node lattice corners through the same equirectangular unprojection as the OSM build, expands the requested envelope by half a pixel so export pixels are centered on terrain nodes, and makes one `exportImage` request with `bboxSR=4326&imageSR=4326&format=bsq&pixelType=F32&interpolation=RSP_BilinearInterpolation&adjustAspectRatio=false`. `adjustAspectRatio=false` is essential: the service otherwise pads the latitude extent to make degree units square, vertically stretching the sample lattice and corrupting exactly the campus relief this bake is meant to preserve.
- BSQ payloads are little-endian float32 followed by a most-significant-bit-first nodata bitmask. The bake validates the exact byte length, treats mask-zero and implausible sentinel values as nodata, fills rare holes from the nearest valid sample, reverses the service's north-to-south rows into the repo's south-to-north row order, bilinearly samples the local Rotunda origin, subtracts that elevation, and quantizes to 0.1 m before pack encoding.
- Current bake: 434 x 464 nodes (201,376 heights), no nodata samples, origin elevation 174.90 m, relative range -72.5..94.0 m. Spot checks after bilinear sampling at landmark centroids: Rotunda +0.2 m (the local origin itself samples 0.0 m), Old Cabell Hall -10.4 m (reference roughly -9 m from ~175 m to ~166 m), Scott Stadium -17.3 m (reference roughly -17 m from ~175 m to ~158 m). These checks catch north/south row-orientation regressions; they are printed by `npm run world:validate`.
- Terrain elevation is a smooth bare-earth surface at 10 m scale. It will not represent retaining-wall steps, stadium seating, or building pads exactly; runtime owners should treat it as ground truth for broad relief, not as a replacement for architecture-specific collision or hardscape modeling.

## Element handling

- `building:part` ways/relations are skipped (264 elements); parent building outlines carry the footprint.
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

All 29 required landmarks resolved against OSM geometry in the current extraction (`landmark <id>: osm` in the build log). Curated `fallback` coordinates exist for every entry and were derived from the same OSM positions; if a future extraction loses an element the build still emits the landmark, but the build log will report `fallback` instead of `osm` — watch that line.

Known position caveats:

- `the-lawn` position is the centroid of the Lawn polygon, which sits ~100 m south-west of the visual center of the upper Lawn because the polygon includes the garden blocks. Radius 140 covers the terraces.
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

## Verification

- `npm run world:build` regenerates `world.json`/`world.bin` from cache (or fetches when cache is absent).
- `npm run world:validate` checks attribution, stats consistency, ring sanity, nameIndex ranges, bounds, all 29 required landmark ids, terrain dimensions, finite decimeter heights, terrain coverage, origin-relative range, a near-zero Rotunda origin, and Old Cabell/Scott Stadium relief spot ranges; it also prints terrain relief statistics and landmark spot heights.
- `test/world.test.ts` covers projection, ring assembly, multipolygon holes, height inference, classification, landmark matching/resolution, deduplication, and validation failure modes. `test/elevation.test.ts` covers synthetic BSQ bytes, nodata masks/filling, row orientation, node-centered request construction, cache reuse, and terrain validation failure modes without network access.
