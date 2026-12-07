import type { Vec2 } from "@/types/world";
import { ensureCCW, majorAxis } from "../geo";
import type { TerrainSampler } from "../terrain-sampler";

export const BETA_BRIDGE_OSM_WAY_ID = 1282280413;
export const BETA_BRIDGE_OSM_POLYGON: readonly Vec2[] = [
  [134.9, -449.9],
  [149.2, -443.1],
  [140.6, -424.9],
  [126.3, -431.7],
];

export const BETA_BRIDGE_ROAD_CENTER_OFFSET = -1.25;
export const BETA_BRIDGE_DECK_THICKNESS = 1.35;
export const BETA_BRIDGE_PARAPET_HEIGHT = 1.08;
export const BETA_BRIDGE_PARAPET_THICKNESS = 0.46;
export const BETA_BRIDGE_ABUTMENT_WIDTH = 1.7;
export const BETA_BRIDGE_BEARING_PAD_HEIGHT = 0.16;

export interface BetaBridgeAbutment {
  readonly sign: -1 | 1;
  readonly centerU: number;
  readonly width: number;
  readonly bottomY: number;
}

export interface BetaBridgeLayout {
  readonly center: Vec2;
  readonly footprint: Vec2[];
  readonly localFootprint: Vec2[];
  readonly ux: number;
  readonly uz: number;
  readonly vx: number;
  readonly vz: number;
  readonly yaw: number;
  readonly length: number;
  readonly width: number;
  readonly halfLength: number;
  readonly halfWidth: number;
  readonly deckTopY: number;
  readonly deckUndersideY: number;
  readonly parapetTopY: number;
  readonly abutments: readonly BetaBridgeAbutment[];
}

export interface BetaBridgeCollisionVolume {
  readonly id: string;
  readonly points: Vec2[];
  readonly bottomY: number;
  readonly topY: number;
  readonly passUnder: boolean;
}

type BetaBridgeFrame = Pick<BetaBridgeLayout, "center" | "ux" | "uz" | "vx" | "vz">;

export function betaBridgeLocalToWorld(layout: BetaBridgeFrame, u: number, v: number): Vec2 {
  return [
    layout.center[0] + layout.ux * u + layout.vx * v,
    layout.center[1] + layout.uz * u + layout.vz * v,
  ];
}

export function betaBridgeWorldToLocal(layout: BetaBridgeFrame, x: number, z: number): Vec2 {
  const dx = x - layout.center[0];
  const dz = z - layout.center[1];
  return [dx * layout.ux + dz * layout.uz, dx * layout.vx + dz * layout.vz];
}

export function betaBridgeOrientedRing(
  layout: BetaBridgeLayout,
  centerU: number,
  centerV: number,
  widthU: number,
  widthV: number,
): Vec2[] {
  const hu = widthU / 2;
  const hv = widthV / 2;
  return [
    betaBridgeLocalToWorld(layout, centerU - hu, centerV - hv),
    betaBridgeLocalToWorld(layout, centerU + hu, centerV - hv),
    betaBridgeLocalToWorld(layout, centerU + hu, centerV + hv),
    betaBridgeLocalToWorld(layout, centerU - hu, centerV + hv),
  ];
}

function sampleAbutmentBottom(
  terrain: TerrainSampler | undefined,
  layout: BetaBridgeFrame & { halfWidth: number; deckUndersideY: number },
  centerU: number,
  width: number,
): number {
  if (!terrain?.hasTerrain) return 0;
  const innerU = centerU - Math.sign(centerU) * width * 0.5;
  const outerU = centerU + Math.sign(centerU) * width * 0.5;
  let lowest = Infinity;
  for (const u of [innerU, centerU, outerU]) {
    for (const v of [-layout.halfWidth + 0.45, 0, layout.halfWidth - 0.45]) {
      const [x, z] = betaBridgeLocalToWorld(layout, u, v);
      lowest = Math.min(lowest, terrain.sampleHeight(x, z));
    }
  }
  return Math.min(lowest - 0.25, layout.deckUndersideY - 0.25);
}

export function createBetaBridgeLayout(terrain?: TerrainSampler): BetaBridgeLayout {
  const footprint = ensureCCW(BETA_BRIDGE_OSM_POLYGON);
  const axis = majorAxis(footprint);
  let ux = axis.dirX;
  let uz = axis.dirZ;
  if (uz > 0 || (Math.abs(uz) < 1e-8 && ux < 0)) {
    ux = -ux;
    uz = -uz;
  }
  const vx = uz;
  const vz = -ux;
  const center = axis.center;
  const halfLength = axis.halfLength;
  const halfWidth = axis.halfWidth;
  const base = {
    center,
    footprint,
    ux,
    uz,
    vx,
    vz,
    yaw: Math.atan2(-uz, ux),
    length: halfLength * 2,
    width: halfWidth * 2,
    halfLength,
    halfWidth,
    deckTopY: 0,
    deckUndersideY: 0,
    parapetTopY: 0,
  };

  let deckTopY = 2.35;
  if (terrain?.hasTerrain) {
    const approachU = halfLength + 0.45;
    const south = betaBridgeLocalToWorld(base, -approachU, BETA_BRIDGE_ROAD_CENTER_OFFSET);
    const north = betaBridgeLocalToWorld(base, approachU, BETA_BRIDGE_ROAD_CENTER_OFFSET);
    deckTopY = Math.max(terrain.sampleHeight(south[0], south[1]), terrain.sampleHeight(north[0], north[1])) + 0.03;
  }
  const deckUndersideY = deckTopY - BETA_BRIDGE_DECK_THICKNESS;
  const parapetTopY = deckTopY + BETA_BRIDGE_PARAPET_HEIGHT;
  const vertical = { ...base, deckTopY, deckUndersideY, parapetTopY };
  const abutments = ([-1, 1] as const).map((sign) => {
    const centerU = sign * (halfLength - BETA_BRIDGE_ABUTMENT_WIDTH / 2);
    return {
      sign,
      centerU,
      width: BETA_BRIDGE_ABUTMENT_WIDTH,
      bottomY: sampleAbutmentBottom(terrain, vertical, centerU, BETA_BRIDGE_ABUTMENT_WIDTH),
    };
  });
  const localFootprint = footprint.map(([x, z]): Vec2 => betaBridgeWorldToLocal(vertical, x, z));
  return { ...vertical, abutments, localFootprint };
}

export function createBetaBridgeCollisionVolumes(layout: BetaBridgeLayout): BetaBridgeCollisionVolume[] {
  const volumes: BetaBridgeCollisionVolume[] = [
    {
      id: "beta-bridge-deck",
      points: ensureCCW(layout.footprint),
      bottomY: layout.deckUndersideY,
      topY: layout.deckTopY,
      passUnder: true,
    },
  ];
  for (const side of [-1, 1] as const) {
    volumes.push({
      id: `beta-bridge-parapet-${side < 0 ? "east" : "west"}`,
      points: betaBridgeOrientedRing(
        layout,
        0,
        side * (layout.halfWidth - BETA_BRIDGE_PARAPET_THICKNESS / 2),
        layout.length,
        BETA_BRIDGE_PARAPET_THICKNESS,
      ),
      bottomY: layout.deckTopY - 0.2,
      topY: layout.parapetTopY,
      passUnder: true,
    });
  }
  for (const abutment of layout.abutments) {
    volumes.push({
      id: `beta-bridge-abutment-${abutment.sign < 0 ? "south" : "north"}`,
      points: betaBridgeOrientedRing(layout, abutment.centerU, 0, abutment.width, layout.width - 0.9),
      bottomY: abutment.bottomY,
      topY: layout.deckUndersideY + 0.04,
      passUnder: false,
    });
  }
  return volumes;
}
