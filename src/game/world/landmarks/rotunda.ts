import * as THREE from "three";
import type { WorldSnapshot } from "@/types/world";
import {
  BRICK,
  BRICK_DARK,
  BRONZE,
  COLUMN_WHITE,
  GLASS,
  LAMP_DARK,
  STONE,
  TRIM_WHITE,
} from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { buildGeometry, createSink } from "../../render/merge";
import { axisYaw, lawnAxis } from "../lawn";
import {
  pushBeamBetween,
  pushBox,
  pushClassicalColumn,
  pushDome,
  pushOrientedBox,
  pushPediment,
  pushPrism,
  pushSteps,
  pushVerticalDisc,
} from "./classical";

function tangentialBox(
  sink: ReturnType<typeof createSink>,
  angle: number,
  radius: number,
  width: number,
  depth: number,
  y0: number,
  y1: number,
  hex: number,
): void {
  const radialX = Math.sin(angle);
  const radialZ = Math.cos(angle);
  const tangentX = Math.cos(angle);
  const tangentZ = -Math.sin(angle);
  pushOrientedBox(
    sink,
    radialX * radius,
    radialZ * radius,
    tangentX,
    tangentZ,
    width,
    depth,
    y0,
    y1,
    hex,
  );
}

function archPanel(
  sink: ReturnType<typeof createSink>,
  angle: number,
  radius: number,
  y0: number,
  width: number,
  height: number,
): void {
  const radialX = Math.sin(angle);
  const radialZ = Math.cos(angle);
  const tangentX = Math.cos(angle);
  const tangentZ = -Math.sin(angle);
  const cx = radialX * radius;
  const cz = radialZ * radius;
  const archRise = width * 0.5;
  const straightH = height - archRise;
  tangentialBox(sink, angle, radius + 0.015, width, 0.09, y0, y0 + straightH + archRise * 0.72, LAMP_DARK);
  tangentialBox(sink, angle, radius + 0.04, width + 0.28, 0.08, y0 - 0.03, y0 + 0.12, TRIM_WHITE);
  for (const side of [-1, 1]) {
    const x = cx + tangentX * side * (width / 2 + 0.08);
    const z = cz + tangentZ * side * (width / 2 + 0.08);
    pushOrientedBox(sink, x, z, tangentX, tangentZ, 0.14, 0.12, y0, y0 + straightH, TRIM_WHITE);
  }
  const segments = 5;
  const centerY = y0 + straightH;
  for (let i = 0; i < segments; i += 1) {
    const a0 = Math.PI - (i / segments) * Math.PI;
    const a1 = Math.PI - ((i + 1) / segments) * Math.PI;
    const p0: [number, number, number] = [
      cx + tangentX * Math.cos(a0) * width * 0.5,
      centerY + Math.sin(a0) * archRise,
      cz + tangentZ * Math.cos(a0) * width * 0.5,
    ];
    const p1: [number, number, number] = [
      cx + tangentX * Math.cos(a1) * width * 0.5,
      centerY + Math.sin(a1) * archRise,
      cz + tangentZ * Math.cos(a1) * width * 0.5,
    ];
    pushBeamBetween(sink, p0, p1, 0.12, TRIM_WHITE);
  }
}

function balustradeRing(sink: ReturnType<typeof createSink>, radius: number, y0: number): void {
  const segments = 44;
  for (let i = 0; i < segments; i += 1) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    const mid = (a0 + a1) / 2;
    // Leave the south stair throat open; the rail otherwise reads as the
    // continuous white terrace edge visible in ground-level views.
    if (Math.abs(Math.atan2(Math.sin(mid), Math.cos(mid))) < 0.48) continue;
    const p0: [number, number, number] = [Math.sin(a0) * radius, y0 + 0.66, Math.cos(a0) * radius];
    const p1: [number, number, number] = [Math.sin(a1) * radius, y0 + 0.66, Math.cos(a1) * radius];
    pushBeamBetween(sink, p0, p1, 0.13, TRIM_WHITE);
    const x = Math.sin(mid) * radius;
    const z = Math.cos(mid) * radius;
    pushBox(sink, x, z, 0.16, 0.16, y0 + 0.1, y0 + 0.58, TRIM_WHITE);
  }
}

/**
 * The Rotunda, modeled as a brick drum on an arcaded raised terrace rather
 * than a colonnaded cylinder. The portico is deliberately deep: its ceiling,
 * shadowed back wall, steps and clock-bearing pediment carry the recognition
 * at walking distance, while smaller carved detail stays as color restraint.
 */
export function buildRotundaLandmark(
  group: THREE.Group,
  position: readonly [number, number],
  world: WorldSnapshot,
  materials: WorldMaterials,
): void {
  const landmark = world.landmarks.find((candidate) => candidate.id === "rotunda");
  const [cx, cz] = landmark?.position ?? position;
  const axis = lawnAxis(world);
  const yaw = axis ? axisYaw(axis) : 0;
  const sink = createSink();

  const terraceY = 1.9;
  const drumR = 10.8;
  const drumTop = 11.05;

  // Raised circular terrace and brick basement story, with the arched white-
  // framed openings that read strongly from the Lawn and the southeast approach.
  pushPrism(sink, 0, 0, 14.1, 14.1, 0, 0.36, 32, STONE, true, true);
  pushPrism(sink, 0, 0, 13.55, 13.55, 0.34, 0.72, 32, STONE, true, true);
  pushPrism(sink, 0, 0, 12.95, 12.95, 0.7, terraceY, 32, BRICK_DARK, false, true);
  for (let i = 0; i < 12; i += 1) {
    const angle = -Math.PI * 0.82 + (i / 11) * Math.PI * 1.64;
    if (Math.abs(angle) < 0.32) continue;
    archPanel(sink, angle, 12.99, 0.82, 1.34, 0.9);
  }
  balustradeRing(sink, 12.72, terraceY + 0.03);

  // Two-story brick drum. Taller lower windows and smaller upper windows keep
  // the brick cylinder legible behind the portico instead of reading as a white wedding cake.
  pushPrism(sink, 0, 0, drumR + 0.12, drumR, terraceY, drumTop, 32, BRICK, false, true);
  for (let row = 0; row < 2; row += 1) {
    const centerY = row === 0 ? 4.75 : 8.0;
    const height = row === 0 ? 2.15 : 1.65;
    for (let i = 0; i < 16; i += 1) {
      const angle = (i / 16) * Math.PI * 2;
      const wrapped = Math.atan2(Math.sin(angle), Math.cos(angle));
      if (Math.abs(wrapped) < 0.58) continue;
      tangentialBox(sink, angle, drumR + 0.08, 1.34, 0.12, centerY - height / 2 - 0.14, centerY + height / 2 + 0.14, TRIM_WHITE);
      tangentialBox(sink, angle, drumR + 0.14, 1.05, 0.12, centerY - height / 2, centerY + height / 2, GLASS);
      tangentialBox(sink, angle, drumR + 0.18, 1.52, 0.16, centerY - height / 2 - 0.28, centerY - height / 2 - 0.12, TRIM_WHITE);
    }
  }

  // Layered circular entablature, then the shorter brick attic drum that the
  // shallow dome actually springs from.
  pushPrism(sink, 0, 0, 11.22, 11.22, drumTop - 0.15, drumTop + 0.22, 32, TRIM_WHITE, false, true);
  pushPrism(sink, 0, 0, 11.48, 11.48, drumTop + 0.2, drumTop + 0.48, 32, COLUMN_WHITE, false, true);
  pushPrism(sink, 0, 0, 10.78, 10.72, drumTop + 0.48, 14.42, 32, BRICK, false, true);
  pushPrism(sink, 0, 0, 10.98, 10.98, 14.35, 14.68, 32, TRIM_WHITE, false, true);
  pushPrism(sink, 0, 0, 11.18, 11.18, 14.66, 14.9, 32, COLUMN_WHITE, false, true);
  pushDome(sink, 0, 0, 10.62, 14.88, 5.65, 36, 10, COLUMN_WHITE);
  pushPrism(sink, 0, 0, 1.28, 1.44, 20.35, 20.85, 16, COLUMN_WHITE, true, true);
  pushPrism(sink, 0, 0, 0.95, 0.12, 20.82, 21.35, 16, COLUMN_WHITE, true, true);

  // Deep hexastyle south portico. Side return columns and a continuous ceiling
  // make the portico read as a room-depth shadow rather than a flat colonnade decal.
  const porticoZ = 12.55;
  pushBox(sink, 0, porticoZ + 0.25, 17.1, 6.2, terraceY - 0.18, terraceY + 0.02, STONE);
  const columnXs = [-6.55, -3.93, -1.31, 1.31, 3.93, 6.55];
  for (const x of columnXs) {
    pushClassicalColumn(sink, x, porticoZ + 1.0, terraceY, 8.35, 0.43, COLUMN_WHITE, { sides: 16 });
  }
  for (const x of [-6.55, 6.55]) {
    pushClassicalColumn(sink, x, porticoZ - 1.55, terraceY, 8.35, 0.4, COLUMN_WHITE, { sides: 14 });
  }
  pushBox(sink, 0, porticoZ - 0.05, 16.4, 5.7, terraceY + 8.02, terraceY + 8.42, TRIM_WHITE, true);
  pushBox(sink, 0, porticoZ - 0.02, 17.0, 6.05, terraceY + 8.4, terraceY + 8.82, COLUMN_WHITE);
  pushBox(sink, 0, porticoZ + 0.04, 17.35, 6.35, terraceY + 8.8, terraceY + 9.18, TRIM_WHITE);
  for (let i = 0; i < 27; i += 1) {
    pushBox(sink, -7.28 + i * 0.56, porticoZ + 3.09, 0.24, 0.16, terraceY + 8.62, terraceY + 8.84, COLUMN_WHITE);
  }
  pushPediment(sink, 0, porticoZ + 0.03, 16.7, 5.8, terraceY + 9.18, terraceY + 12.1, COLUMN_WHITE, 0.18);

  // Clock and hands sit proud of the pediment face; this tiny high-contrast
  // circle is one of the Rotunda's strongest walking-scale cues.
  const clockZ = porticoZ + 2.96;
  pushVerticalDisc(sink, 0, terraceY + 10.45, clockZ + 0.03, 0.72, 16, TRIM_WHITE);
  pushVerticalDisc(sink, 0, terraceY + 10.45, clockZ + 0.085, 0.54, 16, LAMP_DARK);
  pushBeamBetween(sink, [0, terraceY + 10.45, clockZ + 0.12], [0.22, terraceY + 10.66, clockZ + 0.12], 0.045, TRIM_WHITE);
  pushBeamBetween(sink, [0, terraceY + 10.45, clockZ + 0.12], [-0.1, terraceY + 10.26, clockZ + 0.12], 0.04, TRIM_WHITE);

  // Recessed door, fanlight, flanking windows, and a broad seven-step run.
  pushBox(sink, 0, drumR + 0.06, 4.25, 0.18, terraceY, terraceY + 4.65, LAMP_DARK);
  pushBox(sink, 0, drumR + 0.16, 3.15, 0.12, terraceY + 0.12, terraceY + 3.95, BRONZE);
  pushBox(sink, 0, drumR + 0.22, 0.09, 0.1, terraceY + 0.2, terraceY + 3.82, TRIM_WHITE);
  pushBox(sink, 0, drumR + 0.24, 2.8, 0.1, terraceY + 3.85, terraceY + 4.38, GLASS);
  pushBox(sink, -2.28, drumR + 0.17, 0.32, 0.18, terraceY, terraceY + 4.75, TRIM_WHITE);
  pushBox(sink, 2.28, drumR + 0.17, 0.32, 0.18, terraceY, terraceY + 4.75, TRIM_WHITE);
  pushBox(sink, 0, drumR + 0.18, 4.9, 0.2, terraceY + 4.58, terraceY + 4.92, TRIM_WHITE);
  for (const x of [-4.35, 4.35]) {
    pushBox(sink, x, drumR + 0.08, 1.24, 0.14, terraceY + 1.0, terraceY + 3.4, TRIM_WHITE);
    pushBox(sink, x, drumR + 0.16, 0.94, 0.12, terraceY + 1.16, terraceY + 3.24, GLASS);
  }
  pushSteps(sink, 0, porticoZ + 3.05, 15.4, 6.4, 7, terraceY, STONE);

  // Jefferson statue preserved as part of the same vertex-colored draw. Its
  // silhouette is intentionally restrained: plinth, standing figure, head and outheld arm.
  const statueSpot = world.points.find((p) => p.id.includes("jefferson"));
  if (statueSpot) {
    const dx = statueSpot.position[0] - cx;
    const dz = statueSpot.position[1] - cz;
    const lx = dx * Math.cos(yaw) - dz * Math.sin(yaw);
    const lz = dx * Math.sin(yaw) + dz * Math.cos(yaw);
    pushBox(sink, lx, lz, 1.55, 1.55, 0, 1.28, STONE);
    pushPrism(sink, lx, lz, 0.42, 0.32, 1.28, 3.12, 8, BRONZE);
    pushPrism(sink, lx, lz, 0.27, 0.24, 3.08, 3.5, 8, BRONZE);
    pushBeamBetween(sink, [lx - 0.45, 2.55, lz + 0.08], [lx + 0.48, 2.7, lz + 0.34], 0.2, BRONZE);
  }

  const body = new THREE.Mesh(buildGeometry(sink), materials.solid);
  body.name = "landmark-rotunda-body";
  body.castShadow = true;
  body.receiveShadow = true;
  const rotunda = new THREE.Group();
  rotunda.name = "landmark-rotunda";
  rotunda.add(body);
  rotunda.rotation.y = yaw;
  rotunda.position.set(cx, 0, cz);
  group.add(rotunda);
}
