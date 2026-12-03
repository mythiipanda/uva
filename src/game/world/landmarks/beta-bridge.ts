import * as THREE from "three";
import { BETA_BRIDGE_PAINTS } from "@/game/quests/catalog";
import type { Vec2 } from "@/types/world";
import { CONCRETE, ROAD, ROOF_DARK, STONE, TRIM_WHITE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { buildGeometry, colorRGB, createSink, mergeStaticGeometries, pushTri, type GeometrySink } from "../../render/merge";
import { pushPolygonCap, pushExtrudedWalls } from "../extrude";
import { ensureCCW } from "../geo";
import type { TerrainSampler } from "../terrain-sampler";
import { pushOrientedBox } from "./classical";
import {
  BETA_BRIDGE_ABUTMENT_WIDTH,
  BETA_BRIDGE_OSM_WAY_ID,
  BETA_BRIDGE_PARAPET_THICKNESS,
  BETA_BRIDGE_ROAD_CENTER_OFFSET,
  createBetaBridgeLayout,
  type BetaBridgeLayout,
} from "./beta-bridge-layout";

const SIDEWALK_HEX = CONCRETE;
const ASPHALT_HEX = ROAD;
const UNDERSIDE_HEX = ROOF_DARK;
const ABUTMENT_HEX = STONE;
const PARAPET_HEX = TRIM_WHITE;
const PAINT_PANELS_PER_SIDE = 4;

type Sink = GeometrySink;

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

function paintPanelGeometry(layout: BetaBridgeLayout, role: "base" | "accent"): THREE.BufferGeometry {
  const geometries: THREE.BufferGeometry[] = [];
  const usableLength = layout.length - 1.1;
  const panelPitch = usableLength / PAINT_PANELS_PER_SIDE;
  const panelWidth = panelPitch - 0.07;
  const height = 0.82;
  const centerY = layout.deckTopY + 0.57;
  for (const side of [-1, 1] as const) {
    for (let index = 0; index < PAINT_PANELS_PER_SIDE; index += 1) {
      const panelRole = index % 2 === 0 ? "base" : "accent";
      if (panelRole !== role) continue;
      const u = -usableLength / 2 + (index + 0.5) * panelPitch;
      const v = side * (layout.halfWidth + 0.032);
      const panel = new THREE.BoxGeometry(panelWidth, height, 0.055);
      panel.translate(u, centerY, v);
      geometries.push(panel);
    }
  }
  const merged = mergeStaticGeometries(geometries, false);
  for (const geometry of geometries) geometry.dispose();
  return merged;
}

function createPaintMesh(
  layout: BetaBridgeLayout,
  role: "base" | "accent",
  color: string,
): THREE.Mesh {
  const material = new THREE.MeshLambertMaterial({ color });
  const mesh = new THREE.Mesh(paintPanelGeometry(layout, role), material);
  mesh.name = `landmark-beta-bridge-paint-${role}`;
  mesh.userData.betaBridgePaintRole = role;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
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

  const solid = createSink();
  pushExtrudedWalls(solid, layout.localFootprint, layout.deckUndersideY, layout.deckTopY, SIDEWALK_HEX);
  pushPolygonCap(solid, layout.localFootprint, undefined, layout.deckTopY, SIDEWALK_HEX);
  pushSoffit(solid, layout.localFootprint, layout.deckUndersideY, UNDERSIDE_HEX);

  pushOrientedBox(
    solid,
    0,
    BETA_BRIDGE_ROAD_CENTER_OFFSET,
    1,
    0,
    layout.length + 0.12,
    6.0,
    layout.deckTopY + 0.006,
    layout.deckTopY + 0.04,
    ASPHALT_HEX,
  );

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
  }

  for (const abutment of layout.abutments) {
    pushOrientedBox(
      solid,
      abutment.centerU,
      0,
      1,
      0,
      BETA_BRIDGE_ABUTMENT_WIDTH,
      layout.width - 0.9,
      abutment.bottomY,
      layout.deckUndersideY + 0.04,
      ABUTMENT_HEX,
    );
  }

  const structure = new THREE.Mesh(buildGeometry(solid), materials.solid);
  structure.name = "landmark-beta-bridge-structure";
  structure.castShadow = true;
  structure.receiveShadow = true;
  bridge.add(structure);

  const initialPaint = BETA_BRIDGE_PAINTS[0]!;
  bridge.add(createPaintMesh(layout, "base", initialPaint.baseColor));
  bridge.add(createPaintMesh(layout, "accent", initialPaint.accentColor));
  bridge.userData.triangleCount = solid.triangleCount + 96;
  group.add(bridge);
}
