import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createCollisionSystem } from "../src/game/world/collision";
import { createPlaceIndex } from "../src/game/world/place-index";
import {
  classifyPlacePresentation,
  isUserFacingLandmark,
} from "../src/game/world/place-presentation";
import { createTeleportPlanner } from "../src/game/world/teleport";
import { mapViewHeight } from "../src/ui/map-atlas";
import { getWorldMapModel, type MapFeature } from "../src/ui/mapGeometry";
import { collectMapLabels } from "../src/ui/mapLabels";
import type { WorldSnapshot } from "../src/types/world";

const productionWorld = worldJson as unknown as WorldSnapshot;

function namedIndex(world: WorldSnapshot, name: string): number {
  world.names.push(name);
  return world.names.length - 1;
}

function smallWorld(): WorldSnapshot {
  const world = emptyWorldSnapshot();
  world.bounds = { minX: -180, minZ: -180, maxX: 180, maxZ: 180 };
  return world;
}

function featureCenter(feature: MapFeature): { x: number; y: number } {
  return {
    x: (feature.bbox.minX + feature.bbox.maxX) / 2,
    y: (feature.bbox.minY + feature.bbox.maxY) / 2,
  };
}

function labelFeature(id: string, kind: string, overrides: Partial<MapFeature>): MapFeature {
  return {
    id,
    kind,
    detail: "",
    overview: "",
    bbox: { minX: -10, minY: -10, maxX: 10, maxY: 10 },
    labelX: 0,
    labelY: 0,
    ...overrides,
  };
}

describe("place presentation classification", () => {
  it("distinguishes landmarks, academic and residential buildings, service structures, roads, paths, and areas", () => {
    expect(classifyPlacePresentation({ feature: "landmark", name: "Rotunda", classification: "core" })).toMatchObject({
      category: "major-landmark",
      prominence: "major",
      destination: true,
    });
    expect(classifyPlacePresentation({ feature: "building", name: "Example Hall", classification: "academic" })).toMatchObject({
      category: "academic-building",
      prominence: "ordinary",
      banner: true,
    });
    expect(classifyPlacePresentation({ feature: "building", name: "Example Dorm", classification: "residential" })).toMatchObject({
      category: "residence-building",
      importance: 1,
      banner: false,
    });
    expect(classifyPlacePresentation({ feature: "building", name: "South Garage", classification: "parking" })).toMatchObject({
      category: "service-structure",
      prominence: "minor",
      mapLabel: "contextual",
      userFacing: true,
    });
    expect(classifyPlacePresentation({ feature: "road", name: "McCormick Road", classification: "road" }).category).toBe("road");
    expect(classifyPlacePresentation({ feature: "path", name: "Poe Alley", classification: "path" }).category).toBe("path");
    expect(classifyPlacePresentation({ feature: "area", name: "The Lawn", classification: "grass" })).toMatchObject({
      category: "area",
      importance: 2,
    });
  });

  it("treats portal/passage names as low-confidence architectural features instead of destinations", () => {
    for (const name of ["Smith Portal", "Davis Portal", "Mallet Portal"]) {
      expect(classifyPlacePresentation({ feature: "building", name, classification: "academic" })).toMatchObject({
        category: "passageway",
        confidence: "low-confidence-osm",
        prominence: "suppressed",
        userFacing: false,
        mapLabel: "suppressed",
        banner: false,
        destination: false,
      });
    }
    const smith = classifyPlacePresentation({ feature: "building", name: "Smith Portal", classification: "academic" });
    expect(smith.inspectionNote).toMatch(/OSM/);
    expect(smith.inspectionNote).toMatch(/passageway|architectural-feature/);
  });

  it("suppresses hard utility names and numeric or placeholder names", () => {
    for (const [name, kind] of [
      ["South Chiller Plant", "service"],
      ["Telephone Exchange", "other"],
      ["Coal Unloading Facility", "service"],
      ["University Press Warehouse", "academic"],
    ] as const) {
      expect(classifyPlacePresentation({ feature: "building", name, classification: kind })).toMatchObject({
        category: "service-structure",
        userFacing: false,
        mapLabel: "suppressed",
      });
    }
    for (const name of ["114", "1515", "unknown", "yes", "L7 Permit", "Commuter Permit"]) {
      expect(classifyPlacePresentation({ feature: "building", name, classification: "academic" })).toMatchObject({
        category: "weak-name",
        userFacing: false,
      });
    }
  });
});

describe("user-facing portal suppression", () => {
  it("keeps factual portal names in world data while removing them from current-place resolution", () => {
    expect(productionWorld.names).toContain("Smith Portal");
    expect(productionWorld.names).toContain("Davis Portal");
    expect(productionWorld.names).toContain("Mallet Portal");

    const index = createPlaceIndex(productionWorld);
    for (const name of ["Smith Portal", "Davis Portal", "Mallet Portal"]) {
      const building = productionWorld.buildings.find((candidate) =>
        candidate.nameIndex !== undefined && productionWorld.names[candidate.nameIndex] === name,
      );
      expect(building, name).toBeDefined();
      if (!building) continue;
      const xs = building.footprint.map(([x]) => x);
      const zs = building.footprint.map(([, z]) => z);
      const x = (Math.min(...xs) + Math.max(...xs)) / 2;
      const z = (Math.min(...zs) + Math.max(...zs)) / 2;
      const result = index.resolve(x, z);
      expect(result?.id, name).not.toBe(building.id);
      expect(result?.name ?? "", name).not.toMatch(/\bportal\b/i);
    }
  });

  it("does not emit portal building labels even at close map zoom", () => {
    const model = getWorldMapModel(productionWorld);
    const viewport = { width: 756, height: 620 };
    for (const name of ["Smith Portal", "Davis Portal", "Mallet Portal"]) {
      const building = model.buildings.find((candidate) => candidate.name === name);
      expect(building, name).toBeDefined();
      if (!building) continue;
      const center = featureCenter(building);
      const view = { x: center.x - 250, y: center.y - 170, w: 500 };
      const labels = collectMapLabels(model, view, mapViewHeight(view, viewport), viewport);
      expect(labels.some((label) => /\bportal\b/i.test(label.text)), name).toBe(false);
    }
  });

  it("filters passageway landmarks out of map landmark presentation and teleport planning", () => {
    const world = smallWorld();
    world.landmarks.push(
      {
        id: "example-hall",
        name: "Example Hall",
        position: [0, 0],
        radius: 12,
        category: "academic",
        description: "Synthetic user-facing landmark",
      },
      {
        id: "smith-portal",
        name: "Smith Portal",
        position: [30, 0],
        radius: 12,
        category: "academic",
        description: "Synthetic low-confidence passage",
      },
    );

    expect(isUserFacingLandmark(world.landmarks[0]!)).toBe(true);
    expect(isUserFacingLandmark(world.landmarks[1]!)).toBe(false);
    expect(getWorldMapModel(world).landmarks.map((landmark) => landmark.id)).toEqual(["example-hall"]);

    const planner = createTeleportPlanner(world, createCollisionSystem(world));
    expect(planner.destinationFor("example-hall", 0)).not.toBeNull();
    expect(planner.destinationFor("smith-portal", 0)).toBeNull();
  });
});

describe("place ordering", () => {
  it("does not let a broad area mask a containing high-importance landmark", () => {
    const world = smallWorld();
    world.areas.push({
      id: "area-district",
      outline: [[-125, -125], [125, -125], [125, 125], [-125, 125]],
      kind: "grass",
      nameIndex: namedIndex(world, "Historic District"),
    });
    world.landmarks.push({
      id: "important-green",
      name: "Important Green",
      position: [0, 0],
      radius: 150,
      category: "core",
      description: "Synthetic major landmark",
    });

    expect(createPlaceIndex(world).resolve(30, 30)).toMatchObject({
      id: "landmark:important-green",
      name: "Important Green",
      contained: true,
    });
  });

  it("does not let a broad area mask a nearby academic building", () => {
    const world = smallWorld();
    world.areas.push({
      id: "area-district",
      outline: [[-125, -125], [125, -125], [125, 125], [-125, 125]],
      kind: "grass",
      nameIndex: namedIndex(world, "Historic District"),
    });
    world.buildings.push({
      id: "building-hall",
      footprint: [[110, -20], [150, -20], [150, 20], [110, 20]],
      height: 8,
      kind: "academic",
      roof: "flat",
      material: "brick",
      nameIndex: namedIndex(world, "Example Hall"),
    });

    expect(createPlaceIndex(world).resolve(105, 0)).toMatchObject({
      id: "building-hall",
      name: "Example Hall",
      contained: false,
    });
  });

  it("prioritizes a detailed building label over a broad area label at close zoom", () => {
    const model = {
      bounds: { minX: -500, minY: -400, maxX: 500, maxY: 400 },
      focusBounds: { minX: -500, minY: -400, maxX: 500, maxY: 400 },
      aspect: 0.8,
      home: { x: -500, y: -400, w: 1000 },
      areas: [labelFeature("area-district", "grass", { name: "Historic District", area: 40000 })],
      lines: [],
      buildings: [labelFeature("building-hall", "academic", { name: "Example Hall", area: 1600 })],
      landmarks: [],
      overview: { areas: {}, lines: {}, buildings: "" },
    };
    const viewport = { width: 500, height: 400 };
    const view = { x: -500, y: -400, w: 1000 };
    const labels = collectMapLabels(model, view, mapViewHeight(view, viewport), viewport);

    expect(labels.some((label) => label.text === "Example Hall")).toBe(true);
    expect(labels.some((label) => label.text === "Historic District")).toBe(false);
  });
});
