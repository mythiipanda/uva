import * as THREE from "three";
import { BETA_BRIDGE_PAINTS } from "@/game/quests/catalog";
import type { Vec2 } from "@/types/world";
import { BRONZE, CONCRETE, ROAD, ROOF_DARK, STONE, TRIM_WHITE } from "../../materials/palette";
import { applyStylizedLighting, type WorldMaterials } from "../../render/materials";
import { buildGeometry, colorRGB, createSink, mergeStaticGeometries, pushQuad, pushTri, type GeometrySink } from "../../render/merge";
import { pushPolygonCap, pushExtrudedWalls } from "../extrude";
import { ensureCCW } from "../geo";
import type { TerrainSampler } from "../terrain-sampler";
import { pushOrientedBox, pushPrism } from "./classical";
import {
  BETA_BRIDGE_ABUTMENT_WIDTH,
  BETA_BRIDGE_BEARING_PAD_HEIGHT,
  BETA_BRIDGE_OSM_WAY_ID,
  BETA_BRIDGE_PARAPET_THICKNESS,
  BETA_BRIDGE_ROAD_CENTER_OFFSET,
  createBetaBridgeLayout,
  type BetaBridgeLayout,
} from "./beta-bridge-layout";
import { buildBetaRailCorridorLandmark } from "./beta-rail-corridor";

const SIDEWALK_HEX = CONCRETE;
const ASPHALT_HEX = ROAD;
const UNDERSIDE_HEX = ROOF_DARK;
const ABUTMENT_HEX = STONE;
const PARAPET_HEX = TRIM_WHITE;
// The OSM way supplies plan dimensions only. These concrete/steel-section
// proportions are restrained design inference for a short early-roadway
// beam span; they are deliberately not represented as field measurements.
const SOFFIT_HEX = 0xaaa99f;
const BEAM_CONCRETE_HEX = 0x989a91;
const EDGE_BEAM_HEX = 0xa29e92;
const DIAPHRAGM_HEX = 0x92958d;
const BEARING_PAD_HEX = 0x4a4d4b;
const CURB_HEX = 0xb2ac9e;
const ROAD_WIDTH = 6.0;
const DECK_SLAB_THICKNESS = 0.42;
const LONGITUDINAL_BEAM_WIDTH = 0.46;
const EDGE_BEAM_WIDTH = 0.56;
const CURB_WIDTH = 0.14;
const CURB_HEIGHT = 0.13;
const PAINT_PANELS_PER_SIDE = 4;
const PAINT_LAYER_OFFSET = 0.014;
const PYLON_HEIGHT_ABOVE_DECK = 1.52;
const PYLON_BOTTOM_U = 0.62;
const PYLON_BOTTOM_V = 0.68;
const PYLON_TOP_U = 0.56;
const PYLON_TOP_V = 0.6;
const PARAPET_POST_WIDTH_U = 0.28;
const PARAPET_POST_DEPTH = 0.56;

type Sink = GeometrySink;
type PaintRole = "base" | "accent";

interface PaintPlaneSpec {
  readonly role: PaintRole;
  readonly u: number;
  readonly v: number;
  readonly width: number;
  readonly bottomY: number;
  readonly topY: number;
  readonly normalU: number;
  readonly normalV: number;
}

interface PylonPlacement {
  readonly end: -1 | 1;
  readonly side: -1 | 1;
  readonly u: number;
  readonly v: number;
}

interface PaintBayLayout {
  readonly panelPitch: number;
  readonly panelWidth: number;
  readonly firstPanelCenterU: number;
  readonly jointUs: readonly number[];
}

function paintBayLayout(layout: BetaBridgeLayout): PaintBayLayout {
  const usableLength = layout.length - 1.35;
  const panelPitch = usableLength / PAINT_PANELS_PER_SIDE;
  const jointUs: number[] = [];
  for (let joint = 1; joint < PAINT_PANELS_PER_SIDE; joint += 1) {
    jointUs.push(-usableLength / 2 + joint * panelPitch);
  }
  return {
    panelPitch,
    panelWidth: panelPitch - 0.18,
    firstPanelCenterU: -usableLength / 2 + panelPitch * 0.5,
    jointUs,
  };
}

function pushSoffit(sink: Sink, outline: readonly Vec2[], y: number, hex: number): void {
  const ring = ensureCCW(outline);
  const [r, g, b] = colorRGB(hex);
  for (let i = 1; i + 1 < ring.length; i += 1) {
    const a = ring[0]!;
    const c = ring[i]!;
    const d = ring[i + 1]!;
    pushTri(sink, a[0], y, a[1], c[0], y, c[1], d[0], y, d[1], 0, -1, 0, r, g, b);
  }
}

function localRectRing(centerU: number, centerV: number, widthU: number, widthV: number): Vec2[] {
  const hu = widthU / 2;
  const hv = widthV / 2;
  return [
    [centerU - hu, centerV - hv],
    [centerU + hu, centerV - hv],
    [centerU + hu, centerV + hv],
    [centerU - hu, centerV + hv],
  ];
}

function pushLocalBoxSolid(
  sink: Sink,
  centerU: number,
  centerV: number,
  widthU: number,
  widthV: number,
  y0: number,
  y1: number,
  hex: number,
  underside = false,
): void {
  const ring = localRectRing(centerU, centerV, widthU, widthV);
  pushExtrudedWalls(sink, ring, y0, y1, hex);
  pushPolygonCap(sink, ring, undefined, y1, hex);
  if (underside) pushSoffit(sink, ring, y0, hex);
}

function longitudinalBeamCenters(layout: BetaBridgeLayout): readonly number[] {
  // Keep the outer beam lines inside the slightly inset abutment stems so the
  // bearing pads are actually supported rather than cantilevering off the
  // visual/collision abutment volume. The resulting 0.73 m deck-edge inset is
  // plausible for a fascia beam and remains an explicit design inference.
  const abutmentHalfWidth = (layout.width - 0.9) / 2;
  const edgeV = abutmentHalfWidth - EDGE_BEAM_WIDTH / 2;
  const midV = edgeV * 0.54;
  return [-edgeV, -midV, 0, midV, edgeV];
}

function pushHorizontalRect(
  sink: Sink,
  centerU: number,
  centerV: number,
  widthU: number,
  widthV: number,
  y: number,
  hex: number,
): void {
  const [r, g, b] = colorRGB(hex);
  const u0 = centerU - widthU / 2;
  const u1 = centerU + widthU / 2;
  const v0 = centerV - widthV / 2;
  const v1 = centerV + widthV / 2;
  pushQuad(sink, u0, y, v0, u1, y, v0, u1, y, v1, u0, y, v1, 0, 1, 0, r, g, b);
}

function pushTaperedBox(
  sink: Sink,
  centerU: number,
  centerV: number,
  bottomU: number,
  bottomV: number,
  topU: number,
  topV: number,
  y0: number,
  y1: number,
  hex: number,
): void {
  const bhU = bottomU / 2;
  const bhV = bottomV / 2;
  const thU = topU / 2;
  const thV = topV / 2;
  const bottom: Vec2[] = [
    [centerU - bhU, centerV - bhV],
    [centerU + bhU, centerV - bhV],
    [centerU + bhU, centerV + bhV],
    [centerU - bhU, centerV + bhV],
  ];
  const top: Vec2[] = [
    [centerU - thU, centerV - thV],
    [centerU + thU, centerV - thV],
    [centerU + thU, centerV + thV],
    [centerU - thU, centerV + thV],
  ];
  const normals: readonly Vec2[] = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ];
  const [r, g, b] = colorRGB(hex);
  for (let i = 0; i < 4; i += 1) {
    const next = (i + 1) % 4;
    const a = bottom[i]!;
    const c = bottom[next]!;
    const d = top[next]!;
    const e = top[i]!;
    const normal = normals[i]!;
    pushQuad(
      sink,
      a[0], y0, a[1],
      c[0], y0, c[1],
      d[0], y1, d[1],
      e[0], y1, e[1],
      normal[0], 0, normal[1],
      r, g, b,
    );
  }
  pushPolygonCap(sink, top, undefined, y1, hex);
}

function pylonPlacements(layout: BetaBridgeLayout): PylonPlacement[] {
  const placements: PylonPlacement[] = [];
  for (const end of [-1, 1] as const) {
    for (const side of [-1, 1] as const) {
      placements.push({
        end,
        side,
        u: end * (layout.halfLength - 0.34),
        v: side * (layout.halfWidth - BETA_BRIDGE_PARAPET_THICKNESS / 2),
      });
    }
  }
  return placements;
}

function pushPaintPlane(geometries: THREE.BufferGeometry[], spec: PaintPlaneSpec): void {
  const plane = new THREE.PlaneGeometry(spec.width, spec.topY - spec.bottomY);
  plane.rotateY(Math.atan2(spec.normalU, spec.normalV));
  plane.translate(spec.u, (spec.bottomY + spec.topY) / 2, spec.v);
  geometries.push(plane);
}

function paintPlaneSpecs(layout: BetaBridgeLayout): PaintPlaneSpec[] {
  const specs: PaintPlaneSpec[] = [];
  const bays = paintBayLayout(layout);
  const bottomY = layout.deckTopY + 0.17;
  const topY = layout.deckTopY + 0.94;
  const postProjection = (PARAPET_POST_DEPTH - BETA_BRIDGE_PARAPET_THICKNESS) / 2;

  for (const side of [-1, 1] as const) {
    const outerV = side * (layout.halfWidth + PAINT_LAYER_OFFSET);
    const innerV = side * (layout.halfWidth - BETA_BRIDGE_PARAPET_THICKNESS - PAINT_LAYER_OFFSET);
    const outerJointV = side * (layout.halfWidth + postProjection + PAINT_LAYER_OFFSET);
    const innerJointV = side * (layout.halfWidth - BETA_BRIDGE_PARAPET_THICKNESS - postProjection - PAINT_LAYER_OFFSET);
    for (const inner of [false, true] as const) {
      const v = inner ? innerV : outerV;
      const normalV = inner ? -side : side;
      for (let index = 0; index < PAINT_PANELS_PER_SIDE; index += 1) {
        const u = bays.firstPanelCenterU + index * bays.panelPitch;
        specs.push({ role: "base", u, v, width: bays.panelWidth, bottomY, topY, normalU: 0, normalV });
      }
    }

    for (const inner of [false, true] as const) {
      const v = inner ? innerJointV : outerJointV;
      const normalV = inner ? -side : side;
      for (const u of bays.jointUs) {
        specs.push({
          role: "accent",
          u,
          v,
          width: 0.16,
          bottomY: layout.deckTopY + 0.15,
          topY: layout.deckTopY + 0.98,
          normalU: 0,
          normalV,
        });
      }
    }
  }

  for (const end of [-1, 1] as const) {
    for (const side of [-1, 1] as const) {
      specs.push({
        role: "accent",
        u: end * (layout.halfLength + PAINT_LAYER_OFFSET),
        v: side * (layout.halfWidth - BETA_BRIDGE_PARAPET_THICKNESS / 2),
        width: BETA_BRIDGE_PARAPET_THICKNESS * 1.18,
        bottomY,
        topY,
        normalU: end,
        normalV: 0,
      });
    }
  }

  for (const pylon of pylonPlacements(layout)) {
    const shaftBottomY = layout.parapetTopY + 0.03;
    const shaftTopY = layout.deckTopY + PYLON_HEIGHT_ABOVE_DECK - 0.04;
    specs.push({
      role: "accent",
      u: pylon.u + pylon.end * (PYLON_BOTTOM_U / 2 + PAINT_LAYER_OFFSET),
      v: pylon.v,
      width: PYLON_BOTTOM_V * 0.72,
      bottomY: shaftBottomY,
      topY: shaftTopY,
      normalU: pylon.end,
      normalV: 0,
    });
    specs.push({
      role: "accent",
      u: pylon.u,
      v: pylon.v + pylon.side * (PYLON_BOTTOM_V / 2 + PAINT_LAYER_OFFSET),
      width: PYLON_BOTTOM_U * 0.72,
      bottomY: shaftBottomY,
      topY: shaftTopY,
      normalU: 0,
      normalV: pylon.side,
    });
  }
  return specs;
}

function paintPanelGeometry(layout: BetaBridgeLayout, role: PaintRole): THREE.BufferGeometry {
  const geometries: THREE.BufferGeometry[] = [];
  for (const spec of paintPlaneSpecs(layout)) {
    if (spec.role === role) pushPaintPlane(geometries, spec);
  }
  const merged = mergeStaticGeometries(geometries, false);
  for (const geometry of geometries) geometry.dispose();
  return merged;
}

function createPaintMesh(
  layout: BetaBridgeLayout,
  role: PaintRole,
  color: string,
): THREE.Mesh {
  const material = new THREE.MeshLambertMaterial({ color });
  applyStylizedLighting(material);
  const mesh = new THREE.Mesh(paintPanelGeometry(layout, role), material);
  mesh.name = `landmark-beta-bridge-paint-${role}`;
  mesh.userData.betaBridgePaintRole = role;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function meshTriangles(mesh: THREE.Mesh): number {
  const position = mesh.geometry.getAttribute("position");
  return (mesh.geometry.index ? mesh.geometry.index.count : position.count) / 3;
}

export function buildBetaBridgeLandmark(
  group: THREE.Group,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const layout = createBetaBridgeLayout(terrain);
  const bridge = new THREE.Group();
  bridge.name = "landmark-beta-bridge";
  bridge.position.set(layout.center[0], 0, layout.center[1]);
  bridge.rotation.y = layout.yaw;
  bridge.userData.osmWayId = BETA_BRIDGE_OSM_WAY_ID;
  bridge.userData.lengthMeters = layout.length;
  bridge.userData.widthMeters = layout.width;
  bridge.userData.deckTopY = layout.deckTopY;
  bridge.userData.underpassClearanceReferenceY = layout.deckUndersideY;
  bridge.userData.structureEvidence = "OSM plan footprint measured; slab, beam, diaphragm, bearing, and curb proportions are design inference";
  bridge.userData.longitudinalBeamCount = longitudinalBeamCenters(layout).length;
  bridge.userData.bearingPadCount = longitudinalBeamCenters(layout).length * layout.abutments.length;

  const solid = createSink();
  const slabBottomY = layout.deckTopY - DECK_SLAB_THICKNESS;
  const beamBottomY = layout.deckUndersideY;
  const beamTopY = slabBottomY;
  const bearingBottomY = beamBottomY - BETA_BRIDGE_BEARING_PAD_HEIGHT;

  // Measured plan footprint with an explicitly inferred thin structural slab.
  // The old continuous low soffit read as one black lid; here the slab soffit
  // is recessed above a legible beam/diaphragm system while the collision and
  // layout contract still use the measured overall deck thickness.
  pushExtrudedWalls(solid, layout.localFootprint, slabBottomY, layout.deckTopY, SIDEWALK_HEX);
  pushPolygonCap(solid, layout.localFootprint, undefined, layout.deckTopY, SIDEWALK_HEX);
  pushSoffit(solid, layout.localFootprint, slabBottomY, SOFFIT_HEX);

  pushOrientedBox(
    solid,
    0,
    BETA_BRIDGE_ROAD_CENTER_OFFSET,
    1,
    0,
    layout.length + 0.12,
    ROAD_WIDTH,
    layout.deckTopY + 0.006,
    layout.deckTopY + 0.04,
    ASPHALT_HEX,
  );

  const roadwayMin = BETA_BRIDGE_ROAD_CENTER_OFFSET - ROAD_WIDTH / 2;
  const roadwayMax = BETA_BRIDGE_ROAD_CENTER_OFFSET + ROAD_WIDTH / 2;
  for (const side of [-1, 1] as const) {
    const curbCenterV = side < 0 ? roadwayMin - CURB_WIDTH / 2 : roadwayMax + CURB_WIDTH / 2;
    pushLocalBoxSolid(
      solid,
      0,
      curbCenterV,
      layout.length - 0.28,
      CURB_WIDTH,
      layout.deckTopY + 0.034,
      layout.deckTopY + 0.034 + CURB_HEIGHT,
      CURB_HEX,
    );
  }

  const beamCenters = longitudinalBeamCenters(layout);
  const beamLength = layout.length - BETA_BRIDGE_ABUTMENT_WIDTH - 0.28;
  beamCenters.forEach((centerV, index) => {
    const edgeBeam = index === 0 || index === beamCenters.length - 1;
    pushLocalBoxSolid(
      solid,
      0,
      centerV,
      beamLength,
      edgeBeam ? EDGE_BEAM_WIDTH : LONGITUDINAL_BEAM_WIDTH,
      beamBottomY,
      beamTopY,
      edgeBeam ? EDGE_BEAM_HEX : BEAM_CONCRETE_HEX,
      true,
    );
  });

  for (const end of [-1, 1] as const) {
    pushLocalBoxSolid(
      solid,
      end * (layout.halfLength - BETA_BRIDGE_ABUTMENT_WIDTH - 0.24),
      0,
      0.42,
      layout.width - 0.82,
      beamBottomY + 0.02,
      beamTopY,
      DIAPHRAGM_HEX,
      true,
    );
  }
  for (const centerU of [-4.15, 0, 4.15]) {
    pushLocalBoxSolid(
      solid,
      centerU,
      0,
      0.3,
      layout.width - 1.05,
      beamBottomY + 0.04,
      beamTopY,
      DIAPHRAGM_HEX,
      true,
    );
  }

  for (const abutment of layout.abutments) {
    for (const centerV of beamCenters) {
      pushLocalBoxSolid(
        solid,
        abutment.centerU,
        centerV,
        0.68,
        0.62,
        bearingBottomY,
        beamBottomY + 0.025,
        BEARING_PAD_HEX,
      );
    }
  }

  const bays = paintBayLayout(layout);
  for (const side of [-1, 1] as const) {
    pushOrientedBox(
      solid,
      0,
      side * (layout.halfWidth - BETA_BRIDGE_PARAPET_THICKNESS / 2),
      1,
      0,
      layout.length,
      BETA_BRIDGE_PARAPET_THICKNESS,
      layout.deckTopY - 0.32,
      layout.parapetTopY,
      PARAPET_HEX,
    );
    pushOrientedBox(
      solid,
      0,
      side * (layout.halfWidth + 0.015),
      1,
      0,
      layout.length + 0.08,
      0.16,
      layout.deckTopY - 0.48,
      layout.deckTopY + 0.02,
      STONE,
    );
    pushOrientedBox(
      solid,
      0,
      side * (layout.halfWidth - BETA_BRIDGE_PARAPET_THICKNESS / 2),
      1,
      0,
      layout.length + 0.1,
      BETA_BRIDGE_PARAPET_THICKNESS + 0.14,
      layout.parapetTopY - 0.04,
      layout.parapetTopY + 0.1,
      TRIM_WHITE,
    );
    for (const jointU of bays.jointUs) {
      pushOrientedBox(
        solid,
        jointU,
        side * (layout.halfWidth - BETA_BRIDGE_PARAPET_THICKNESS / 2),
        1,
        0,
        PARAPET_POST_WIDTH_U,
        PARAPET_POST_DEPTH,
        layout.deckTopY - 0.02,
        layout.parapetTopY + 0.02,
        TRIM_WHITE,
        false,
      );
    }
  }

  for (const end of [-1, 1] as const) {
    pushOrientedBox(
      solid,
      end * (layout.halfLength + 0.015),
      0,
      0,
      1,
      layout.width + 0.08,
      0.16,
      layout.deckTopY - 0.48,
      layout.deckTopY + 0.02,
      STONE,
    );

    const jointU = end * (layout.halfLength - 0.72);
    pushHorizontalRect(solid, jointU, BETA_BRIDGE_ROAD_CENTER_OFFSET, 0.07, ROAD_WIDTH - 0.24, layout.deckTopY + 0.046, UNDERSIDE_HEX);
    const lowerWidth = roadwayMin + layout.halfWidth;
    const upperWidth = layout.halfWidth - roadwayMax;
    if (lowerWidth > 0.2) {
      pushHorizontalRect(solid, jointU, (-layout.halfWidth + roadwayMin) / 2, 0.07, lowerWidth, layout.deckTopY + 0.008, UNDERSIDE_HEX);
    }
    if (upperWidth > 0.2) {
      pushHorizontalRect(solid, jointU, (roadwayMax + layout.halfWidth) / 2, 0.07, upperWidth, layout.deckTopY + 0.008, UNDERSIDE_HEX);
    }
  }

  for (const abutment of layout.abutments) {
    pushLocalBoxSolid(
      solid,
      abutment.centerU,
      0,
      BETA_BRIDGE_ABUTMENT_WIDTH,
      layout.width - 0.9,
      abutment.bottomY,
      bearingBottomY,
      ABUTMENT_HEX,
    );
    pushLocalBoxSolid(
      solid,
      abutment.centerU - abutment.sign * 0.08,
      0,
      BETA_BRIDGE_ABUTMENT_WIDTH + 0.22,
      layout.width - 0.68,
      bearingBottomY - 0.08,
      bearingBottomY + 0.015,
      STONE,
    );
  }

  for (const pylon of pylonPlacements(layout)) {
    const shaftTopY = layout.deckTopY + PYLON_HEIGHT_ABOVE_DECK;
    pushTaperedBox(
      solid,
      pylon.u,
      pylon.v,
      PYLON_BOTTOM_U,
      PYLON_BOTTOM_V,
      PYLON_TOP_U,
      PYLON_TOP_V,
      layout.deckTopY - 0.02,
      shaftTopY,
      TRIM_WHITE,
    );
    pushPrism(solid, pylon.u, pylon.v, 0.18, 0.09, shaftTopY, shaftTopY + 0.26, 4, BRONZE, true, false);
  }

  const structureGeometry = buildGeometry(solid);
  const structure = new THREE.Mesh(structureGeometry, materials.solid);
  structure.name = "landmark-beta-bridge-structure";
  structure.castShadow = true;
  structure.receiveShadow = true;
  bridge.add(structure);

  const initialPaint = BETA_BRIDGE_PAINTS[0]!;
  const basePaint = createPaintMesh(layout, "base", initialPaint.baseColor);
  const accentPaint = createPaintMesh(layout, "accent", initialPaint.accentColor);
  bridge.add(basePaint);
  bridge.add(accentPaint);
  bridge.userData.triangleCount = meshTriangles(structure) + meshTriangles(basePaint) + meshTriangles(accentPaint);
  group.add(bridge);
  buildBetaRailCorridorLandmark(group, materials, terrain, layout);
}
