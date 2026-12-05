import type { WorldBuilding } from "@/types/world";
import { BRICK, ROOF_DARK, ROOF_SLATE, TRIM_WHITE } from "../materials/palette";
import type { GeometrySink } from "../render/merge";
import type { ChunkBuilder } from "./chunks";
import { pushGableRoof, pushHipRoof, pushPolygonCap } from "./extrude";
import { ensureCCW, hashString, outsetRing, polygonCentroid, simplifyRing } from "./geo";
import {
  computeSelectiveDepthWallRectangles,
  planSelectiveDepthFacade,
  pushBuildingArchitecture,
  type SelectiveDepthPlan,
} from "./architecture-details";
import { encodeFacadeShaderColorR, encodeFacadeShaderMeta, resolveFacade } from "./architecture/profiles";
import type { FrontageIndex } from "./frontage";
import { resolveBuildingHeight } from "./massing";
import { foundationColorForMaterial, pushTerrainConformingFoundation } from "./foundation";
import { measureTerrainPad, type TerrainSampler } from "./terrain-sampler";
import { MEASURED_BUILDING_HEIGHT_BY_ID } from "./measured-building-evidence";
import {
  buildStraightSkeletonRoof,
  pushStraightSkeletonRoof,
  type BuildingRoofOutcome,
  type RoofGenerationMethod,
} from "./roof-skeleton";

export function pitchedRoofEaveOverhang(building: WorldBuilding, halfWidth: number, minimumEdgeLength = Infinity): number {
  if ((building.roof !== "hipped" && building.roof !== "gabled") || halfWidth < 2.1) return 0;
  const facade = resolveFacade(building);
  const evidenceScale = facade.confidence === "fallback" ? 0.72 : facade.confidence === "inferred" ? 0.88 : 1;
  const dimensioned = Math.max(0.24, Math.min(0.36, halfWidth * 0.055));
  return Math.min(dimensioned * evidenceScale, minimumEdgeLength * 0.3);
}

function minimumRingEdgeLength(ring: readonly (readonly number[])[]): number {
  let minimum = Infinity;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    minimum = Math.min(minimum, Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!));
  }
  return minimum;
}

export function pushBuilding(
  chunks: ChunkBuilder,
  building: WorldBuilding,
  frontage?: FrontageIndex,
  terrain?: TerrainSampler,
  onRoofOutcome?: (outcome: BuildingRoofOutcome) => void,
): void {
  if (building.footprint.length < 3) return;
  const ring = ensureCCW(building.footprint);
  const centroid = polygonCentroid(ring);
  const solid = chunks.sinkFor(centroid[0], centroid[1], "solid");
  const glazing = chunks.sinkFor(centroid[0], centroid[1], "window");
  const h = resolveBuildingHeight(building);
  const pad = terrain ? measureTerrainPad(terrain, ring) : { base: 0, min: 0, max: 0, skirtDepth: 1.6 };
  const solidStart = solid.positions.length;
  const glazingStart = glazing.positions.length;

  const halfW = approximateHalfWidth(ring);
  const epsilon = Math.min(0.5, Math.max(0.15, halfW * 0.04));
  const simple = simplifyRing(ring, epsilon);
  const holes = building.holes
    ?.map((hole) => ensureCCW(simplifyRing(hole, epsilon)))
    .filter((hole) => hole.length >= 3);
  const facadeMeta = encodeFacadeShaderMeta(
    resolveFacade(building),
    building.kind === "landmark" ? "brick" : building.material,
    h,
    hashString(`${building.id}:facade-shader`) & 3,
  );

  const frontEdgeIndex = frontage?.chooseEdgeIndex(simple);
  const selectiveDepthPlan = frontEdgeIndex === undefined
    ? null
    : planSelectiveDepthFacade({ ...building, height: h }, simple, h, frontEdgeIndex);
  pushExtrudedWallsEncoded(solid, simple, -pad.skirtDepth, h, facadeMeta, 0, 1, selectiveDepthPlan);
  if (holes) {
    for (const hole of holes) {
      pushExtrudedWallsEncoded(solid, hole, -pad.skirtDepth, h, facadeMeta, 0, -1);
    }
  }
  if (terrain && building.kind !== "landmark" && !building.landmarkId) {
    pushTerrainConformingFoundation(solid, simple, terrain, pad, foundationColorForMaterial(building.material));
  }
  const pitched = building.roof === "hipped" || building.roof === "custom" || building.roof === "gabled";
  if (!pitched) {
    pushPolygonCap(solid, simple, holes, h, building.roof === "flat" ? ROOF_SLATE : 0x2e3238);
  }

  pushBuildingArchitecture(
    solid,
    glazing,
    { ...building, height: h },
    simple,
    h,
    {
      ...(frontEdgeIndex === undefined ? {} : { frontEdgeIndex }),
      ...(holes && holes.length > 0 ? { holes } : {}),
    },
  );

  const rise = Math.min(halfW * 0.42, h * 0.45, 5.5);
  const eaveOverhang = pitchedRoofEaveOverhang(building, halfW, minimumRingEdgeLength(simple));
  const holeCount = holes?.length ?? 0;
  const skeletonCandidate = pitched && !building.landmarkId && building.kind !== "landmark" && (simple.length > 4 || holeCount > 0);
  let roofOutcome: BuildingRoofOutcome | undefined;
  let skeletonRoof = false;
  if (skeletonCandidate) {
    const skeletonBuild = buildStraightSkeletonRoof({
      buildingId: building.id,
      outline: simple,
      ...(holes && holes.length > 0 ? { holes } : {}),
      wallHeight: h,
      overhang: eaveOverhang,
    });
    const model = skeletonBuild.model;
    if (model) {
      const triangles = pushStraightSkeletonRoof(solid, model, h, ROOF_SLATE);
      const coarse = model.quality === "coarse";
      const noHoles = model.holeMode === "dropped";
      const method: RoofGenerationMethod = coarse
        ? noHoles ? "straight-skeleton-coarse-no-holes" : "straight-skeleton-coarse"
        : noHoles ? "straight-skeleton-no-holes" : "straight-skeleton";
      roofOutcome = {
        roof: building.roof as BuildingRoofOutcome["roof"],
        method,
        holeCount,
        holesPreserved: model.holeMode === "preserved",
        skeletonAttempts: skeletonBuild.attempts,
        triangles,
        pitch: model.pitch,
        rise: model.rise,
        maxDistance: model.maxDistance,
        measuredEvidence: MEASURED_BUILDING_HEIGHT_BY_ID.has(building.id),
      };
      skeletonRoof = true;
    } else {
      roofOutcome = {
        roof: building.roof as BuildingRoofOutcome["roof"],
        method: "legacy-fallback",
        holeCount,
        holesPreserved: false,
        skeletonAttempts: skeletonBuild.attempts,
        triangles: 0,
        pitch: 0,
        rise,
        maxDistance: 0,
        measuredEvidence: MEASURED_BUILDING_HEIGHT_BY_ID.has(building.id),
      };
    }
  }
  if (!skeletonRoof && pitched) {
    const roofRing = eaveOverhang > 0 ? outsetRing(simple, eaveOverhang) : simple;
    const eaveDrop = eaveOverhang > 0 ? Math.min(0.18, (rise * eaveOverhang) / Math.max(0.1, halfW)) : 0;
    const roofBaseY = h - eaveDrop;
    const roofRise = rise + eaveDrop;
    const roofStart = solid.triangleCount;
    if (building.roof === "hipped" || building.roof === "custom") {
      pushHipRoof(solid, roofRing, roofBaseY, roofRise, ROOF_SLATE, ROOF_DARK);
    } else if (building.roof === "gabled") {
      pushGableRoof(solid, roofRing, roofBaseY, roofRise, ROOF_SLATE, building.material === "brick" ? BRICK : TRIM_WHITE, ROOF_DARK);
    }
    if (roofOutcome) roofOutcome.triangles = solid.triangleCount - roofStart;
  }
  if (roofOutcome && onRoofOutcome) onRoofOutcome(roofOutcome);
  if (pad.base !== 0) {
    for (const [sink, start] of [[solid, solidStart], [glazing, glazingStart]] as const) {
      for (let i = start + 1; i < sink.positions.length; i += 3) sink.positions[i] = (sink.positions[i] ?? 0) + pad.base;
    }
  }
}

function approximateHalfWidth(ring: readonly (readonly number[])[]): number {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of ring) {
    minX = Math.min(minX, p[0]!);
    maxX = Math.max(maxX, p[0]!);
    minZ = Math.min(minZ, p[1]!);
    maxZ = Math.max(maxZ, p[1]!);
  }
  return Math.min(maxX - minX, maxZ - minZ) / 2;
}

interface EncodedWallVertex {
  x: number;
  y: number;
  z: number;
  u: number;
  v: number;
}

function pushEncodedWallTriangle(
  sink: GeometrySink,
  metaR: number,
  nx: number,
  nz: number,
  a: EncodedWallVertex,
  b: EncodedWallVertex,
  c: EncodedWallVertex,
): void {
  sink.positions.push(
    a.x, a.y, a.z,
    b.x, b.y, b.z,
    c.x, c.y, c.z,
  );
  for (let i = 0; i < 3; i += 1) {
    sink.normals.push(nx, 0, nz);
  }
  sink.colors.push(
    metaR, a.u, a.v,
    metaR, b.u, b.v,
    metaR, c.u, c.v,
  );
  sink.triangleCount += 1;
}

const SELECTIVE_DEPTH_SHADER_V_OFFSET = 1024;

function pushExtrudedWallsEncoded(
  sink: GeometrySink,
  ring: readonly (readonly number[])[],
  y0: number,
  y1: number,
  meta: number,
  outset = 0,
  normalSign = 1,
  selectiveDepth?: SelectiveDepthPlan | null,
): void {
  const metaR = encodeFacadeShaderColorR(meta);
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const c = ring[(i + 1) % ring.length]!;
    const ex = c[0]! - a[0]!;
    const ez = c[1]! - a[1]!;
    const len = Math.hypot(ex, ez);
    if (len < 1e-6) continue;
    const nx = (ez / len) * normalSign;
    const nz = (-ex / len) * normalSign;
    const ax = a[0]! + nx * outset;
    const az = a[1]! + nz * outset;
    const cx = c[0]! + nx * outset;
    const cz = c[1]! + nz * outset;
    const ux = ex / len;
    const uz = ez / len;
    const centerX = (ax + cx) / 2;
    const centerZ = (az + cz) / 2;
    const pointAt = (u: number, y: number, suppressShader: boolean) => ({
      x: centerX + ux * u,
      y,
      z: centerZ + uz * u,
      u,
      v: suppressShader ? y + SELECTIVE_DEPTH_SHADER_V_OFFSET : y,
    });
    const pushRect = (u0: number, u1: number, rectY0: number, rectY1: number, suppressShader: boolean) => {
      const startBottom = pointAt(u0, rectY0, suppressShader);
      const startTop = pointAt(u0, rectY1, suppressShader);
      const endBottom = pointAt(u1, rectY0, suppressShader);
      const endTop = pointAt(u1, rectY1, suppressShader);
      if (normalSign === 1) {
        pushEncodedWallTriangle(sink, metaR, nx, nz, startBottom, startTop, endTop);
        pushEncodedWallTriangle(sink, metaR, nx, nz, startBottom, endTop, endBottom);
      } else {
        pushEncodedWallTriangle(sink, metaR, nx, nz, startBottom, endBottom, endTop);
        pushEncodedWallTriangle(sink, metaR, nx, nz, startBottom, endTop, startTop);
      }
    };

    if (normalSign === 1 && selectiveDepth?.edgeIndex === i) {
      for (const rect of computeSelectiveDepthWallRectangles(len, y0, y1, selectiveDepth.openings)) {
        pushRect(rect.u0, rect.u1, rect.y0, rect.y1, true);
      }
    } else {
      pushRect(-len / 2, len / 2, y0, y1, false);
    }
  }
}


