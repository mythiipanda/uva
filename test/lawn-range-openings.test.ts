import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { BRICK } from "../src/game/materials/palette";
import { createWorldMaterials } from "../src/game/render/materials";
import { colorRGB } from "../src/game/render/merge";
import { axisCoords, lawnAxis } from "../src/game/world/lawn";
import { buildLawnSection, sampleLongitudinalCenterline } from "../src/game/world/lawn-section";
import { buildLandmarks } from "../src/game/world/landmarks";
import { LAWN_COLONNADE_OPENING_MODEL, colonnadeUpperConstructionIntervals, scanLawnColonnadeOpeningRhythm } from "../src/game/world/landmarks/lawn";
import {
  LAWN_RANGE_CHIMNEY_TOTAL_CENSUS,
  LAWN_RANGE_DOOR_EVIDENCE_ENTRIES,
  LAWN_RANGE_DOOR_TOTAL_CENSUS,
  LAWN_RANGE_MASSING_EVIDENCE_ENTRIES,
  lawnRangeDoorMassingPlaneForBuilding,
} from "../src/game/world/lawn-range-evidence";
import { ChunkBuilder } from "../src/game/world/chunks";
import { buildTerrain } from "../src/game/world/terrain";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const terrain = createTerrainSampler(world.terrain);
const targetIds = [
  "w339379991",
  "w339379993",
  "w339379992",
  "w339379990",
  "w339377833",
  "w339377834",
  "w339377828",
  "w339377830",
] as const;


function chromaticColorMatches(actual: THREE.BufferAttribute, index: number, hex: number): boolean {
  const [red, green, blue] = colorRGB(hex);
  const targetSum = red + green + blue;
  const ar = actual.getX(index);
  const ag = actual.getY(index);
  const ab = actual.getZ(index);
  const sum = ar + ag + ab;
  return sum > 1e-5
    && Math.abs(ar / sum - red / targetSum) < 0.0001
    && Math.abs(ag / sum - green / targetSum) < 0.0001
    && Math.abs(ab / sum - blue / targetSum) < 0.0001;
}


function chromaticColorArrayMatches(colors: readonly number[], offset: number, hex: number): boolean {
  const [red, green, blue] = colorRGB(hex);
  const targetSum = red + green + blue;
  const ar = colors[offset]!;
  const ag = colors[offset + 1]!;
  const ab = colors[offset + 2]!;
  const sum = ar + ag + ab;
  return sum > 1e-5
    && Math.abs(ar / sum - red / targetSum) < 0.0001
    && Math.abs(ag / sum - green / targetSum) < 0.0001
    && Math.abs(ab / sum - blue / targetSum) < 0.0001;
}

interface EmittedRectangle {
  centerT: number;
  centerL: number;
  widthMeters: number;
  heightMeters: number;
  minY: number;
  maxY: number;
}

interface EmittedColonnadeGeometry {
  leafQuads: { centerT: number; centerL: number; widthMeters: number; minY: number; maxY: number; triangleCount: number }[];
  panelTriangles: number;
  joineryTriangles: number;
  legacyShadowTriangles: number;
  panelRectangles: EmittedRectangle[];
  joineryRectangles: EmittedRectangle[];
  casingTrianglesPerLeaf: number[];
  minimumLeafClearanceMeters: number;
  minimumCasingClearanceMeters: number;
  rearWallSegments: { side: number; minT: number; maxT: number; centerL: number; heightMeters: number }[];
}

function emittedColonnadeDoorGeometry(): EmittedColonnadeGeometry {
  const axis = lawnAxis(world);
  if (!axis) throw new Error("Lawn axis required");
  const materials = createWorldMaterials();
  const result = buildLandmarks(world, materials);
  const lawn = result.group.getObjectByName("landmark-the-lawn");
  if (!lawn) throw new Error("Lawn landmark required");
  type TriangleRow = { centerT: number; centerL: number; minU: number; maxU: number; minY: number; maxY: number; vertices: { t: number; l: number }[] };
  const leafTriangles: TriangleRow[] = [];
  const panelTriangles: TriangleRow[] = [];
  const joineryTriangles: TriangleRow[] = [];
  const legacyShadowTriangles: TriangleRow[] = [];
  const trimTriangles: TriangleRow[] = [];
  const rearWallSegments: { side: number; minT: number; maxT: number; centerL: number; heightMeters: number; key: string }[] = [];
  lawn.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const positions = child.geometry.getAttribute("position");
    const colors = child.geometry.getAttribute("color");
    const triangleCornerCount = child.geometry.index?.count ?? positions.count;
    for (let corner = 0; corner + 2 < triangleCornerCount; corner += 3) {
      const vertexIndexes = [0, 1, 2].map((offset) => child.geometry.index ? child.geometry.index.getX(corner + offset) : corner + offset);
      const vertices = vertexIndexes.map((vertexIndex) => {
        const x = positions.getX(vertexIndex);
        const z = positions.getZ(vertexIndex);
        const coord = axisCoords(axis, x, z);
        return { x, z, y: positions.getY(vertexIndex), t: coord.t, l: coord.l, u: coord.t };
      });
      const centerT = vertices.reduce((total, vertex) => total + vertex.t, 0) / 3;
      const centerL = vertices.reduce((total, vertex) => total + vertex.l, 0) / 3;
      const row = {
        centerT,
        centerL,
        minU: Math.min(...vertices.map((vertex) => vertex.u)),
        maxU: Math.max(...vertices.map((vertex) => vertex.u)),
        minY: Math.min(...vertices.map((vertex) => vertex.y)),
        maxY: Math.max(...vertices.map((vertex) => vertex.y)),
        vertices: vertices.map((vertex) => ({ t: vertex.t, l: vertex.l })),
      };
      if (vertexIndexes.every((vertexIndex) => chromaticColorMatches(colors, vertexIndex, LAWN_COLONNADE_OPENING_MODEL.doorHex))) leafTriangles.push(row);
      if (vertexIndexes.every((vertexIndex) => chromaticColorMatches(colors, vertexIndex, 0xcfc3ae))) panelTriangles.push(row);
      if (vertexIndexes.every((vertexIndex) => chromaticColorMatches(colors, vertexIndex, 0xf5edde))) joineryTriangles.push(row);
      if (vertexIndexes.every((vertexIndex) => chromaticColorMatches(colors, vertexIndex, 0x6b6458))) legacyShadowTriangles.push(row);
      if (vertexIndexes.every((vertexIndex) => chromaticColorMatches(colors, vertexIndex, 0xf7f2e6))) trimTriangles.push(row);
      if (vertexIndexes.every((vertexIndex) => chromaticColorMatches(colors, vertexIndex, BRICK))) {
        const heightMeters = row.maxY - row.minY;
        const minT = Math.min(...vertices.map((vertex) => vertex.t));
        const maxT = Math.max(...vertices.map((vertex) => vertex.t));
        if (heightMeters > 2.2 && Math.abs(centerL) > 31.5 && Math.abs(centerL) < 34.5 && minT >= 11.5 && maxT <= 198.5) {
          rearWallSegments.push({
            side: Math.sign(centerL),
            minT,
            maxT,
            centerL,
            heightMeters,
            key: `${Math.sign(centerL)}:${minT.toFixed(2)}:${maxT.toFixed(2)}`,
          });
        }
      }
    }
  });
  materials.dispose();
  if (leafTriangles.length % 2 !== 0) throw new Error(`unpaired emitted leaf triangle count ${leafTriangles.length}`);
  const leafQuads: EmittedColonnadeGeometry["leafQuads"] = [];
  for (let index = 0; index < leafTriangles.length; index += 2) {
    const pair = leafTriangles.slice(index, index + 2);
    leafQuads.push({
      centerT: pair.reduce((total, triangle) => total + triangle.centerT, 0) / 2,
      centerL: pair.reduce((total, triangle) => total + triangle.centerL, 0) / 2,
      widthMeters: Math.max(...pair.map((triangle) => triangle.maxU)) - Math.min(...pair.map((triangle) => triangle.minU)),
      minY: Math.min(...pair.map((triangle) => triangle.minY)),
      maxY: Math.max(...pair.map((triangle) => triangle.maxY)),
      triangleCount: pair.length,
    });
  }
  const pairRectangles = (triangles: TriangleRow[], label: string): EmittedRectangle[] => {
    if (triangles.length % 2 !== 0) throw new Error(`unpaired emitted ${label} triangle count ${triangles.length}`);
    const rectangles: EmittedRectangle[] = [];
    for (let index = 0; index < triangles.length; index += 2) {
      const pair = triangles.slice(index, index + 2);
      rectangles.push({
        centerT: pair.reduce((total, triangle) => total + triangle.centerT, 0) / 2,
        centerL: pair.reduce((total, triangle) => total + triangle.centerL, 0) / 2,
        widthMeters: Math.max(...pair.map((triangle) => triangle.maxU)) - Math.min(...pair.map((triangle) => triangle.minU)),
        heightMeters: Math.max(...pair.map((triangle) => triangle.maxY)) - Math.min(...pair.map((triangle) => triangle.minY)),
        minY: Math.min(...pair.map((triangle) => triangle.minY)),
        maxY: Math.max(...pair.map((triangle) => triangle.maxY)),
      });
    }
    return rectangles;
  };
  const panelRectangles = pairRectangles(panelTriangles, "panel-field");
  const joineryRectangles = pairRectangles(joineryTriangles, "painted-joinery");
  const casingTrianglesPerLeaf = leafQuads.map((leaf) => trimTriangles.filter((triangle) => (
    Math.abs(triangle.centerT - leaf.centerT) < 0.72
    && Math.abs(triangle.centerL - leaf.centerL) < 0.35
    && triangle.minY > -0.02
    && triangle.maxY < 2.45
  )).length);
  // Actual emitted-rectangle plane clearance evidence. The deepest casing
  // arris is 34mm walkward of the backing plane and the leaf is 58mm walkward;
  // every vertex must remain on the walk side of both candidate occluding
  // planes across its full width. Plane evaluation is chainage-exact rather
  // than a uniform visual offset.
  const section = buildLawnSection(world);
  const rearStations = new Map<number, readonly { t: number; l: number }[]>();
  for (const side of [-1, 1] as const) {
    const line = section?.colonnadePaths[side];
    if (!line || !section) continue;
    rearStations.set(side, sampleLongitudinalCenterline(line, axis, 12, 198, 12).map((point) => {
      const coord = axisCoords(axis, point[0], point[1]);
      return { t: coord.t, l: coord.l + side * 1.2 };
    }));
  }
  const rearLateralAt = (side: 1 | -1, t: number): number => {
    const stations = rearStations.get(side) ?? [];
    if (stations.length === 0) return 0;
    if (t <= stations[0]!.t) return stations[0]!.l;
    for (let index = 0; index < stations.length - 1; index += 1) {
      const a = stations[index]!;
      const b = stations[index + 1]!;
      if (t <= b.t) {
        const f = (t - a.t) / Math.max(1e-6, b.t - a.t);
        return a.l + (b.l - a.l) * f;
      }
    }
    return stations[stations.length - 1]!.l;
  };
  const massingLateralAt = (buildingId: string, t: number): number => {
    const building = world.buildings.find((candidate) => candidate.id === buildingId);
    const plane = building ? lawnRangeDoorMassingPlaneForBuilding(building) : undefined;
    if (!plane) throw new Error(`missing test massing plane ${buildingId}`);
    const a = axisCoords(axis, plane.ax, plane.az);
    const c = axisCoords(axis, plane.cx, plane.cz);
    const deltaT = c.t - a.t;
    const f = (t - a.t) / (Math.abs(deltaT) < 1e-6 ? 1e-6 : deltaT);
    return a.l + (c.l - a.l) * f;
  };
  const ownership = LAWN_RANGE_DOOR_EVIDENCE_ENTRIES.flatMap((entry) => entry.axisPositionsMeters.map((centerT) => ({ buildingId: entry.buildingId, side: entry.side, centerT })));
  let minimumLeafClearanceMeters = Infinity;
  let minimumCasingClearanceMeters = Infinity;
  leafQuads.forEach((leaf, leafIndex) => {
    const owner = ownership[leafIndex]!;
    const walkSign = -owner.side;
    const pair = leafTriangles.slice(leafIndex * 2, leafIndex * 2 + 2);
    for (const triangle of pair) {
      for (const vertex of triangle.vertices) {
        minimumLeafClearanceMeters = Math.min(
          minimumLeafClearanceMeters,
          (vertex.l - massingLateralAt(owner.buildingId, vertex.t)) * walkSign,
          (vertex.l - rearLateralAt(owner.side, vertex.t)) * walkSign,
        );
      }
    }
    for (const triangle of trimTriangles.filter((candidate) => Math.abs(candidate.centerT - leaf.centerT) < 0.72 && Math.abs(candidate.centerL - leaf.centerL) < 0.35 && candidate.minY > -0.02 && candidate.maxY < 2.45)) {
      for (const vertex of triangle.vertices) {
        minimumCasingClearanceMeters = Math.min(
          minimumCasingClearanceMeters,
          (vertex.l - massingLateralAt(owner.buildingId, vertex.t)) * walkSign,
          (vertex.l - rearLateralAt(owner.side, vertex.t)) * walkSign,
        );
      }
    }
  });
  const uniqueRearWallSegments = [...new Map(rearWallSegments.map((segment) => [segment.key, segment])).values()]
    .map(({ key: _key, ...segment }) => segment)
    .sort((a, b) => a.side - b.side || a.minT - b.minT);
  return {
    leafQuads,
    panelTriangles: panelTriangles.length,
    joineryTriangles: joineryTriangles.length,
    legacyShadowTriangles: legacyShadowTriangles.length,
    panelRectangles,
    joineryRectangles,
    casingTrianglesPerLeaf,
    minimumLeafClearanceMeters,
    minimumCasingClearanceMeters,
    rearWallSegments: uniqueRearWallSegments,
  };
}

function legacyColonnadeBackWallTrianglesInTerrain(): number {
  const materials = createWorldMaterials();
  const chunks = new ChunkBuilder();
  buildTerrain(world, chunks, materials, undefined, { heightfield: false, groundDetail: false });
  const axis = lawnAxis(world);
  if (!axis) throw new Error("Lawn axis required");
  let count = 0;
  for (const snapshot of chunks.snapshotSinks()) {
    if (snapshot.slot !== "solid") continue;
    const positions = snapshot.sink.positions;
    const colors = snapshot.sink.colors;
    const normals = snapshot.sink.normals;
    for (let triangle = 0; triangle + 8 < positions.length; triangle += 9) {
      let brick = true;
      const ys: number[] = [];
      const ts: number[] = [];
      const ls: number[] = [];
      for (let vertex = 0; vertex < 3; vertex += 1) {
        const offset = triangle + vertex * 3;
        if (!chromaticColorArrayMatches(colors, offset, BRICK)) brick = false;
        ys.push(positions[offset + 1]!);
        const coord = axisCoords(axis, positions[offset]!, positions[offset + 2]!);
        ts.push(coord.t);
        ls.push(coord.l);
      }
      const meanT = ts.reduce((total, value) => total + value, 0) / 3;
      const meanL = ls.reduce((total, value) => total + value, 0) / 3;
      const meanNormalY = (normals[triangle + 1]! + normals[triangle + 4]! + normals[triangle + 7]!) / 3;
      // The deleted legacy emitter was a positive-BRICK, terrain-displaced,
      // full-height prism in the ordinary chunk solid mesh. Encoded generic
      // room-massing walls use negative-red metadata and do not satisfy this
      // signature; the authored zero-thickness rear wall is in the Lawn
      // landmark, not in chunks.
      if (brick
        && Math.max(...ys) - Math.min(...ys) > 1.5
        && Math.abs(meanNormalY) < 0.2
        && meanT > 12
        && meanT < 198
        && Math.abs(meanL) > 31.8
        && Math.abs(meanL) < 33.2) count += 1;
    }
  }
  materials.dispose();
  return count;
}

describe("Lawn connector walk-facing door census", () => {
  it("contains exactly the approved eight-ID census in order with no duplicates or expansion", () => {
    expect(LAWN_RANGE_DOOR_EVIDENCE_ENTRIES.map((entry) => entry.buildingId)).toEqual([...targetIds]);
    expect(LAWN_RANGE_DOOR_EVIDENCE_ENTRIES.map((entry) => entry.count)).toEqual([4, 6, 7, 9, 4, 6, 7, 9]);
    expect(LAWN_RANGE_DOOR_TOTAL_CENSUS).toBe(52);
    expect(new Set(targetIds).size).toBe(8);
    for (const entry of LAWN_RANGE_DOOR_EVIDENCE_ENTRIES) {
      expect(entry.axisPositionsMeters).toHaveLength(entry.count);
      expect(new Set(entry.axisPositionsMeters).size).toBe(entry.count);
      expect([...entry.axisPositionsMeters]).toEqual([...entry.axisPositionsMeters].sort((a, b) => a - b));
      for (const t of entry.axisPositionsMeters) {
        expect(t).toBeGreaterThanOrEqual(entry.axisRegistrationEnvelopeMeters[0]);
        expect(t).toBeLessThanOrEqual(entry.axisRegistrationEnvelopeMeters[1]);
      }
      expect(entry.transcriptionLabel).toContain("full-resolution HABS");
      expect(entry.transcriptionLabel).toContain("not derived from production footprint envelopes");
    }
  });

  it("scan twin reports 52 doors, zero walk-facing windows/shutters/pairs, and exact grouped ownership", () => {
    const scan = scanLawnColonnadeOpeningRhythm(world, terrain);
    expect(scan.doorCount).toBe(52);
    expect(scan.bayCount).toBe(52);
    expect(scan.shutteredWindowCount).toBe(0);
    expect(scan.pairedCount).toBe(0);
    expect(scan.legacyOutsideTargetCount).toBe(0);
    expect(Object.keys(scan.targetBuildingCounts)).toHaveLength(8);
    expect(targetIds.map((id) => scan.targetBuildingCounts[id])).toEqual([4, 6, 7, 9, 4, 6, 7, 9]);
    expect(scan.targetPlacements).toHaveLength(52);
    for (const entry of LAWN_RANGE_DOOR_EVIDENCE_ENTRIES) {
      const placements = scan.targetPlacements.filter((placement) => placement.buildingId === entry.buildingId);
      expect(placements.map((placement) => placement.centerT)).toEqual([...entry.axisPositionsMeters]);
      for (const placement of placements) {
        expect(placement.centerT).toBeGreaterThanOrEqual(entry.axisRegistrationEnvelopeMeters[0]);
        expect(placement.centerT).toBeLessThanOrEqual(entry.axisRegistrationEnvelopeMeters[1]);
        expect(Math.abs(placement.centerL)).toBeGreaterThan(20);
        expect(Math.sign(placement.centerL)).toBe(entry.side);
      }
    }
  });

  it("uses bounded full-height six-panel door construction with no sill, glazing, shutter, transom, or mass puncture", () => {
    const scan = scanLawnColonnadeOpeningRhythm(world, terrain);
    expect(LAWN_COLONNADE_OPENING_MODEL.doorWidthMeters).toBeGreaterThanOrEqual(0.92);
    expect(LAWN_COLONNADE_OPENING_MODEL.doorWidthMeters).toBeLessThanOrEqual(0.96);
    expect(LAWN_COLONNADE_OPENING_MODEL.doorSillYMeters).toBeGreaterThanOrEqual(0.04);
    expect(LAWN_COLONNADE_OPENING_MODEL.doorSillYMeters).toBeLessThanOrEqual(0.08);
    expect(LAWN_COLONNADE_OPENING_MODEL.doorHeadYMeters).toBeGreaterThanOrEqual(2.18);
    expect(LAWN_COLONNADE_OPENING_MODEL.doorHeadYMeters).toBeLessThanOrEqual(2.28);
    expect(LAWN_COLONNADE_OPENING_MODEL.construction).toContain("no door sill rectangle");
    expect(LAWN_COLONNADE_OPENING_MODEL.construction).toContain("no walk-facing window/shutter/sash geometry");
    expect(scan.unsupportedTransomCount).toBe(0);
    expect(scan.roomMassPunctureCount).toBe(0);
    expect(scan.coplanarDuplicateTrimCount).toBe(0);
    expect(scan.doorPanelScan).toEqual({
      centerVerticalStileCueCountPerDoor: 1,
      horizontalRailCueCountPerDoor: 2,
      rowCount: 3,
      columnCount: 2,
      panelCount: 6,
    });
  });

  it("locks the exact crafted-door triangle decomposition inside the hard cost ceiling", () => {
    const scan = scanLawnColonnadeOpeningRhythm(world, terrain);
    expect(LAWN_COLONNADE_OPENING_MODEL.trianglesPerDoor).toBe(30);
    expect(LAWN_COLONNADE_OPENING_MODEL.trianglesPerDoor).toBeLessThanOrEqual(40);
    expect(scan.correctedTargetDoorTriangles).toBe(1560);
    expect(scan.correctedTargetDoorTriangles).toBeLessThanOrEqual(2080);
    // Exact decomposition per door: 6 casing + 2 uncut leaf backing + 12
    // discrete panel-field + 10 pale stile/interior-rail triangles = 30.
    // This is +16 per door / +832 total over the frozen PR146 black-cue
    // baseline (14 per door / 728 total), within the +1,352 hard regression cap.
  });


  it("inspects real emitted leaf/panel/joinery/casing geometry rather than trusting only the placement twin", () => {
    const emitted = emittedColonnadeDoorGeometry();
    expect(emitted.leafQuads).toHaveLength(52);
    expect(emitted.panelTriangles).toBe(624);
    expect(emitted.joineryTriangles).toBe(520);
    expect(emitted.legacyShadowTriangles).toBe(0);
    expect(emitted.panelRectangles).toHaveLength(312);
    expect(emitted.joineryRectangles).toHaveLength(260);
    expect(emitted.casingTrianglesPerLeaf).toEqual(Array.from({ length: 52 }, () => 6));
    expect(emitted.minimumLeafClearanceMeters).toBeGreaterThanOrEqual(0.055);
    expect(emitted.minimumCasingClearanceMeters).toBeGreaterThanOrEqual(0.030);
    expect(emitted.leafQuads.reduce((total, leaf) => total + leaf.triangleCount, 0)).toBe(104);
    expect(104 + 624 + 520 + emitted.casingTrianglesPerLeaf.reduce((total, count) => total + count, 0)).toBe(1560);
    for (const leaf of emitted.leafQuads) {
      expect(leaf.triangleCount).toBe(2);
      expect(leaf.widthMeters).toBeCloseTo(LAWN_COLONNADE_OPENING_MODEL.doorLeafWidthMeters, 3);
      expect(leaf.minY).toBeCloseTo(LAWN_COLONNADE_OPENING_MODEL.doorSillYMeters, 5);
      expect(leaf.maxY).toBeCloseTo(LAWN_COLONNADE_OPENING_MODEL.doorHeadYMeters - 0.04, 5);
    }

    // Emission order is west census order followed by east census order. Within
    // each door the helper emits six panel-field quads followed by five pale
    // joinery quads, so exact chunks provide a real mesh-signature inspection.
    for (let doorIndex = 0; doorIndex < 52; doorIndex += 1) {
      const leaf = emitted.leafQuads[doorIndex]!;
      const panels = emitted.panelRectangles.slice(doorIndex * 6, doorIndex * 6 + 6);
      const joinery = emitted.joineryRectangles.slice(doorIndex * 5, doorIndex * 5 + 5);
      expect(panels).toHaveLength(6);
      expect(joinery).toHaveLength(5);
      expect(panels.map((panel) => Number(panel.widthMeters.toFixed(3)))).toEqual(Array.from({ length: 6 }, () => 0.15));
      expect(panels.map((panel) => Number(panel.heightMeters.toFixed(3)))).toEqual(Array.from({ length: 6 }, () => 0.24));
      // Discrete small equal fields never span full leaf width/height and cannot
      // merge into the rejected continuous full-height/full-width dark plus bars.
      for (const panel of panels) {
        expect(panel.widthMeters).toBeLessThan(0.18);
        expect(panel.heightMeters).toBeLessThan(0.28);
        expect(Math.abs(panel.centerT - leaf.centerT)).toBeLessThan(0.35);
      }
      const stiles = joinery.filter((rectangle) => rectangle.heightMeters > 2);
      const rails = joinery.filter((rectangle) => rectangle.heightMeters < 0.2);
      expect(stiles).toHaveLength(3);
      expect(rails).toHaveLength(2);
      expect(stiles.map((rectangle) => Number(rectangle.heightMeters.toFixed(2)))).toEqual(Array.from({ length: 3 }, () => 2.14));
      expect(stiles.every((rectangle) => rectangle.widthMeters <= 0.101)).toBe(true);
      expect(rails.map((rectangle) => Number(rectangle.widthMeters.toFixed(2)))).toEqual([0.74, 0.74]);
      expect(rails.map((rectangle) => Number(rectangle.heightMeters.toFixed(2)))).toEqual([0.11, 0.11]);
      // Panel, stile, and rail planes are separated by millimeters rather than
      // coplanar duplicate strips. Lateral sign flips east/west, so compare
      // absolute axis-lateral offsets from the uncut leaf plane.
      const panelPlaneStep = panels.reduce((total, panel) => total + Math.abs(panel.centerL - leaf.centerL), 0) / panels.length;
      const stilePlaneStep = stiles.reduce((total, rectangle) => total + Math.abs(rectangle.centerL - leaf.centerL), 0) / stiles.length;
      const railPlaneStep = rails.reduce((total, rectangle) => total + Math.abs(rectangle.centerL - leaf.centerL), 0) / rails.length;
      expect(panelPlaneStep).toBeGreaterThan(0.0015);
      expect(panelPlaneStep).toBeLessThan(0.0025);
      expect(stilePlaneStep).toBeGreaterThan(0.009);
      expect(stilePlaneStep).toBeLessThan(0.011);
      expect(railPlaneStep).toBeGreaterThan(0.013);
      expect(railPlaneStep).toBeLessThan(0.015);
    }
    // Exact leaf centers provide a real built-mesh census independent of
    // triangle-count arithmetic.
    const expectedCenters = LAWN_RANGE_DOOR_EVIDENCE_ENTRIES.flatMap((entry) => entry.axisPositionsMeters);
    expect(emitted.leafQuads.map((leaf) => Number(leaf.centerT.toFixed(2)))).toEqual(expectedCenters.map((value) => Number(value.toFixed(2))));
  });

  it("keeps the authored rear wall continuous inside each uninterrupted connector interval after legacy-strip reconciliation", () => {
    const emitted = emittedColonnadeDoorGeometry();
    const section = buildLawnSection(world);
    if (!section) throw new Error("Lawn section required");
    for (const side of [-1, 1] as const) {
      const segments = emitted.rearWallSegments
        .filter((segment) => segment.side === side)
        .sort((a, b) => a.minT - b.minT);
      expect(segments).toHaveLength(side === -1 ? 14 : 15);
      expect(segments[0]!.minT).toBeLessThanOrEqual(12.01);
      expect(segments[segments.length - 1]!.maxT).toBeGreaterThanOrEqual(197.99);
      expect(segments.every((segment) => segment.heightMeters > 2.2)).toBe(true);
      // Panel overlap at the clipped end is only a 22.5mm construction seam.
      // No wall segment may penetrate the measured pavilion interior beyond
      // the lane's 30mm endpoint/miter allowance.
      for (const segment of segments) {
        for (const interruption of section.colonnadePavilionInterruptions.filter((entry) => entry.side === side)) {
          const overlap = Math.max(0, Math.min(segment.maxT, interruption.maxT - 0.03) - Math.max(segment.minT, interruption.minT + 0.03));
          expect(overlap, `${segment.minT.toFixed(2)}..${segment.maxT.toFixed(2)} crosses ${interruption.pavilionId}`).toBeLessThanOrEqual(0.005);
        }
      }
      // Within every exact complement interval, the individually emitted wall
      // quads still form continuous coverage rather than leaving door-scale
      // holes behind the connector openings.
      for (const [intervalMin, intervalMax] of colonnadeUpperConstructionIntervals(section, side)) {
        let coveredThrough = intervalMin;
        for (const segment of segments) {
          if (segment.minT <= coveredThrough + 0.04 && segment.maxT > coveredThrough) {
            coveredThrough = Math.max(coveredThrough, segment.maxT);
          }
        }
        expect(coveredThrough, `rear wall fragmented ${side} ${intervalMin.toFixed(2)}..${intervalMax.toFixed(2)}`).toBeGreaterThanOrEqual(intervalMax - 0.04);
      }
    }
  });

  it("emits no legacy positive-brick colonnade back-wall occluder in the full terrain chunk scene", () => {
    expect(legacyColonnadeBackWallTrianglesInTerrain()).toBe(0);
  });

  it("keeps census ordering and layout generation byte-deterministic across repeated generation", () => {
    const first = scanLawnColonnadeOpeningRhythm(world, terrain);
    const second = scanLawnColonnadeOpeningRhythm(world, terrain);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(first.targetPlacements.map((placement) => `${placement.buildingId}:${placement.roomIndex}:${placement.centerT}`)).toEqual(
      second.targetPlacements.map((placement) => `${placement.buildingId}:${placement.roomIndex}:${placement.centerT}`),
    );
  });

  it("does not alter chimney census, connector IDs, suppression semantics, columns, or plate controls", () => {
    const scan = scanLawnColonnadeOpeningRhythm(world, terrain);
    expect(LAWN_RANGE_CHIMNEY_TOTAL_CENSUS).toBe(29);
    expect(LAWN_RANGE_MASSING_EVIDENCE_ENTRIES.map((entry) => entry.buildingId)).toEqual([...targetIds]);
    expect(LAWN_RANGE_MASSING_EVIDENCE_ENTRIES.slice(0, 3).map((entry) => entry.simplifiedOpeningEdgeIndices)).toEqual([[2], [2], [2]]);
    expect(LAWN_RANGE_MASSING_EVIDENCE_ENTRIES[3]!.simplifiedOpeningEdgeIndices).toEqual([3]);
    expect(LAWN_RANGE_MASSING_EVIDENCE_ENTRIES.slice(4).every((entry) => entry.simplifiedOpeningEdgeIndices.join(",") === "0")).toBe(true);
    expect(LAWN_RANGE_MASSING_EVIDENCE_ENTRIES.every((entry) => entry.wallPlateMeters === 3.05 && entry.maximumWallPlateMeters === 3.35)).toBe(true);
    expect(scan.columnCount).toBe(115);
  });
});
