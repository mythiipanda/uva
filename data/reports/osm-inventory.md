# UVA Grounds OSM inventory

Data acquisition report for the UVA campus simulator world snapshot. Raw Overpass
responses are cached verbatim in `data/cache/`; this file summarizes what the
cache contains. Nothing here is fabricated; every count was computed from the
cached files by the inventory script.

## Acquisition

- Endpoint used: `https://overpass.openstreetmap.fr/api/interpreter` (POST, `data=`
  form body). Every query succeeded on the first attempt.
- Bounding box: `38.020,-78.522,38.052,-78.490` (south, west, north, east),
  centered near the Rotunda at 38.03564,-78.50339. Roughly 3.6 km x 2.8 km.
- Query shape: `[out:json][timeout:120][bbox:...]` plus per-category
  `(nwr-pattern;); out geom;`. `out geom` embeds node coordinates on ways and
  member geometry on relations, so no separate node-resolution pass is needed.
- 15 chunked queries, ~2 s pacing between queries. Exact query text per chunk is
  recorded in `data/cache/manifest.json`.
- Endpoint status: `overpass-api.de` (all shards), `overpass.kumi.systems`, and
  `overpass.private.coffee` accept TCP and then blackhole the request from this
  network (0 bytes in 40+ s, curl-verified). `overpass.osm.ch` responds but holds
  a Switzerland-only extract. `overpass.nchc.org.tw`, `overpass.millky.dev`,
  `overpass.humhub.ai`, `overpass.openstreetmap.ru` are unreachable. The French
  OSM community instance is the only working global mirror found.

## Cache files (data/cache/)

| file | bytes | elements |
|---|---:|---:|
| osm-buildings.json | 5,372,292 | 5,194 |
| osm-routes.json | 2,919,222 | 29 |
| osm-paths.json | 2,334,789 | 3,728 |
| osm-roads.json | 1,341,626 | 1,768 |
| osm-landuse-leisure-natural.json | 1,260,704 | 2,657 |
| osm-pois.json | 692,886 | 1,203 |
| osm-parking-misc.json | 411,237 | 828 |
| osm-barriers.json | 261,746 | 881 |
| osm-trees.json | 245,990 | 1,820 |
| osm-play-sport.json | 143,638 | 132 |
| osm-named-landmarks.json | 140,568 | 77 |
| osm-water.json | 108,351 | 101 |
| osm-entrances.json | 38,883 | 307 |
| osm-transit-stops.json | 35,232 | 111 |
| osm-memorials-art.json | 14,194 | 34 |
| manifest.json | query log | - |

Total cache size ~15.0 MB. Unique elements after dedupe across chunks
(same feature can match several categories): **15,951** (3,753 nodes,
12,111 ways, 87 relations). All carry geometry or bounds.

## Buildings

- 4,945 building elements: 4,911 ways, 34 relations, plus 264 `building:part`
  elements (Rotunda and stadium complexes use parts).
- Named buildings: 495.
- `height=`: **3 buildings only** (values "2.5", "2"). Effectively absent.
- `building:levels`: 411 buildings (values 0.5-9, mostly 1-3).
- `roof:shape`: 65 on buildings, ~199 total including parts. Values: gabled 108,
  hipped 51, flat 12, pyramidal 6, gambrel 5, mansard 4, many 3, skillion 3,
  saltbox-family 5, **dome 1**, double_saltbox 1.
- Building values skew residential because the bbox includes neighborhoods:
  house 2,005, yes 1,673, residential 248, detached 241, apartments 210,
  **university 143**, stadium 81, dormitory 72, garage 56, commercial 50.
- Hazard: extrusion heights must be inferred from `building:levels` (x ~3 m) or
  building class; do not rely on `height=`.

## Roads and paths

- 5,498 highway-tagged ways. Roads: residential 332, primary 88, tertiary 78,
  secondary 63, unclassified 18, links 9, plus 1,180 service ways. Named road
  ways: 635.
- Paths: footway 3,230, steps 360, path 80, pedestrian 38, cycleway 9,
  corridor 9, track 2. Walkability mesh is dense.
- 58 bridge-tagged ways, 9 tunnels, 101 bus stops, 107 transit platforms,
  29 route relations (full route geometry cached, ~2.9 MB).

## Vegetation, land, water

- Trees: 1,813 `natural=tree` nodes, 7 tree rows, 66 wood areas, 11 scrub areas.
  No species tagging (0 of 1,813) - tree variety must be procedural.
- Water: 76 waterway ways (71 streams, 6 ditches, 1 drain), 2 waterway
  relations, 25 `natural=water` areas (11 reservoir, 9 basin, 3 pond).
- Barriers: 881 elements. kerb 645, fence 62, wall 59, gate 53,
  retaining_wall 19, bollard 17, hedge 16. Wall/fence ways cover serpentine
  walls and garden enclosures.
- Entrances: 307. Parking: 404 areas/spaces. Benches 134, bicycle parking 151.

## Memorials, art, POIs

- historic=* : 18 elements (memorial 12, district 4, monument 1, ruins 1).
- 14 `tourism=artwork` objects. Named highlights: Memorial to Enslaved Laborers
  (relation/15550258), Thomas Jefferson Statue x2 (nodes 3465746548 @49 m from
  Rotunda, 3485420131), Homer (node/3327828481), George Washington Statue,
  George Welsh statue, The Aviator Statue - James Rogers McConnell
  (node/2105949495), Kitty Foster Homestead and Cemetery, Lambeth Ruins,
  Anatomical Theater Marker, November 13 2022 Memorial Tree and Plaque.
- Beta Bridge is tagged `artwork_type=graffiti` (node/11896888529 plus
  way/1282280413) - directly usable as the repainting interaction site.
- Amenity spread: 60 restaurants, 12 cafes, 14 fast food, 7 libraries,
  19 places of worship, 10 toilets, 3 drinking_water. Shops/offices thin but
  present (The Corner area).

## Required landmark check (present unless noted)

| landmark | status | best ref |
|---|---|---|
| Rotunda | present | way/1042675571 "The Rotunda" + relation/4809573 |
| The Lawn | present | way/339379987 "The Lawn" (168 m from Rotunda) |
| Old Cabell Hall | present | way/339366928 |
| New Cabell Hall | present | way/339366929 |
| Shannon Library | present | relation/4866579 |
| Memorial to Enslaved Laborers | present | relation/15550258 |
| Beta Bridge | present | node/11896888529 + way/1282280413 |
| Scott Stadium | present | way/242316963 (1,029 m) |
| John Paul Jones Arena | present | way/44528080 (1,187 m) |
| The Corner | present | way/737101352 + Rugby Road-University Corner Historic District node |
| Observatory Hill | partial | no "Observatory Hill" feature; O-Hill way/1332624549, Observatory Hill Dining, NRAO/Stone Hall, Observatory Mountain Engineering Research Facility, Observatory Ave are present. Leander McCormick Observatory building not found, likely just west of bbox edge -78.522 |

Bonus landmarks confirmed: Newcomb Hall, McIntire Amphitheatre, Fralin Museum,
Memorial Gymnasium, Rice Hall, Clark Hall, Rouss Hall, Clemons Library,
Madison Bowl, Davenport Field at Disharoon Park, Aquatic and Fitness Center,
Gilmer Hall, Physics Building, all ten Lawn pavilions (Pavilion I-V named;
" Pavillion" misspelling exists in source names), East Lawn Garage,
South Lawn Commons, University Chapel, Lambeth Ruins, Kitty Foster site.

## Hazards and gaps

- `height=` is essentially absent (3 of 4,945). Heights must be inferred.
- `roof:shape` covers ~4% of buildings. Roof form must default by class.
- No tree species, no `denotation`, minimal `leaf_type`.
- Observatory Hill proper (McCormick Observatory) sits outside the bbox.
- Route relations are cached but their member ways extend past the bbox; clip
  at build time.
- Building relations use `out geom`; multipolygon holes are preserved as member
  roles (outer/inner) in the cached JSON - the parser must honor inner rings.
- OSM name misspellings exist ("Pavillion"); fuzzy-match names downstream.
- Data is a point-in-time snapshot; timestamps per file are in
  `osm-inventory.json -> cacheFiles -> osmTimestamp`.
