import * as THREE from "three";
import {
  BRICK,
  BRICK_DARK,
  COLUMN_WHITE,
  GLASS,
  ROOF_SLATE,
  STONE,
  TRIM_WHITE,
  WOOD_AREA,
} from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { buildGeometry, createSink } from "../../render/merge";
import { pushHipRoof } from "../extrude";
import { pushLocalClassicalWindow } from "../architecture-details";
import { hashString, mulberry32 } from "../geo";
import { axisPoint, type LawnAxis, type PavilionSpec } from "../lawn";
import {
  pushBeamBetween,
  pushBox,
  pushClassicalColumn,
  pushLatticeSpan,
  pushPediment,
  pushSteps,
} from "./classical";

type PavilionOrder = "temple" | "gallery" | "arcade";

interface PavilionCharacter {
  order: PavilionOrder;
  columns: number;
  width: number;
  depth: number;
  pediment: boolean;
}

const CHARACTERS: Record<string, PavilionCharacter> = {
  "pavilion-i": { order: "temple", columns: 4, width: 15.8, depth: 12.6, pediment: true },
  "pavilion-ii": { order: "temple", columns: 4, width: 14.6, depth: 12.2, pediment: true },
  "pavilion-iii": { order: "temple", columns: 4, width: 15.4, depth: 12.4, pediment: true },
  "pavilion-iv": { order: "temple", columns: 4, width: 15.2, depth: 12.4, pediment: true },
  "pavilion-v": { order: "gallery", columns: 5, width: 15.7, depth: 12.8, pediment: false },
  "pavilion-vi": { order: "temple", columns: 4, width: 15.1, depth: 12.5, pediment: true },
  "pavilion-vii": { order: "arcade", columns: 5, width: 18.4, depth: 13.8, pediment: false },
  "pavilion-viii": { order: "temple", columns: 4, width: 15.5, depth: 12.8, pediment: true },
  "pavilion-ix": { order: "gallery", columns: 4, width: 15.2, depth: 12.3, pediment: false },
  "pavilion-x": { order: "temple", columns: 4, width: 16.1, depth: 13.0, pediment: true },
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}


export function pavilionVisualDimensions(spec: PavilionSpec): { width: number; depth: number; height: number; order: PavilionOrder; columns: number } {
  const character = CHARACTERS[spec.id] ?? { order: "temple" as const, columns: 4, width: 15.2, depth: 12.4, pediment: true };
  const measuredW = spec.maxT - spec.minT;
  const measuredD = (spec.backL - spec.frontL) * spec.side;
  return {
    width: clamp(Number.isFinite(measuredW) ? measuredW : character.width, character.width - 1.2, character.width + 1.2),
    depth: clamp(Number.isFinite(measuredD) ? measuredD : character.depth, character.depth - 1.0, character.depth + 1.0),
    height: clamp(spec.height, 8.8, character.order === "arcade" ? 10.9 : 11.4),
    order: character.order,
    columns: character.columns,
  };
}


export function pavilionVisualAnchor(spec: PavilionSpec, axis: LawnAxis): { cx: number; cz: number } {
  const dimensions = pavilionVisualDimensions(spec);
  // OSM outlines include the colonnade/portico projection. The residence core
  // begins behind that projection; anchoring the simplified core to the whole
  // outline otherwise pushes it into the covered walk.
  const porticoProjection = 3.2;
  const t = (spec.minT + spec.maxT) / 2;
  const frontWallL = spec.frontL + spec.side * porticoProjection;
  const centerL = frontWallL + spec.side * dimensions.depth / 2;
  const [cx, cz] = axisPoint(axis, t, centerL);
  return { cx, cz };
}

function frontWindow(sink: ReturnType<typeof createSink>, x: number, z: number, y: number, seed: number, tall = false): void {
  pushLocalClassicalWindow(sink, x, z, 1, 0, 0, 1, y, tall ? 0.92 : 0.84, tall ? 1.75 : 1.38, seed);
}

/**
 * One Lawn pavilion. The OSM outline is retained for position/orientation, but
 * the rendered core is a clean measured rectangular residence: this prevents
 * attached ranges and garden dependencies from swallowing the pavilion's own
 * temple/gallery massing. Characters are a restrained photo-informed family,
 * not ten identical portico decals.
 */
export function buildPavilionLandmark(
  group: THREE.Group,
  spec: PavilionSpec,
  materials: WorldMaterials,
  axis: LawnAxis,
): void {
  const character = CHARACTERS[spec.id] ?? { order: "temple" as const, columns: 4, width: 15.2, depth: 12.4, pediment: true };
  const dimensions = pavilionVisualDimensions(spec);
  const w = dimensions.width;
  const d = dimensions.depth;
  const h = dimensions.height;
  const frontZ = d / 2;
  const sink = createSink();

  // Brick residence block, plinth, white cornice, low hip and paired end chimneys.
  const ring: [number, number][] = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]];
  pushBox(sink, 0, 0, w + 0.55, d + 0.55, 0, 0.56, STONE);
  pushBox(sink, 0, 0, w, d, 0.48, h, BRICK);
  pushBox(sink, 0, frontZ + 0.035, w + 0.18, 0.18, h - 0.62, h - 0.28, TRIM_WHITE);
  pushBox(sink, 0, -frontZ - 0.035, w + 0.18, 0.18, h - 0.62, h - 0.28, TRIM_WHITE);
  for (const side of [-1, 1]) {
    pushBox(sink, side * (w / 2 + 0.035), 0, 0.18, d + 0.18, h - 0.62, h - 0.28, TRIM_WHITE);
  }
  pushHipRoof(sink, ring, h, Math.min(3.0, w * 0.19), ROOF_SLATE, ROOF_SLATE);
  const roofSeed = hashString(`${spec.id}:roofline`);
  for (const side of [-1, 1]) {
    const chimneyX = side * w * 0.33;
    pushBox(sink, chimneyX, -d * 0.12, 0.78, 0.94, h + 0.85, h + 3.34, BRICK_DARK);
    pushBox(sink, chimneyX, -d * 0.12, 0.94, 1.08, h + 3.32, h + 3.5, TRIM_WHITE);
  }

  // Door and regular sash rhythm behind the portico/gallery. The center bays
  // are deliberately taller: many pavilions use walk-out triple-sash windows.
  pushBox(sink, 0, frontZ + 0.04, 1.76, 0.18, 0.55, 3.35, TRIM_WHITE);
  pushBox(sink, 0, frontZ + 0.13, 1.34, 0.12, 0.66, 3.12, WOOD_AREA);
  pushBox(sink, 0, frontZ + 0.18, 1.22, 0.1, 3.02, 3.42, GLASS);
  const seed = hashString(`${spec.id}:windows`);
  const xs = [-w * 0.32, -w * 0.16, w * 0.16, w * 0.32];
  for (const x of xs) frontWindow(sink, x, frontZ + 0.025, 2.0, seed + Math.round(x * 31), true);
  for (const x of [-w * 0.31, -w * 0.1, w * 0.1, w * 0.31]) frontWindow(sink, x, frontZ + 0.025, Math.min(h - 2.0, 5.85), seed + 300 + Math.round(x * 31));
  for (const x of [-w * 0.28, 0, w * 0.28]) {
    pushLocalClassicalWindow(sink, x, -frontZ - 0.025, 1, 0, 0, -1, 2.15, 0.82, 1.35, seed + 600 + Math.round(x * 31));
    pushLocalClassicalWindow(sink, x, -frontZ - 0.025, 1, 0, 0, -1, Math.min(h - 1.9, 5.8), 0.82, 1.35, seed + 900 + Math.round(x * 31));
  }

  const porticoW = w * 0.82;
  const porticoZ = frontZ + 1.72;
  if (character.order === "temple") {
    // Colossal-order portico: deep enough to cast a real shadow, with a floor,
    // ceiling, entablature and triangular pediment.
    const colH = h - 2.1;
    pushBox(sink, 0, frontZ + 1.45, porticoW, 3.35, 0.38, 0.64, STONE);
    const cols = character.columns;
    for (let i = 0; i < cols; i += 1) {
      const x = -porticoW * 0.39 + (porticoW * 0.78 * i) / Math.max(1, cols - 1);
      pushClassicalColumn(sink, x, porticoZ + 0.55, 0.62, colH, 0.31, COLUMN_WHITE, { sides: 14 });
    }
    pushBox(sink, 0, porticoZ, porticoW + 0.4, 3.2, 0.62 + colH - 0.15, 0.62 + colH + 0.34, TRIM_WHITE, true);
    pushBox(sink, 0, porticoZ + 0.03, porticoW + 0.65, 3.45, 0.62 + colH + 0.32, 0.62 + colH + 0.78, COLUMN_WHITE);
    if (character.pediment) {
      pushPediment(sink, 0, porticoZ + 0.03, porticoW + 0.55, 3.2, 0.62 + colH + 0.78, 0.62 + colH + 0.78 + porticoW * 0.19, COLUMN_WHITE, 0.11);
    }
    // White balcony/lattice fragments at the sides echo the Chinese-railing
    // rhythm without covering the temple front in noise.
    for (const side of [-1, 1]) {
      const x0 = side * (porticoW * 0.5);
      const x1 = side * (w * 0.49);
      pushLatticeSpan(sink, x0, frontZ + 0.32, x1, frontZ + 0.32, 3.62, 0.68, TRIM_WHITE, 1.15);
    }
  } else {
    // Gallery/arcade pavilions: a one-story deep lower walk, lattice at its
    // roof deck, then upper doors/pilasters. Pavilion VII's arcade is represented
    // by dark arched recesses rather than another white colonnade.
    const lowerH = character.order === "arcade" ? 3.25 : 3.45;
    const cols = character.columns;
    pushBox(sink, 0, frontZ + 1.35, porticoW, 3.1, 0.36, 0.62, STONE);
    for (let i = 0; i < cols; i += 1) {
      const x = -porticoW * 0.4 + (porticoW * 0.8 * i) / Math.max(1, cols - 1);
      if (character.order === "arcade") {
        pushBox(sink, x, porticoZ + 0.42, 0.55, 0.5, 0.62, lowerH, BRICK_DARK);
      } else {
        pushClassicalColumn(sink, x, porticoZ + 0.42, 0.62, lowerH - 0.4, 0.25, COLUMN_WHITE, { sides: 10, simple: true });
      }
    }
    if (character.order === "arcade") {
      for (let i = 0; i < cols - 1; i += 1) {
        const x = -porticoW * 0.4 + (porticoW * 0.8 * (i + 0.5)) / Math.max(1, cols - 1);
        pushBox(sink, x, frontZ + 0.16, porticoW / cols * 0.58, 0.12, 0.85, 2.8, LAMP_DARK_OR_BRONZE);
        pushBeamBetween(sink, [x - 0.58, 2.65, frontZ + 0.24], [x, 3.1, frontZ + 0.24], 0.13, TRIM_WHITE);
        pushBeamBetween(sink, [x, 3.1, frontZ + 0.24], [x + 0.58, 2.65, frontZ + 0.24], 0.13, TRIM_WHITE);
      }
    }
    pushBox(sink, 0, porticoZ + 0.1, porticoW + 0.42, 3.25, lowerH, lowerH + 0.38, COLUMN_WHITE, true);
    pushLatticeSpan(sink, -porticoW / 2, porticoZ + 1.52, porticoW / 2, porticoZ + 1.52, lowerH + 0.42, 0.78, TRIM_WHITE, 1.15);
    // Upper gallery doors and slender order.
    for (let i = 0; i < cols; i += 1) {
      const x = -porticoW * 0.36 + (porticoW * 0.72 * i) / Math.max(1, cols - 1);
      pushBox(sink, x, frontZ + 0.1, 0.28, 0.16, lowerH + 0.55, h - 1.05, COLUMN_WHITE);
    }
    for (const x of [-w * 0.22, 0, w * 0.22]) {
      pushBox(sink, x, frontZ + 0.13, 1.05, 0.11, lowerH + 0.72, h - 1.42, GLASS);
      pushBox(sink, x, frontZ + 0.1, 1.22, 0.1, lowerH + 0.6, h - 1.28, TRIM_WHITE);
    }
    pushBox(sink, 0, porticoZ + 0.05, porticoW + 0.55, 3.3, h - 1.08, h - 0.54, COLUMN_WHITE);
  }

  pushSteps(sink, 0, frontZ + 2.75, porticoW * 0.78, 2.4, 3, 0.58, STONE);

  const body = new THREE.Mesh(buildGeometry(sink), materials.solid);
  body.castShadow = true;
  body.receiveShadow = true;
  const pavilion = new THREE.Group();
  pavilion.name = `landmark-${spec.id}`;
  pavilion.add(body);
  const faceX = -spec.side * axis.dz;
  const faceZ = spec.side * axis.dx;
  pavilion.rotation.y = Math.atan2(faceX, faceZ);
  const anchor = pavilionVisualAnchor(spec, axis);
  pavilion.position.set(anchor.cx, 0, anchor.cz);
  group.add(pavilion);
}

// Kept as a local constant expression so the arcade recess is dark and warm
// without adding another shared palette entry.
const LAMP_DARK_OR_BRONZE = 0x2c2f36;
