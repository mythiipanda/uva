import { describe, expect, it } from "vitest";
import { ARCHITECTURE_SOURCE_HEIGHT, type Vec2, type WorldLine } from "../src/types/world";
import { projectPoint, quantize, signedRingArea, pointInRing, dropClosingDuplicate, METERS_PER_DEGREE_LAT } from "../scripts/lib/geo";
import { assembleRings, isClosedRing, relationRings, type OsmElement, type OsmGeoPoint } from "../scripts/lib/osm";
import {
  classifyAreaKind,
  classifyBuildingKind,
  classifyLineFeature,
  classifyLineKind,
  classifyLineStructure,
  classifyLineSurface,
  classifyMaterial,
  classifyPointKind,
  classifyRoof,
  extractLineCirculation,
  inferHeight,
  lineWidth,
  parseHeightTag,
  parseWidthTag,
} from "../scripts/lib/normalize";
import { LANDMARKS, REQUIRED_LANDMARK_IDS, matchElements, resolveLandmarks } from "../scripts/lib/landmarks";
import { buildWorldSnapshot, latLonCentroid } from "../scripts/lib/world-build";
import { countCirculationFeatures, emptyWorldSnapshot, validateWorldSnapshot } from "../scripts/lib/world-schema";
import { MEASURED_BUILDING_HEIGHT_EVIDENCE } from "../src/game/world/measured-building-evidence";

const origin = { lat: 38.03564, lon: -78.50339 };

describe("projection", () => {
  it("maps the Rotunda origin to zero", () => {
    const [x, z] = projectPoint(origin.lat, origin.lon, origin);
    expect(x).toBeCloseTo(0, 6);
    expect(z).toBeCloseTo(0, 6);
  });

  it("maps north to negative z, south to positive z, and east to positive x in meters", () => {
    const north = projectPoint(origin.lat + 0.001, origin.lon, origin);
    const south = projectPoint(origin.lat - 0.001, origin.lon, origin);
    const east = projectPoint(origin.lat, origin.lon + 0.001, origin);
    expect(north[1]).toBeCloseTo(-METERS_PER_DEGREE_LAT / 1000, 0);
    expect(south[1]).toBeCloseTo(METERS_PER_DEGREE_LAT / 1000, 0);
    expect(north[0]).toBeCloseTo(0, 3);
    expect(east[0]).toBeCloseTo(87.7, 0);
    expect(east[1]).toBeCloseTo(0, 3);
  });

  it("places Old Cabell Hall south-west of the Rotunda at plausible distance", () => {
    const [x, z] = projectPoint(38.03289, -78.50487, origin);
    expect(z).toBeGreaterThan(250);
    expect(z).toBeLessThan(360);
    expect(x).toBeLessThan(0);
    expect(Math.hypot(x, z)).toBeLessThan(400);
  });
});

describe("ring assembly", () => {
  const sq = (lat: number, lon: number): OsmGeoPoint => ({ lat, lon });

  it("joins unordered split segments into a closed outer ring", () => {
    const segments = [
      [sq(0, 0), sq(0, 1)],
      [sq(1, 1), sq(1, 0), sq(0, 0)],
      [sq(0, 1), sq(1, 1)],
    ];
    const { rings, droppedSegments } = assembleRings(segments);
    expect(droppedSegments).toBe(0);
    expect(rings).toHaveLength(1);
    expect(isClosedRing(rings[0] ?? [])).toBe(true);
    expect(rings[0]?.length).toBe(5);
  });

  it("reverses segments that run backwards", () => {
    const segments = [
      [sq(0, 0), sq(1, 0)],
      [sq(0, 0), sq(0, 1), sq(1, 1), sq(1, 0)],
    ];
    const { rings, droppedSegments } = assembleRings(segments);
    expect(droppedSegments).toBe(0);
    expect(rings).toHaveLength(1);
    expect(isClosedRing(rings[0] ?? [])).toBe(true);
  });

  it("drops segments that cannot close", () => {
    const { rings, droppedSegments } = assembleRings([[sq(0, 0), sq(0, 1), sq(1, 1)]]);
    expect(rings).toHaveLength(0);
    expect(droppedSegments).toBe(1);
  });

  it("splits relation members into outer and inner rings", () => {
    const outer = [sq(0, 0), sq(0, 4), sq(4, 4), sq(4, 0), sq(0, 0)];
    const inner = [sq(1, 1), sq(1, 2), sq(2, 2), sq(2, 1), sq(1, 1)];
    const result = relationRings([
      { type: "way", ref: 1, role: "outer", geometry: outer.slice(0, 3) },
      { type: "way", ref: 2, role: "outer", geometry: outer.slice(2) },
      { type: "way", ref: 3, role: "inner", geometry: inner },
    ]);
    expect(result.outers).toHaveLength(1);
    expect(result.inners).toHaveLength(1);
    expect(result.droppedSegments).toBe(0);
  });
});

describe("polygon helpers", () => {
  it("computes signed area and point containment", () => {
    const square: Vec2[] = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ];
    expect(Math.abs(signedRingArea(square))).toBeCloseTo(100);
    expect(pointInRing([5, 5], square)).toBe(true);
    expect(pointInRing([15, 5], square)).toBe(false);
  });

  it("drops a duplicated closing point", () => {
    const ring: Vec2[] = [
      [0, 0],
      [4, 0],
      [4, 4],
      [0, 0],
    ];
    expect(dropClosingDuplicate(ring)).toHaveLength(3);
  });

  it("quantizes to decimeters", () => {
    expect(quantize(12.34)).toBeCloseTo(12.3);
    expect(quantize(12.36)).toBeCloseTo(12.4);
  });
});

describe("height inference", () => {
  it("uses an explicit height tag in meters or feet", () => {
    expect(parseHeightTag("12")).toBe(12);
    expect(parseHeightTag("12.5 m")).toBe(12.5);
    expect(parseHeightTag("30'")).toBeCloseTo(9.14, 1);
    expect(parseHeightTag("abc")).toBeUndefined();
    expect(parseHeightTag("9999")).toBeUndefined();
  });

  it("derives height from building:levels with kind-aware floor heights and a roof bonus", () => {
    const gabled = inferHeight({ building: "house", "building:levels": "2" }, "residential", "gabled");
    expect(gabled.height).toBeCloseTo(2 * 3 + 1.5);
    expect(gabled.levels).toBe(2);
    expect(gabled.source).toBe("levels");
    const flat = inferHeight({ building: "office", "building:levels": "6" }, "commercial", "flat");
    expect(flat.height).toBeCloseTo(6 * 3.4);
  });

  it("infers deterministic kind-aware and footprint-aware fallback heights", () => {
    const small = inferHeight({ building: "house" }, "residential", "gabled", { id: "house-small", area: 70 });
    const large = inferHeight({ building: "house" }, "residential", "gabled", { id: "house-large", area: 330 });
    expect(large.height).toBeGreaterThan(small.height + 2);
    expect(inferHeight({ building: "house" }, "residential", "gabled", { id: "house-small", area: 70 }).height).toBe(small.height);

    const varied = ["a", "b", "c", "d", "e", "f"].map(
      (id) => inferHeight({ building: "yes" }, "other", "flat", { id, area: 150 }).height,
    );
    expect(new Set(varied.map((height) => height.toFixed(2))).size).toBeGreaterThan(1);
    for (const height of varied) {
      expect(height).toBeGreaterThanOrEqual(3.2);
      expect(height).toBeLessThanOrEqual(15);
    }

    expect(inferHeight({ building: "stadium" }, "athletics", "flat").height).toBeCloseTo(11.5);
    expect(inferHeight({ building: "parking" }, "parking", "flat").height).toBeCloseTo(7.2);
    expect(inferHeight({}, "other", "flat").height).toBeCloseTo(6.8);
  });
});

describe("classification", () => {
  it("classifies building kinds from tags and names", () => {
    expect(classifyBuildingKind({ building: "university" })).toBe("academic");
    expect(classifyBuildingKind({ building: "dormitory" })).toBe("residential");
    expect(classifyBuildingKind({ building: "yes", amenity: "hospital" })).toBe("medical");
    expect(classifyBuildingKind({ building: "yes", name: "Scott Stadium Annex" })).toBe("athletics");
    expect(classifyBuildingKind({ building: "church" })).toBe("religious");
    expect(classifyBuildingKind({ building: "yes" })).toBe("other");
  });

  it("classifies roofs and materials with UVA defaults", () => {
    expect(classifyRoof({ "roof:shape": "dome" }, "other")).toBe("dome");
    expect(classifyRoof({ "roof:shape": "half-hipped" }, "other")).toBe("hipped");
    expect(classifyRoof({}, "academic")).toBe("hipped");
    expect(classifyRoof({}, "parking")).toBe("flat");
    expect(classifyMaterial({ "building:material": "brick" }, "other")).toBe("brick");
    expect(classifyMaterial({}, "academic")).toBe("brick");
    expect(classifyMaterial({}, "parking")).toBe("concrete");
    expect(classifyMaterial({}, "other")).toBe("unknown");
  });

  it("classifies lines and widths", () => {
    expect(classifyLineKind({ highway: "secondary" })).toBe("road");
    expect(classifyLineKind({ highway: "footway" })).toBe("path");
    expect(classifyLineKind({ barrier: "wall" })).toBe("wall");
    expect(classifyLineKind({ barrier: "fence" })).toBe("barrier");
    expect(classifyLineKind({ waterway: "stream" })).toBe("water");
    expect(classifyLineKind({ railway: "rail" })).toBe("barrier");
    expect(classifyLineKind({})).toBeNull();
    expect(lineWidth({ highway: "secondary", lanes: "3" }, "road")).toBe(9);
    expect(lineWidth({ highway: "footway" }, "path")).toBe(2);
    expect(lineWidth({ highway: "service", width: "12'0\"" }, "road")).toBeCloseTo(3.6576);
    expect(parseWidthTag("1.5 m")).toBe(1.5);
    expect(parseWidthTag("23'0\"")).toBeCloseTo(7.0104);
  });

  it("extracts typed circulation semantics without raw tag passthrough", () => {
    expect(classifyLineFeature({ highway: "steps" })).toBe("steps");
    expect(classifyLineFeature({ highway: "footway", footway: "sidewalk" })).toBe("sidewalk");
    expect(classifyLineFeature({ highway: "footway", footway: "crossing" })).toBe("crossing");
    expect(classifyLineFeature({ highway: "corridor" })).toBe("corridor");
    expect(classifyLineFeature({ barrier: "retaining_wall" })).toBe("retaining-wall");
    expect(classifyLineFeature({ barrier: "wall" })).toBe("wall");
    expect(classifyLineFeature({ railway: "rail" })).toBe("rail");
    expect(classifyLineSurface({ surface: "paving_stones" })).toBe("paving-stones");
    expect(classifyLineSurface({ surface: "concrete:plates" })).toBe("concrete");
    expect(classifyLineSurface({ surface: "fine_gravel" })).toBe("gravel");
    expect(classifyLineStructure({ bridge: "yes" })).toBe("bridge");
    expect(classifyLineStructure({ bridge: "boardwalk" })).toBe("boardwalk");
    expect(classifyLineStructure({ tunnel: "building_passage" })).toBe("building-passage");
    expect(classifyLineStructure({ tunnel: "culvert" })).toBe("culvert");

    expect(
      extractLineCirculation({
        highway: "steps",
        incline: "up",
        step_count: "18",
        handrail: "yes",
        ramp: "separate",
        surface: "concrete",
        layer: "-1",
        tunnel: "building_passage",
      }),
    ).toEqual({
      feature: "steps",
      surface: "concrete",
      structure: "building-passage",
      layer: -1,
      stairs: { incline: "up", stepCount: 18, handrail: true, ramp: "separate" },
    });
  });

  it("classifies areas with relation-aware plaza gating", () => {
    expect(classifyAreaKind({ natural: "water" })).toBe("water");
    expect(classifyAreaKind({ landuse: "grass" })).toBe("grass");
    expect(classifyAreaKind({ leisure: "pitch" })).toBe("sports");
    expect(classifyAreaKind({ amenity: "parking" })).toBe("parking");
    expect(classifyAreaKind({ landuse: "construction" })).toBe("construction");
    expect(classifyAreaKind({ landuse: "residential" })).toBeNull();
    expect(classifyAreaKind({ highway: "pedestrian" })).toBeNull();
    expect(classifyAreaKind({ highway: "pedestrian", area: "yes" })).toBe("plaza");
    expect(classifyAreaKind({ highway: "pedestrian" }, true)).toBe("plaza");
    expect(classifyAreaKind({ historic: "memorial" }, true)).toBe("plaza");
  });

  it("classifies points", () => {
    expect(classifyPointKind({ natural: "tree" })).toBe("tree");
    expect(classifyPointKind({ highway: "bus_stop" })).toBe("transit");
    expect(classifyPointKind({ entrance: "main" })).toBe("entrance");
    expect(classifyPointKind({ tourism: "artwork" })).toBe("artwork");
    expect(classifyPointKind({ amenity: "bench" })).toBe("bench");
    expect(classifyPointKind({ amenity: "cafe" })).toBe("poi");
    expect(classifyPointKind({ amenity: "waste_basket" })).toBeNull();
    expect(classifyPointKind({})).toBeNull();
  });
});

describe("landmark registry", () => {
  it("covers every required landmark with unique ids", () => {
    const ids = new Set(REQUIRED_LANDMARK_IDS);
    expect(ids.size).toBe(LANDMARKS.length);
    for (const required of [
      "rotunda",
      "the-lawn",
      "old-cabell-hall",
      "new-cabell-hall",
      "shannon-library",
      "memorial-to-enslaved-laborers",
      "beta-bridge",
      "newcomb-hall",
      "mcintire-amphitheatre",
      "fralin-museum",
      "memorial-gymnasium",
      "rice-hall",
      "scott-stadium",
      "john-paul-jones-arena",
      "davenport-field",
      "aquatic-fitness-center",
      "the-corner",
      "madison-bowl",
      "observatory-hill",
    ]) {
      expect(ids.has(required)).toBe(true);
    }
    for (let n = 1; n <= 10; n += 1) {
      const roman = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x"][n - 1];
      expect(ids.has(`pavilion-${roman}`)).toBe(true);
    }
  });

  it("matches the misspelled OSM pavilion names", () => {
    const element: OsmElement = {
      type: "way",
      id: 339377819,
      geometry: [
        { lat: 38.035, lon: -78.504 },
        { lat: 38.035, lon: -78.5039 },
        { lat: 38.0349, lon: -78.5039 },
        { lat: 38.0349, lon: -78.504 },
        { lat: 38.035, lon: -78.504 },
      ],
      tags: { building: "university", name: "Pavillion V" },
    };
    const spec = LANDMARKS.find((landmark) => landmark.id === "pavilion-v");
    expect(spec).toBeDefined();
    expect(matchElements(spec!, [element])).toHaveLength(1);
  });

  it("prefers OSM positions and falls back to curated coordinates", () => {
    const element: OsmElement = {
      type: "node",
      id: 1,
      lat: origin.lat + 0.001,
      lon: origin.lon,
      tags: { name: "Rotunda" },
    };
    const withOsm = resolveLandmarks(
      [{ id: "rotunda", name: "Rotunda", category: "core", radius: 40, description: "d", match: [{ name: /rotunda/i }], fallback: { lat: origin.lat, lon: origin.lon } }],
      [element],
      () => ({ lat: origin.lat + 0.001, lon: origin.lon }),
      (lat, lon) => projectPoint(lat, lon, origin),
    );
    expect(withOsm.landmarks[0]?.position[1]).toBeCloseTo(-111.3, 0);
    expect(withOsm.resolutions[0]?.source).toBe("osm");

    const noMatch = resolveLandmarks(
      [{ id: "rotunda", name: "Rotunda", category: "core", radius: 40, description: "d", match: [{ name: /zzz/i }], fallback: { lat: origin.lat, lon: origin.lon } }],
      [element],
      () => undefined,
      (lat, lon) => projectPoint(lat, lon, origin),
    );
    expect(noMatch.landmarks[0]?.position).toEqual([0, 0]);
    expect(noMatch.resolutions[0]?.source).toBe("fallback");

    const missing = resolveLandmarks(
      [{ id: "rotunda", name: "Rotunda", category: "core", radius: 40, description: "d", match: [{ name: /zzz/i }] }],
      [],
      () => undefined,
      (lat, lon) => projectPoint(lat, lon, origin),
    );
    expect(missing.landmarks).toHaveLength(0);
    expect(missing.resolutions[0]?.source).toBe("missing");
  });
});

describe("snapshot validation", () => {
  it("accepts an empty placeholder snapshot", () => {
    expect(validateWorldSnapshot(emptyWorldSnapshot())).toEqual([]);
  });

  it("flags missing required landmarks, bad stats, and degenerate rings", () => {
    const world = emptyWorldSnapshot();
    world.buildings.push({
      id: "b1",
      footprint: [
        [0, 0],
        [1, 0],
        [0, 0],
      ],
      height: 10,
      kind: "other",
      roof: "flat",
      material: "unknown",
    });
    world.stats.buildingCount = 2;
    const errors = validateWorldSnapshot(world, { requiredLandmarks: ["rotunda"] });
    expect(errors.some((error) => error.includes("rotunda"))).toBe(true);
    expect(errors.some((error) => error.includes("building count mismatch"))).toBe(true);
    expect(errors.some((error) => error.includes("degenerate"))).toBe(true);
  });

  it("flags out-of-range nameIndex and out-of-bounds landmarks", () => {
    const world = emptyWorldSnapshot();
    world.points.push({ id: "p1", position: [0, 0], kind: "tree", nameIndex: 5 });
    world.landmarks.push({ id: "x", name: "X", position: [99999, 0], radius: 10, category: "core", description: "d" });
    const errors = validateWorldSnapshot(world);
    expect(errors.some((error) => error.includes("nameIndex"))).toBe(true);
    expect(errors.some((error) => error.includes("outside world bounds"))).toBe(true);
  });

  it("enforces open rings and decimeter-quantized vector coordinates", () => {
    const world = emptyWorldSnapshot();
    world.buildings.push({
      id: "b1",
      footprint: [
        [0, 0],
        [4, 0],
        [4, 4],
        [0, 4],
        [0, 0],
      ],
      holes: [
        [
          [1, 1],
          [2, 1],
          [2, 2],
          [1, 2],
          [1, 1],
        ],
      ],
      height: 10,
      kind: "other",
      roof: "flat",
      material: "unknown",
    });
    world.lines.push({ id: "l1", kind: "path", points: [[0.04, 0], [1, 0]], width: 2 });
    world.areas.push({ id: "a1", kind: "grass", outline: [[0, 0], [3, 0], [3, 3], [0, 3]] });
    world.points.push({ id: "p1", position: [0, 0.04], kind: "tree" });
    world.stats = { buildingCount: 1, lineCount: 1, areaCount: 1, pointCount: 1, treeCount: 1 };

    const errors = validateWorldSnapshot(world);
    expect(errors.some((error) => error.includes("building b1 footprint repeats its closing vertex"))).toBe(true);
    expect(errors.some((error) => error.includes("building b1 hole 0 repeats its closing vertex"))).toBe(true);
    expect(errors.some((error) => error.includes("line l1 has coordinates that are not quantized to decimeters"))).toBe(true);
    expect(errors.some((error) => error.includes("point p1 position is not quantized to decimeters"))).toBe(true);
    expect(errors.some((error) => error.includes("area a1 outline"))).toBe(false);
  });

  it("pins the fixed Rotunda world origin contract", () => {
    const world = emptyWorldSnapshot();
    world.origin = { lat: 38.03565, lon: -78.50339, label: "rotunda" };
    expect(validateWorldSnapshot(world).some((error) => error.includes("fixed Rotunda control coordinate"))).toBe(true);
  });
});

describe("world build", () => {
  const ring = (cx: number, cz: number, r: number): OsmGeoPoint[] => [
    { lat: cz, lon: cx },
    { lat: cz, lon: cx + r },
    { lat: cz + r, lon: cx + r },
    { lat: cz + r, lon: cx },
    { lat: cz, lon: cx },
  ];

  it("converts a multipolygon building with a courtyard hole", () => {
    const relation: OsmElement = {
      type: "relation",
      id: 99,
      members: [
        { type: "way", ref: 1, role: "outer", geometry: ring(origin.lon, origin.lat, 0.0005) },
        { type: "way", ref: 2, role: "inner", geometry: ring(origin.lon + 0.0001, origin.lat + 0.0001, 0.0001) },
      ],
      tags: { type: "multipolygon", building: "university", "building:levels": "3", name: "Test Hall" },
    };
    const { world } = buildWorldSnapshot([relation]);
    const building = world.buildings.find((candidate) => candidate.id === "r99");
    expect(building).toBeDefined();
    expect(building?.holes).toHaveLength(1);
    expect(building?.levels).toBe(3);
    expect(building?.height).toBeCloseTo(3 * 3.4 + 1.5, 1);
    expect(building?.kind).toBe("academic");
    expect(world.names[building?.nameIndex ?? -1]).toBe("Test Hall");
  });

  it("emits taller building-part accents without consuming the parent outline", () => {
    const parent: OsmElement = {
      type: "way",
      id: 10,
      geometry: ring(origin.lon, origin.lat, 0.0004),
      tags: { building: "university", "building:levels": "1" },
    };
    const part: OsmElement = {
      type: "way",
      id: 11,
      geometry: ring(origin.lon + 0.0001, origin.lat + 0.0001, 0.0001),
      tags: { "building:part": "yes", "building:levels": "4", "roof:shape": "flat" },
    };
    const { world, report } = buildWorldSnapshot([parent, part]);
    expect(world.buildings).toHaveLength(2);
    expect(world.buildings.find((building) => building.id === "w10")?.height).toBeCloseTo(4.9, 1);
    expect(world.buildings.find((building) => building.id === "w11")?.height).toBeCloseTo(13.6, 1);
    expect(report.matchedBuildingParts).toBe(1);
    expect(report.emittedBuildingParts).toBe(1);
    expect(report.skippedBuildingParts).toBe(0);
  });

  it("uses building-part levels as the parent baseline when the parent has no direct height data", () => {
    const parent: OsmElement = {
      type: "way",
      id: 12,
      geometry: ring(origin.lon, origin.lat, 0.0004),
      tags: { building: "university" },
    };
    const part: OsmElement = {
      type: "way",
      id: 13,
      geometry: ring(origin.lon + 0.0001, origin.lat + 0.0001, 0.0001),
      tags: { "building:part": "yes", "building:levels": "2", "roof:shape": "flat" },
    };
    const { world, report } = buildWorldSnapshot([parent, part]);
    expect(world.buildings).toHaveLength(1);
    expect(world.buildings[0]?.height).toBeCloseTo(6.8, 1);
    expect(report.matchedBuildingParts).toBe(1);
    expect(report.emittedBuildingParts).toBe(0);
    expect(report.partInformedBuildings).toBe(1);
  });

  it("protects measured parent heights from building-part baseline replacement before facade inference", () => {
    const parent: OsmElement = {
      type: "way",
      id: 44528325,
      geometry: ring(origin.lon, origin.lat, 0.0004),
      tags: { building: "university", "roof:shape": "hipped" },
    };
    const part: OsmElement = {
      type: "way",
      id: 44528326,
      geometry: ring(origin.lon + 0.0001, origin.lat + 0.0001, 0.0001),
      tags: { "building:part": "yes", "building:levels": "4", "roof:shape": "flat" },
    };
    const { world, report } = buildWorldSnapshot([parent, part]);
    const measured = world.buildings.find((building) => building.id === "w44528325");
    expect(measured?.height).toBeCloseTo(11.1, 6);
    expect((measured?.architecture?.sourceFlags ?? 0) & ARCHITECTURE_SOURCE_HEIGHT).not.toBe(0);
    expect(report.measuredHeights).toEqual({ evidenceCount: MEASURED_BUILDING_HEIGHT_EVIDENCE.length, applied: 1 });
    expect(report.partInformedBuildings).toBe(0);
  });

  it("keeps only one of several overlapping same-height building-part accents", () => {
    const parent: OsmElement = {
      type: "way",
      id: 14,
      geometry: ring(origin.lon, origin.lat, 0.0005),
      tags: { building: "university", "building:levels": "1" },
    };
    const first: OsmElement = {
      type: "way",
      id: 15,
      geometry: ring(origin.lon + 0.0001, origin.lat + 0.0001, 0.0002),
      tags: { "building:part": "yes", "building:levels": "4", "roof:shape": "flat" },
    };
    const second: OsmElement = {
      type: "way",
      id: 16,
      geometry: ring(origin.lon + 0.00015, origin.lat + 0.0001, 0.0002),
      tags: { "building:part": "yes", "building:levels": "4", "roof:shape": "flat" },
    };
    const { world, report } = buildWorldSnapshot([parent, first, second]);
    expect(world.buildings).toHaveLength(2);
    expect(report.matchedBuildingParts).toBe(2);
    expect(report.emittedBuildingParts).toBe(1);
  });

  it("emits lines, areas, and points with deduplication", () => {
    const road: OsmElement = { type: "way", id: 20, geometry: ring(origin.lon, origin.lat, 0.0003).slice(0, 4), tags: { highway: "residential" } };
    const lawn: OsmElement = { type: "way", id: 21, geometry: ring(origin.lon + 0.001, origin.lat + 0.001, 0.0004), tags: { leisure: "park", name: "The Lawn" } };
    const tree: OsmElement = { type: "node", id: 30, lat: origin.lat, lon: origin.lon + 0.002, tags: { natural: "tree" } };
    const treeDupe: OsmElement = { type: "node", id: 30, lat: origin.lat, lon: origin.lon + 0.002, tags: { natural: "tree" } };
    const { world } = buildWorldSnapshot([road, lawn, tree, treeDupe]);
    expect(world.lines).toHaveLength(1);
    expect(world.lines[0]?.kind).toBe("road");
    expect(world.areas).toHaveLength(1);
    expect(world.areas[0]?.kind).toBe("grass");
    expect(world.points.filter((point) => point.kind === "tree")).toHaveLength(1);
    expect(world.stats.treeCount).toBe(1);
  });

  it("preserves stair, structure, layer, surface, width, and retaining-wall semantics on emitted lines", () => {
    const openLine = (offset: number) => ring(origin.lon + offset, origin.lat + offset, 0.0003).slice(0, 4);
    const steps: OsmElement = {
      type: "way",
      id: 50,
      geometry: openLine(0),
      tags: {
        highway: "steps",
        incline: "down",
        step_count: "27",
        handrail: "yes",
        ramp: "no",
        surface: "paving_stones",
        layer: "-1",
        tunnel: "building_passage",
      },
    };
    const retainingWall: OsmElement = { type: "way", id: 51, geometry: openLine(0.001), tags: { barrier: "retaining_wall", material: "brick" } };
    const bridge: OsmElement = {
      type: "way",
      id: 52,
      geometry: openLine(0.002),
      tags: { highway: "footway", footway: "sidewalk", bridge: "yes", layer: "1", covered: "yes", surface: "wood", width: "1.5" },
    };
    const { world } = buildWorldSnapshot([steps, retainingWall, bridge]);

    const stairLine = world.lines.find((line) => line.id === "w50");
    expect(stairLine?.kind).toBe("path");
    expect(stairLine?.circulation).toEqual({
      feature: "steps",
      surface: "paving-stones",
      structure: "building-passage",
      layer: -1,
      stairs: { incline: "down", stepCount: 27, handrail: true, ramp: "no" },
    });
    const wallLine = world.lines.find((line) => line.id === "w51");
    expect(wallLine?.kind).toBe("wall");
    expect(wallLine?.circulation?.feature).toBe("retaining-wall");
    const bridgeLine = world.lines.find((line) => line.id === "w52");
    expect(bridgeLine?.width).toBeCloseTo(1.5);
    expect(bridgeLine?.circulation).toEqual({
      feature: "sidewalk",
      surface: "wood",
      structure: "bridge",
      covered: true,
      layer: 1,
      explicitWidth: true,
    });

    const counts = countCirculationFeatures(world);
    expect(counts).toMatchObject({
      linesWithMetadata: 3,
      steps: 1,
      stepsWithStepCount: 1,
      bridges: 1,
      tunnels: 1,
      buildingPassages: 1,
      layered: 2,
      retainingWalls: 1,
      surfacedPaths: 2,
      explicitWidths: 1,
    });
    world.landmarks = [];
    expect(validateWorldSnapshot(world, { requireCirculationSemantics: true })).toEqual([]);
  });

  it("rejects circulation values outside the controlled vocabulary", () => {
    const world = emptyWorldSnapshot();
    world.stats.lineCount = 1;
    world.lines.push({
      id: "bad-line",
      points: [
        [0, 0],
        [10, 0],
      ],
      kind: "path",
      width: 1,
      circulation: {
        feature: "steps",
        surface: "mystery",
        stairs: { incline: "sideways", stepCount: 0, handrail: "yes" },
      } as unknown as NonNullable<WorldLine["circulation"]>,
    });
    const errors = validateWorldSnapshot(world);
    expect(errors.join("\n")).toContain("unknown circulation surface mystery");
    expect(errors.join("\n")).toContain("unknown stair incline sideways");
    expect(errors.join("\n")).toContain("invalid stair count 0");
    expect(errors.join("\n")).toContain("non-boolean handrail");
  });

  it("attaches landmarkId to matched buildings and preserves consumed landmark footprints", () => {
    const pavilion: OsmElement = {
      type: "way",
      id: 339377819,
      geometry: ring(origin.lon - 0.0009, origin.lat - 0.0006, 0.0001),
      tags: { building: "university", name: "Pavillion V" },
    };
    const part: OsmElement = {
      type: "way",
      id: 40,
      geometry: ring(origin.lon - 0.00088, origin.lat - 0.00058, 0.00006),
      tags: { "building:part": "yes", "building:levels": "4", "roof:shape": "flat" },
    };
    const { world, report } = buildWorldSnapshot([pavilion, part]);
    expect(world.buildings).toHaveLength(1);
    const building = world.buildings[0];
    expect(building?.landmarkId).toBe("pavilion-v");
    expect(building?.kind).toBe("landmark");
    expect(building?.height).toBeCloseTo(13.6, 1);
    expect(report.matchedBuildingParts).toBe(1);
    expect(report.emittedBuildingParts).toBe(0);
    const landmark = world.landmarks.find((candidate) => candidate.id === "pavilion-v");
    const xs = (building?.footprint ?? []).map((point) => point[0]);
    expect(landmark?.position[0]).toBeGreaterThanOrEqual(Math.min(...xs) - 0.5);
    expect(landmark?.position[0]).toBeLessThanOrEqual(Math.max(...xs) + 0.5);
  });

  it("uses area centroids rather than vertex-density averages for closed rings", () => {
    const centroid = latLonCentroid([
      { lat: origin.lat, lon: origin.lon },
      { lat: origin.lat, lon: origin.lon + 0.0001 },
      { lat: origin.lat, lon: origin.lon + 0.0002 },
      { lat: origin.lat, lon: origin.lon + 0.0003 },
      { lat: origin.lat, lon: origin.lon + 0.0004 },
      { lat: origin.lat + 0.0002, lon: origin.lon },
      { lat: origin.lat, lon: origin.lon },
    ]);
    expect(centroid?.lon).toBeCloseTo(origin.lon + 0.0004 / 3, 8);
    expect(centroid?.lat).toBeCloseTo(origin.lat + 0.0002 / 3, 8);
  });

  it("emits a way tagged as both building and building-part when no parent contains it", () => {
    const orphan: OsmElement = {
      type: "way",
      id: 339379983,
      geometry: ring(origin.lon + 0.001, origin.lat + 0.001, 0.0002),
      tags: { building: "university", "building:part": "yes", "building:levels": "2", name: "Pavilion III" },
    };
    const { world, report } = buildWorldSnapshot([orphan]);
    expect(world.buildings).toHaveLength(1);
    expect(world.buildings[0]?.id).toBe("w339379983");
    expect(world.names[world.buildings[0]?.nameIndex ?? -1]).toBe("Pavilion III");
    expect(report.matchedBuildingParts).toBe(0);
  });
});
