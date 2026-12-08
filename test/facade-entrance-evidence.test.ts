import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { WorldSnapshot } from "../src/types/world";
import { ARCHITECTURE_SOURCE_ENTRANCE } from "../src/types/world";
import { projectPoint } from "../scripts/lib/geo";
import {
  joinEntrancePositionToBuildings,
  nearestFacadeEdgePoint,
  normalizeEntranceTags,
} from "../scripts/lib/entrance-metadata";
import {
  compileFacadeEntranceEvidence,
  loadFacadeEntranceEvidencePacks,
  validateFacadeEntranceEvidenceAgainstWorld,
  validateFacadeEntranceEvidencePack,
  validateFacadeEntranceEvidenceSourceLinkage,
  type FacadeEntranceEvidencePack,
} from "../scripts/lib/facade-entrance-evidence";
import type { OsmElement, OsmGeoPoint } from "../scripts/lib/osm";
import { loadSourceRegistry } from "../scripts/lib/source-registry";
import { buildWorldSnapshot } from "../scripts/lib/world-build";

const origin = { lat: 38.03564, lon: -78.50339 };

function ring(cx: number, cz: number, r: number): OsmGeoPoint[] {
  return [
    { lat: cz, lon: cx },
    { lat: cz, lon: cx + r },
    { lat: cz + r, lon: cx + r },
    { lat: cz + r, lon: cx },
    { lat: cz, lon: cx },
  ];
}

function evidencePack(overrides: Partial<FacadeEntranceEvidencePack> = {}): FacadeEntranceEvidencePack {
  return {
    packVersion: 1,
    packId: "test-pack",
    title: "Test facade evidence",
    issuedAt: "2026-12-03T00:00:00Z",
    status: "active",
    curation: {
      lane: "test-lane",
      method: "synthetic unit-test evidence",
      extent: "one synthetic building",
      sourceIds: ["OPENSTREETMAP_OVERPASS_API"],
    },
    records: [
      {
        recordId: "test-record",
        target: { buildingId: "w60" },
        confidence: "medium",
        provenance: [
          {
            sourceId: "OPENSTREETMAP_OVERPASS_API",
            role: "synthetic target geometry",
            citation: "unit-test fixture",
          },
        ],
        primaryFacade: {
          facadeId: "front",
          centerLocal: [8.8, 0],
          classification: {
            opening: "curtain",
            groundFloor: "curtain",
            trim: "metal",
            roofline: "modern-band",
            entrance: "canopy",
          },
          rhythm: {
            floorPitch: 3.4,
            bayPitch: 4.2,
            windowWidth: 1.1,
            windowHeight: 1.4,
          },
        },
        facades: [
          {
            facadeId: "front",
            role: "primary",
            centerLocal: [8.8, 0],
            entrances: [
              {
                entranceId: "front-door",
                positionLocal: [8.8, 0],
                kind: "main",
                access: "yes",
                wheelchair: "limited",
                door: "hinged",
              },
            ],
          },
        ],
      },
    ],
    ...overrides,
  };
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

describe("facade/entrance evidence schema", () => {
  it("loads the committed bootstrap fixture, active Corner row, and McCormick dormitory pack, validates them, and links them to the source registry", async () => {
    const artifacts = await loadFacadeEntranceEvidencePacks();
    expect(artifacts.map((artifact) => artifact.artifactPath)).toEqual([
      "data/evidence/facade-entrance/corner-bootstrap.v1.json",
      "data/evidence/facade-entrance/corner-storefront-row.v1.json",
      "data/evidence/facade-entrance/mccormick-georgian-dorm.v1.json",
    ]);
    expect(artifacts).toHaveLength(3);
    expect(artifacts.map((artifact) => artifact.pack.status)).toEqual(["fixture", "active", "active"]);
    expect(artifacts.map((artifact) => artifact.pack.records.length)).toEqual([1, 3, 10]);

    const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
    const registry = await loadSourceRegistry();
    for (const artifact of artifacts) {
      expect(validateFacadeEntranceEvidencePack(artifact.pack)).toEqual([]);
      const validation = validateFacadeEntranceEvidenceAgainstWorld(artifact.pack, world);
      expect(validation.errors).toEqual([]);
      expect(validation.validatedRecordCount).toBe(artifact.pack.records.length);
      expect(validation.missingTargetCount).toBe(0);
      expect(validation.facadeJoinFailureCount).toBe(0);
      expect(validation.entranceJoinFailureCount).toBe(0);
      expect(validateFacadeEntranceEvidenceSourceLinkage(artifact.pack, registry, artifact.artifactPath)).toEqual([]);
    }
  });

  it("rejects unknown provenance sources, self-provenance, and artifacts missing from the registry", async () => {
    const registry = await loadSourceRegistry();
    const pack = evidencePack();
    pack.curation.sourceIds = ["MISSING_SOURCE"];
    pack.records[0]!.provenance[0]!.sourceId = "UVA_FACADE_ENTRANCE_EVIDENCE_V1";
    const errors = validateFacadeEntranceEvidenceSourceLinkage(pack, registry, "data/evidence/facade-entrance/not-registered.v1.json").join("\n");
    expect(errors).toContain("does not list evidence artifact");
    expect(errors).toContain("unknown source id MISSING_SOURCE");
    expect(errors).toContain("must not use its own registry id");
  });

  it("rejects unknown fields, unsupported vocabulary, implausible rhythm, and duplicate facade ids", () => {
    const malformed = clone(evidencePack()) as unknown as Record<string, unknown>;
    malformed["unexpected"] = true;
    const record = (malformed["records"] as Record<string, unknown>[])[0]!;
    const primary = record["primaryFacade"] as Record<string, unknown>;
    const rhythm = primary["rhythm"] as Record<string, unknown>;
    rhythm["bayPitch"] = 99;
    const classification = primary["classification"] as Record<string, unknown>;
    classification["opening"] = "castle-slits";
    const facades = record["facades"] as Record<string, unknown>[];
    facades.push({ ...facades[0] });

    const errors = validateFacadeEntranceEvidencePack(malformed).join("\n");
    expect(errors).toContain("unknown field unexpected");
    expect(errors).toContain("classification.opening");
    expect(errors).toContain("rhythm.bayPitch");
    expect(errors).toContain("duplicates another facade");
    expect(errors).toContain("exactly one primary facade");
  });

  it("requires primary evidence and rejects entrance positions outside the plausible local extent", () => {
    const malformed = clone(evidencePack());
    delete malformed.records[0]!.primaryFacade.classification;
    delete malformed.records[0]!.primaryFacade.rhythm;
    malformed.records[0]!.facades[0]!.entrances[0]!.positionLocal = [9999, 0];
    const errors = validateFacadeEntranceEvidencePack(malformed).join("\n");
    expect(errors).toContain("must carry classification and/or rhythm evidence");
    expect(errors).toContain("positionLocal");
  });
});

describe("OSM entrance metadata normalization and spatial joining", () => {
  it("normalizes useful controlled entrance tags without raw tag passthrough", () => {
    expect(normalizeEntranceTags({
      entrance: " Main ",
      access: "yes",
      wheelchair: "limited",
      door: "hinged",
      automatic_door: "yes",
      level: "0",
      ref: "A1",
      width: "1.2 m",
      description: "free text that must not ship",
      "entrance:type": "not-the-osm-key",
    })).toEqual({
      entrance: "main",
      access: "yes",
      wheelchair: "limited",
      door: "hinged",
      automatic_door: "yes",
      level: "0",
      ref: "A1",
      width_m: "1.2",
    });
    expect(normalizeEntranceTags({ entrance: "secondary" })).toEqual({ entrance: "secondary" });
    expect(normalizeEntranceTags({ entrance: "mystery", access: "sometimes" })).toEqual({});
  });

  it("measures facade edge distance, projection, orientation, and vertex ties deterministically", () => {
    const square = [[0, 0], [10, 0], [10, 10], [0, 10]] as const;
    const edge = nearestFacadeEdgePoint([5, -0.5], square);
    expect(edge).toMatchObject({ edgeIndex: 0, alongMeters: 5, distanceMeters: 0.5, outwardDistanceMeters: 0.5 });
    const vertex = nearestFacadeEdgePoint([0, 0], square);
    expect(vertex?.distanceMeters).toBe(0);
    expect(vertex?.tiedEdgeCount).toBeGreaterThan(1);
  });

  it("preserves normalized entrance tags and reports deterministic world-build join diagnostics", () => {
    const building: OsmElement = {
      type: "way",
      id: 70,
      geometry: ring(origin.lon, origin.lat, 0.0002),
      tags: { building: "university" },
    };
    const entrance: OsmElement = {
      type: "node",
      id: 71,
      lat: origin.lat,
      lon: origin.lon + 0.0001,
      tags: {
        entrance: "main",
        access: "yes",
        wheelchair: "limited",
        door: "hinged",
        automatic_door: "yes",
        level: "0",
        ref: "A1",
        width: "1.2 m",
        description: "drop me",
      },
    };
    const { world, report } = buildWorldSnapshot([building, entrance]);
    const point = world.points.find((candidate) => candidate.id === "n71");
    expect(point?.kind).toBe("entrance");
    expect(point?.tags).toEqual({
      entrance: "main",
      access: "yes",
      wheelchair: "limited",
      door: "hinged",
      automatic_door: "yes",
      level: "0",
      ref: "A1",
      width_m: "1.2",
    });
    expect(point?.tags).not.toHaveProperty("description");
    expect(report.entrances).toMatchObject({
      elementCount: 1,
      positionedCount: 1,
      observationsWithMetadata: 1,
      metadataFieldCount: 8,
      joinedCount: 1,
      unambiguousJoinedCount: 1,
      ambiguousJoinedCount: 0,
      unmatchedCount: 0,
      joinRate: 1,
      unambiguousJoinRate: 1,
    });
  });

  it("leaves entrances outside the facade tolerance unmatched", () => {
    const building: OsmElement = {
      type: "way",
      id: 72,
      geometry: ring(origin.lon, origin.lat, 0.0002),
      tags: { building: "university" },
    };
    const entrance: OsmElement = {
      type: "node",
      id: 73,
      lat: origin.lat + 0.0002,
      lon: origin.lon + 0.0005,
      tags: { entrance: "yes" },
    };
    const { report } = buildWorldSnapshot([building, entrance]);
    expect(report.entrances.positionedCount).toBe(1);
    expect(report.entrances.joinedCount).toBe(0);
    expect(report.entrances.unmatchedCount).toBe(1);
  });

  it("marks equidistant overlapping buildings as ambiguous while retaining a deterministic best candidate", () => {
    const { world } = buildWorldSnapshot([
      { type: "way", id: 74, geometry: ring(origin.lon, origin.lat, 0.0002), tags: { building: "university" } },
      { type: "way", id: 75, geometry: ring(origin.lon, origin.lat, 0.0002), tags: { building: "university" } },
    ]);
    const position = projectPoint(origin.lat, origin.lon + 0.0001, origin);
    const join = joinEntrancePositionToBuildings(position, world.buildings);
    expect(join?.candidateCount).toBe(2);
    expect(join?.ambiguousBuilding).toBe(true);
    expect(join?.buildingId).toBe("w74");
  });
});

describe("primary-facade evidence compilation", () => {
  it("compiles the active Corner storefront-row cohort while preserving fixture inactivity and exact OSM entrance joins", async () => {
    const artifacts = await loadFacadeEntranceEvidencePacks();
    const sourceWorld = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
    const world = clone(sourceWorld);
    const report = compileFacadeEntranceEvidence(world, artifacts.map((artifact) => artifact.pack));
    expect(report).toMatchObject({
      packCount: 3,
      activePackCount: 2,
      fixturePackCount: 1,
      archivedPackCount: 0,
      recordCount: 14,
      validatedRecordCount: 14,
      missingTargetCount: 0,
      facadeJoinFailureCount: 0,
      entranceJoinFailureCount: 0,
      compiledRecordCount: 13,
      compiledFieldCount: 61,
      skippedFixtureRecordCount: 1,
      skippedArchivedRecordCount: 0,
      skippedLowConfidenceRecordCount: 0,
    });
    expect(report.errors).toEqual([]);

    const active = artifacts.find((artifact) => artifact.pack.status === "active")!.pack;
    const cornerRecord = active.records.find((record) => record.target.buildingId === "w44528258")!;
    const entrance = cornerRecord.facades.flatMap((facade) => facade.entrances)[0]!;
    expect(entrance).toMatchObject({ kind: "yes", osmElementId: "n9416849331" });
    const osmEntrance = sourceWorld.points.find((point) => point.id === entrance.osmElementId);
    expect(osmEntrance).toMatchObject({ id: "n9416849331", kind: "entrance" });
    const entranceJoinDeltaMeters = osmEntrance
      ? Math.hypot(osmEntrance.position[0] - entrance.positionLocal[0], osmEntrance.position[1] - entrance.positionLocal[1])
      : Number.POSITIVE_INFINITY;
    expect(entranceJoinDeltaMeters).toBeLessThan(1e-9);
    expect(active.records.flatMap((record) => record.facades.flatMap((facade) => facade.entrances))).toHaveLength(1);

    const building = (id: string) => world.buildings.find((candidate) => candidate.id === id)?.architecture;
    expect(building("w44528258")).toMatchObject({
      opening: "punched",
      groundFloor: "arcade",
      trim: "painted-white",
      roofline: "cornice",
      entrance: "portico",
    });
    expect(building("w44528258")).not.toMatchObject({ opening: "storefront", groundFloor: "storefront", entrance: "storefront" });
    expect(building("w254297282")).toMatchObject({
      groundFloor: "storefront",
      roofline: "parapet",
    });
    expect(building("w254297282")).not.toHaveProperty("bayPitch");
    expect(building("w254297284")).toMatchObject({
      groundFloor: "storefront",
      roofline: "parapet",
      entrance: "recessed",
      bayPitch: 3.4,
    });
    for (const id of ["w44528258", "w254297282", "w254297284"]) {
      expect(((building(id)?.sourceFlags ?? 0) & ARCHITECTURE_SOURCE_ENTRANCE) !== 0).toBe(true);
    }
    expect(world.buildings.find((candidate) => candidate.id === "w44528258")).not.toHaveProperty("facades");
    expect(world.buildings.find((candidate) => candidate.id === "w44528258")).not.toHaveProperty("evidence");
  });

  function syntheticBuild(pack: FacadeEntranceEvidencePack, mutate?: (pack: FacadeEntranceEvidencePack) => void) {
    const building: OsmElement = {
      type: "way",
      id: 60,
      geometry: ring(origin.lon, origin.lat, 0.0002),
      tags: { building: "university" },
    };
    const center = projectPoint(origin.lat, origin.lon + 0.0001, origin);
    const localPack = clone(pack);
    localPack.records[0]!.primaryFacade.centerLocal = center;
    localPack.records[0]!.facades[0]!.centerLocal = center;
    localPack.records[0]!.facades[0]!.entrances[0]!.positionLocal = center;
    mutate?.(localPack);
    return buildWorldSnapshot([building], { facadeEntranceEvidence: [localPack] });
  }

  it("compiles only primary-facade classification and rhythm into existing architecture scalars", () => {
    const { world, report } = syntheticBuild(evidencePack());
    const building = world.buildings.find((candidate) => candidate.id === "w60");
    expect(building?.architecture).toMatchObject({
      opening: "curtain",
      groundFloor: "curtain",
      trim: "metal",
      roofline: "modern-band",
      entrance: "canopy",
      floorPitch: 3.4,
      bayPitch: 4.2,
      windowWidth: 1.1,
      windowHeight: 1.4,
    });
    expect(((building?.architecture?.sourceFlags ?? 0) & ARCHITECTURE_SOURCE_ENTRANCE) !== 0).toBe(true);
    expect(building).not.toHaveProperty("facades");
    expect(building).not.toHaveProperty("evidence");
    expect(report.facadeEntranceEvidence).toMatchObject({
      packCount: 1,
      activePackCount: 1,
      recordCount: 1,
      validatedRecordCount: 1,
      compiledRecordCount: 1,
      compiledFieldCount: 9,
      missingTargetCount: 0,
      facadeJoinFailureCount: 0,
      entranceJoinFailureCount: 0,
    });
    expect(report.facadeEntranceEvidence.errors).toEqual([]);
  });

  it("validates but never compiles fixture or low-confidence records", () => {
    const fixture = syntheticBuild(evidencePack({ status: "fixture" }));
    const fixtureArchitecture = fixture.world.buildings[0]?.architecture;
    expect(fixtureArchitecture?.opening).not.toBe("curtain");
    expect(fixture.report.facadeEntranceEvidence.skippedFixtureRecordCount).toBe(1);
    expect(fixture.report.facadeEntranceEvidence.compiledRecordCount).toBe(0);

    const low = evidencePack();
    low.records[0]!.confidence = "low";
    const lowBuild = syntheticBuild(low);
    expect(lowBuild.world.buildings[0]?.architecture?.opening).not.toBe("curtain");
    expect(lowBuild.report.facadeEntranceEvidence.skippedLowConfidenceRecordCount).toBe(1);
    expect(lowBuild.report.facadeEntranceEvidence.compiledRecordCount).toBe(0);
  });

  it("reports missing targets and facade/entrance join failures without compiling invalid records", () => {
    const missing = evidencePack();
    missing.records[0]!.target.buildingId = "w999999";
    const missingResult = compileFacadeEntranceEvidence(JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot, [missing]);
    expect(missingResult.missingTargetCount).toBe(1);
    expect(missingResult.compiledRecordCount).toBe(0);
    expect(missingResult.errors.join("\n")).toContain("not present");

    const badJoin = evidencePack();
    const badResult = syntheticBuild(badJoin, (pack) => {
      pack.records[0]!.facades[0]!.entrances[0]!.positionLocal = [1000, 1000];
    });
    expect(badResult.report.facadeEntranceEvidence.entranceJoinFailureCount).toBe(1);
    expect(badResult.report.facadeEntranceEvidence.compiledRecordCount).toBe(0);
  });
});
