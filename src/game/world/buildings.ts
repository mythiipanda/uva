import type { WorldBuilding } from "@/types/world";
import { BRICK, CONCRETE, GLASS, ROOF_DARK, ROOF_SLATE, TRIM_WHITE } from "../materials/palette";
import { colorRGB, type GeometrySink } from "../render/merge";
import type { ChunkBuilder } from "./chunks";
import { pushGableRoof, pushHipRoof, pushPolygonCap } from "./extrude";
import { ensureCCW, hashString, mulberry32, polygonCentroid, simplifyRing } from "./geo";
import { pushBuildingArchitecture } from "./architecture-details";
import type { FrontageIndex } from "./frontage";
import { resolveBuildingHeight } from "./massing";

const MATERIAL_COLORS: Record<WorldBuilding["material"], number> = {
  brick: BRICK,
  white: TRIM_WHITE,
  concrete: CONCRETE,
  glass: GLASS,
  unknown: CONCRETE,
};

function buildingTint(building: WorldBuilding): [number, number, number] {
  const base = building.kind === "landmark" ? BRICK : MATERIAL_COLORS[building.material];
  const [r, g, b] = colorRGB(base);
  const rng = mulberry32(hashString(`${building.id}:material`));
  const brightness = 0.955 + rng() * 0.085;
  const warmth = (rng() - 0.5) * 0.045;
  return [
    Math.min(1, r * brightness * (1 + warmth)),
    Math.min(1, g * brightness),
    Math.min(1, b * brightness * (1 - warmth * 0.55)),
  ];
}

export function pushBuilding(
  chunks: ChunkBuilder,
  building: WorldBuilding,
  frontage?: FrontageIndex,
): void {
  if (building.footprint.length < 3) return;
  const ring = ensureCCW(building.footprint);
  const centroid = polygonCentroid(ring);
  const solid = chunks.sinkFor(centroid[0], centroid[1], "solid");
  const glazing = chunks.sinkFor(centroid[0], centroid[1], "window");
  const [r, g, b] = buildingTint(building);
  const h = resolveBuildingHeight(building);

  const halfW = approximateHalfWidth(ring);
  const epsilon = Math.min(0.5, Math.max(0.15, halfW * 0.04));
  const simple = simplifyRing(ring, epsilon);
  const holes = building.holes?.map((hole) => simplifyRing(hole, epsilon));

  pushExtrudedWallsColored(solid, simple, 0, h, r, g, b);
  const pitched = building.roof === "hipped" || building.roof === "custom" || building.roof === "gabled";
  if (!pitched) {
    pushPolygonCap(solid, simple, holes, h, building.roof === "flat" ? 0x4a4f57 : 0x2e3238);
  }

  const frontEdgeIndex = frontage?.chooseEdgeIndex(simple);
  pushBuildingArchitecture(
    solid,
    glazing,
    { ...building, height: h },
    simple,
    h,
    frontEdgeIndex === undefined ? {} : { frontEdgeIndex },
  );

  const rise = Math.min(halfW * 0.42, h * 0.45, 5.5);
  if (building.roof === "hipped" || building.roof === "custom") {
    pushHipRoof(solid, simple, h, rise, ROOF_SLATE, ROOF_DARK);
  } else if (building.roof === "gabled") {
    pushGableRoof(solid, simple, h, rise, ROOF_SLATE, building.material === "brick" ? BRICK : TRIM_WHITE, ROOF_DARK);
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

function pushExtrudedWallsColored(
  sink: GeometrySink,
  ring: readonly (readonly number[])[],
  y0: number,
  y1: number,
  r: number,
  g: number,
  b: number,
  outset = 0,
): void {
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const c = ring[(i + 1) % ring.length]!;
    const ex = c[0]! - a[0]!;
    const ez = c[1]! - a[1]!;
    const len = Math.hypot(ex, ez);
    if (len < 1e-6) continue;
    const nx = ez / len;
    const nz = -ex / len;
    const ax = a[0]! + nx * outset;
    const az = a[1]! + nz * outset;
    const cx = c[0]! + nx * outset;
    const cz = c[1]! + nz * outset;
    pushQuadRaw(sink, ax, y0, az, cx, y0, cz, cx, y1, cz, ax, y1, az, nx, nz, r, g, b);
  }
}

function pushQuadRaw(
  sink: GeometrySink,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  dx: number, dy: number, dz: number,
  nx: number, nz: number,
  r: number, g: number, b: number,
): void {
  sink.positions.push(
    ax, ay, az, dx, dy, dz, cx, cy, cz,
    ax, ay, az, cx, cy, cz, bx, by, bz,
  );
  for (let i = 0; i < 6; i += 1) {
    sink.normals.push(nx, 0, nz);
    sink.colors.push(r, g, b);
  }
  sink.triangleCount += 2;
}


