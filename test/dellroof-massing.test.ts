import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { WorldBuilding } from "../src/types/world";
import { ChunkBuilder } from "../src/game/world/chunks";
import { pushBuilding } from "../src/game/world/buildings";
import { createSink } from "../src/game/render/merge";
import { ROOF_SLATE } from "../src/game/materials/palette";
import { ensureCCW, signedArea } from "../src/game/world/geo";
import { createTerrainSampler, measureTerrainPad } from "../src/game/world/terrain-sampler";
import {
  dellFacadeTopProfiles,
  dellMeasuredRoofPolygons,
  dellNominalWallplateLocalY,
  dellOuterOriginElevationMeters,
  isDellMeasuredRoofBuilding,
  pushDellMeasuredRoof,
} from "../src/game/world/dellroof-massing";
import { DELL_TWO_PLANE_ROOF_DATA } from "../src/game/world/dellroof-data";

interface WorldJsonBuilding {
  id: string;
  footprint: [number, number][];
  height: number;
  kind: string;
  roof: string;
  material: string;
  holes?: [number, number][][];
}

const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as {
  buildings: WorldJsonBuilding[];
  terrain: Parameters<typeof createTerrainSampler>[0];
};
const terrain = createTerrainSampler(world.terrain);

// Independent contract centroid rows used only for deterministic validation;
// production runtime consumes the plane coefficients above and does not need
// these audit coordinates.
const CONTRACT_PLANE_CENTROIDS = {
  w44528331: [
    { localXZ: [-578.557372500098, 86.901231221085], zNavd88: 173.615815 },
    { localXZ: [-579.833283622311, 92.678746554471], zNavd88: 173.651529 },
  ],
  w44528219: [
    { localXZ: [-569.009839246189, 67.430551863462], zNavd88: 173.334096 },
    { localXZ: [-571.96756781765, 72.409499636501], zNavd88: 173.300299 },
  ],
} as const;

function building(id: string): WorldJsonBuilding {
  const record = world.buildings.find((candidate) => candidate.id === id);
  if (!record) throw new Error(`Missing packed building ${id}`);
  return record;
}

function emitIsolated(record: WorldJsonBuilding) {
  const chunks = new ChunkBuilder();
  pushBuilding(chunks, record as unknown as WorldBuilding, undefined, terrain);
  let triangles = 0;
  let solidTriangles = 0;
  let glazingTriangles = 0;
  for (const chunk of chunks.snapshotSinks()) {
    triangles += chunk.sink.triangleCount;
    if (chunk.slot === "solid") solidTriangles += chunk.sink.triangleCount;
    if (chunk.slot === "window") glazingTriangles += chunk.sink.triangleCount;
  }
  return { chunks, triangles, solidTriangles, glazingTriangles };
}

function ringArea(ring: readonly (readonly [number, number])[]): number {
  return Math.abs(signedArea(ring.map(([x, z]): [number, number] => [x, z])));
}

function profileYAt(profile: readonly { s: number; y: number }[], s: number): number {
  if (s <= profile[0]!.s) return profile[0]!.y;
  for (let index = 0; index + 1 < profile.length; index += 1) {
    const a = profile[index]!;
    const b = profile[index + 1]!;
    if (s <= b.s + 1e-8) {
      const t = (s - a.s) / Math.max(1e-9, b.s - a.s);
      return a.y * (1 - t) + b.y * t;
    }
  }
  return profile[profile.length - 1]!.y;
}

function triangleNormal(sink: ReturnType<typeof createSink>, triangle: number): [number, number, number] {
  const offset = triangle * 9;
  return [sink.normals[offset]!, sink.normals[offset + 1]!, sink.normals[offset + 2]!];
}

describe("R5DELLROOF1 measured Dell two-plane evidence scope", () => {
  it("owns exactly Dell 1+2 and no scalar-cohort or neighboring negative control", () => {
    expect(isDellMeasuredRoofBuilding("w44528331")).toBe(true);
    expect(isDellMeasuredRoofBuilding("w44528219")).toBe(true);
    for (const id of ["w338429400", "w44528165", "w44528287", "w44528308", "w44528604", "w44528404", "w44528527"]) {
      expect(isDellMeasuredRoofBuilding(id)).toBe(false);
    }
  });

  it("keeps the unchanged packed tapered shell vertices and evidence quality rows", () => {
    const dell1 = building("w44528331");
    const dell2 = building("w44528219");
    expect(dell1.footprint).toHaveLength(5);
    expect(dell2.footprint).toHaveLength(6);
    expect(dell1.roof).toBe("hipped");
    expect(dell2.roof).toBe("hipped");
    expect(dell1.height).toBeCloseTo(9.8, 8);
    expect(dell2.height).toBeCloseTo(10.2, 8);
    expect(DELL_TWO_PLANE_ROOF_DATA.w44528331.twoPlaneOwnershipShare).toBe(0.9989);
    expect(DELL_TWO_PLANE_ROOF_DATA.w44528219.twoPlaneOwnershipShare).toBe(0.9996);
    expect(DELL_TWO_PLANE_ROOF_DATA.w44528331.planes.map((plane) => plane.tiltDegrees)).toEqual([18.488, 18.496]);
    expect(DELL_TWO_PLANE_ROOF_DATA.w44528219.planes.map((plane) => plane.tiltDegrees)).toEqual([18.475, 18.363]);
  });
});

describe("R5DELLROOF1 measured two-plane geometry", () => {
  for (const id of ["w44528331", "w44528219"] as const) {
    it(`${id} clips exactly two full-shell planes with a zero-step ridge`, () => {
      const record = building(id);
      const ring = ensureCCW(record.footprint).map(([x, z]): [number, number] => [x, z]);
      const polygons = dellMeasuredRoofPolygons(id, ring);
      expect(polygons).toHaveLength(2);
      expect(polygons[0]!.shell).toHaveLength(record.footprint.length);
      expect(polygons[1]!.shell.length).toBeGreaterThanOrEqual(4);
      const shellArea = ringArea(ring);
      const coveredArea = polygons.reduce((sum, polygon) => sum + ringArea(polygon.shell.map(([x, z]): [number, number] => [x, z])), 0);
      expect(coveredArea / shellArea).toBeGreaterThan(0.99999);
      expect(coveredArea / shellArea).toBeLessThan(1.00001);

      const shared: { x: number; z: number; z0: number; z1: number }[] = [];
      for (let ia = 0; ia < polygons[0]!.shell.length; ia += 1) {
        for (let ib = 0; ib < polygons[1]!.shell.length; ib += 1) {
          const a = polygons[0]!.shell[ia]!;
          const b = polygons[1]!.shell[ib]!;
          if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-7) {
            shared.push({ x: a[0], z: a[1], z0: polygons[0]!.shellZNavd88[ia]!, z1: polygons[1]!.shellZNavd88[ib]! });
          }
        }
      }
      expect(shared).toHaveLength(2);
      for (const point of shared) expect(Math.abs(point.z0 - point.z1)).toBeLessThan(1e-8);
      shared.sort((a, b) => a.x - b.x);
      const evidence = DELL_TWO_PLANE_ROOF_DATA[id];
      for (let endpoint = 0; endpoint < 2; endpoint += 1) {
        const expectedXy = evidence.ridgeEvidenceEndpointsLocalXZ[endpoint]!;
        const actual = shared[endpoint]!;
        expect(Math.hypot(actual.x - expectedXy[0], actual.z - expectedXy[1])).toBeLessThanOrEqual(0.15);
        expect(Math.abs(actual.z0 - evidence.ridgeEvidenceEndpointZNavd88[endpoint]!)).toBeLessThanOrEqual(0.1);
      }
    });

    it(`${id} emits rendered plane triangles matching measured orientation and height`, () => {
      const record = building(id);
      const ring = ensureCCW(record.footprint).map(([x, z]): [number, number] => [x, z]);
      const pad = measureTerrainPad(terrain, record.footprint);
      const sink = createSink();
      const emitted = pushDellMeasuredRoof(sink, id, ring, pad.base, terrain, ROOF_SLATE);
      const expectedSurfaceTriangles = id === "w44528331" ? 5 : 6;
      expect(emitted.triangles).toBe(expectedSurfaceTriangles);
      expect(sink.triangleCount).toBe(expectedSurfaceTriangles);
      const datum = dellOuterOriginElevationMeters(terrain) + pad.base;
      const evidence = DELL_TWO_PLANE_ROOF_DATA[id];
      const starts = [0, emitted.plane0Triangles];
      for (const planeId of [0, 1] as const) {
        const normal = triangleNormal(sink, starts[planeId]!);
        const plane = evidence.planes[planeId]!;
        const expectedLength = Math.hypot(plane.dzPerLocalX, 1, plane.dzPerLocalZ);
        const expected = [-plane.dzPerLocalX / expectedLength, 1 / expectedLength, -plane.dzPerLocalZ / expectedLength];
        const dot = Math.max(-1, Math.min(1, normal[0] * expected[0]! + normal[1] * expected[1]! + normal[2] * expected[2]!));
        expect(Math.acos(dot) * 180 / Math.PI).toBeLessThanOrEqual(0.1);
        expect(normal[1]).toBeGreaterThan(0);
        const offsetIndex = starts[planeId]! * 9;
        const x = sink.positions[offsetIndex]!;
        const yNavd88 = sink.positions[offsetIndex + 1]! + datum;
        const z = sink.positions[offsetIndex + 2]!;
        const planeOffset = normal[0] * x + normal[1] * yNavd88 + normal[2] * z;
        const [referenceX, referenceZ] = evidence.referenceLocalXZ;
        const zAtReference = (planeOffset - normal[0] * referenceX - normal[2] * referenceZ) / normal[1];
        expect(Math.abs(zAtReference - plane.z0AtReferenceNavd88)).toBeLessThanOrEqual(0.08);
        const centroidRow = CONTRACT_PLANE_CENTROIDS[id][planeId]!;
        const [centroidX, centroidZ] = centroidRow.localXZ;
        const centroidNavd88 = plane.z0AtReferenceNavd88
          + plane.dzPerLocalX * (centroidX - referenceX)
          + plane.dzPerLocalZ * (centroidZ - referenceZ);
        expect(Math.abs(centroidNavd88 - centroidRow.zNavd88)).toBeLessThanOrEqual(0.08);
      }
    });

    it(`${id} reproduces exact long-eave heights and triangular end-wall termination profiles`, () => {
      const record = building(id);
      const ring = ensureCCW(record.footprint).map(([x, z]): [number, number] => [x, z]);
      const pad = measureTerrainPad(terrain, record.footprint);
      const datum = dellOuterOriginElevationMeters(terrain) + pad.base;
      const profiles = dellFacadeTopProfiles(id, ring, pad.base, terrain);
      expect(profiles).toHaveLength(record.footprint.length);
      const gableEdges = id === "w44528331" ? [1, 3] : [0, 2];
      for (let edgeIndex = 0; edgeIndex < profiles.length; edgeIndex += 1) {
        expect(profiles[edgeIndex]).toHaveLength(gableEdges.includes(edgeIndex) ? 3 : 2);
      }
      for (const eave of DELL_TWO_PLANE_ROOF_DATA[id].longEaves) {
        const profile = profiles[eave.edgeIndex]!;
        const length = profile[profile.length - 1]!.s;
        const actual = [profileYAt(profile, 0) + datum, profileYAt(profile, length / 2) + datum, profileYAt(profile, length) + datum];
        for (let index = 0; index < 3; index += 1) {
          expect(Math.abs(actual[index]! - eave.exactPlaneZAtStartMidEndM[index]!)).toBeLessThanOrEqual(0.1);
        }
      }
      const nominal = dellNominalWallplateLocalY(id, pad.base, terrain);
      expect(nominal).toBeGreaterThan(3.9);
      expect(nominal).toBeLessThan(4.0);
    });
  }
});

describe("R5DELLROOF1 production shell emission and negative controls", () => {
  it("replaces false hip topology with fewer isolated triangles and no extra resource-owning chunk", () => {
    const dell1 = emitIsolated(building("w44528331"));
    const dell2 = emitIsolated(building("w44528219"));
    // Literal clean-main isolated censuses were Dell1 68/66/2 and Dell2 80/78/2.
    // The measured replacement removes straight-skeleton hip/end topology and
    // false high-wall detail while adding only exact two-plane/gable geometry.
    expect(dell1).toMatchObject({ triangles: 61, solidTriangles: 59, glazingTriangles: 2 });
    expect(dell2).toMatchObject({ triangles: 78, solidTriangles: 76, glazingTriangles: 2 });
    expect(dell1.triangles - 68).toBeLessThanOrEqual(0);
    expect(dell2.triangles - 80).toBeLessThanOrEqual(0);
    for (const result of [dell1, dell2]) {
      expect(result.chunks.snapshotSinks().map((chunk) => chunk.slot).sort()).toEqual(["solid", "window"]);
    }
  });

  it("leaves exact neighboring/scoped negative-control censuses unchanged", () => {
    const expected = new Map([
      ["w338429400", { triangles: 194, solidTriangles: 192, glazingTriangles: 2 }],
      ["w44528165", { triangles: 405, solidTriangles: 403, glazingTriangles: 2 }],
      ["w44528287", { triangles: 204, solidTriangles: 202, glazingTriangles: 2 }],
      ["w44528308", { triangles: 134, solidTriangles: 132, glazingTriangles: 2 }],
      ["w44528604", { triangles: 220, solidTriangles: 218, glazingTriangles: 2 }],
      ["w44528404", { triangles: 787, solidTriangles: 785, glazingTriangles: 2 }],
    ]);
    for (const [id, census] of expected) {
      expect(emitIsolated(building(id))).toMatchObject(census);
    }
  });
});
