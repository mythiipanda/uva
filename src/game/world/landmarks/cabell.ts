import * as THREE from "three";
import type { WorldSnapshot } from "@/types/world";
import {
  BRICK,
  BRICK_DARK,
  COLUMN_WHITE,
  GLASS,
  LAMP_DARK,
  ROOF_SLATE,
  STONE,
  TRIM_WHITE,
  WOOD_AREA,
} from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { buildGeometry, createSink } from "../../render/merge";
import { pushHipRoof } from "../extrude";
import { pushLocalClassicalWindow } from "../architecture-details";
import { axisYaw, lawnAxis } from "../lawn";
import {
  pushBeamBetween,
  pushBox,
  pushClassicalColumn,
  pushLatticeSpan,
  pushPediment,
  pushSteps,
} from "./classical";

function acroterion(sink: ReturnType<typeof createSink>, x: number, y: number, z: number, scale: number): void {
  pushBox(sink, x, z, 0.52 * scale, 0.32 * scale, y, y + 0.28 * scale, TRIM_WHITE);
  pushBeamBetween(sink, [x, y + 0.22 * scale, z], [x, y + 1.0 * scale, z], 0.15 * scale, TRIM_WHITE);
  for (const side of [-1, 1]) {
    pushBeamBetween(sink, [x, y + 0.52 * scale, z], [x + side * 0.42 * scale, y + 0.88 * scale, z], 0.12 * scale, TRIM_WHITE);
  }
}

/**
 * Old Cabell Hall as Stanford White's broad temple front closing the Lawn:
 * six colossal Ionic columns, a sculptured pediment, two clear window floors,
 * shallow full-width steps, and lower flanking masses instead of one deep box.
 */
export function buildCabellLandmark(
  group: THREE.Group,
  position: readonly [number, number],
  world: WorldSnapshot,
  materials: WorldMaterials,
): void {
  const landmark = world.landmarks.find((candidate) => candidate.id === "old-cabell-hall");
  const [cx, cz] = landmark?.position ?? position;
  const axis = lawnAxis(world);
  const yaw = axis ? axisYaw(axis) + Math.PI : 0;
  const sink = createSink();

  const coreW = 42;
  const coreD = 18;
  const coreH = 11.45;
  const frontZ = coreD / 2;
  const wingW = 12;
  const wingD = 15;

  // Plinth, central auditorium/front block, lower side wings, and a rear mass
  // that acknowledges the deep OSM footprint without letting it dominate the facade.
  pushBox(sink, 0, -0.4, 68, 19.5, 0, 0.62, STONE);
  pushBox(sink, 0, 0, coreW, coreD, 0.55, coreH, BRICK);
  for (const side of [-1, 1]) {
    const x = side * (coreW / 2 + wingW / 2 - 0.35);
    pushBox(sink, x, -1.3, wingW, wingD, 0.55, 7.15, BRICK);
    pushBox(sink, x, -1.3, wingW + 0.28, wingD + 0.28, 6.85, 7.35, TRIM_WHITE);
    pushHipRoof(sink, [
      [x - wingW / 2, -1.3 - wingD / 2],
      [x + wingW / 2, -1.3 - wingD / 2],
      [x + wingW / 2, -1.3 + wingD / 2],
      [x - wingW / 2, -1.3 + wingD / 2],
    ], 7.35, 1.25, ROOF_SLATE);
    pushBox(sink, side * (coreW / 2 - 0.42), frontZ + 0.03, 0.55, 0.22, 0.6, coreH - 0.7, TRIM_WHITE);
    pushBox(sink, side * (coreW / 2 + wingW - 1.0), frontZ - 1.1, 0.42, 0.2, 0.62, 6.75, TRIM_WHITE);
  }
  pushBox(sink, 0, -18.3, 35, 23, 0.55, 13.0, BRICK_DARK);
  pushHipRoof(sink, [[-17.5, -29.8], [17.5, -29.8], [17.5, -6.8], [-17.5, -6.8]], 13.0, 2.0, ROOF_SLATE);

  // Horizontal white ordering: water table, piano nobile band, fascia and the
  // strong continuous architrave beneath the pediment.
  pushBox(sink, 0, frontZ + 0.05, coreW + 0.4, 0.22, 1.15, 1.42, TRIM_WHITE);
  pushBox(sink, 0, frontZ + 0.06, coreW + 0.2, 0.2, 5.72, 5.92, TRIM_WHITE);
  pushBox(sink, 0, frontZ + 0.08, coreW + 0.35, 0.24, 9.1, 9.48, TRIM_WHITE);
  pushBox(sink, 0, frontZ + 0.15, coreW + 0.6, 0.38, 9.46, 10.05, COLUMN_WHITE);
  // The inscription is deliberately a quiet value shift rather than fake tiny letters.
  pushBox(sink, 0, frontZ + 0.36, 25.5, 0.08, 9.57, 9.86, STONE);

  // Deep hexastyle portico: six columns, side returns, a shadowed ceiling and
  // a projecting pediment spanning the central temple front.
  const colZ = frontZ + 2.45;
  for (let i = 0; i < 6; i += 1) {
    const x = -12.4 + i * 4.96;
    pushClassicalColumn(sink, x, colZ, 1.18, 8.18, 0.43, COLUMN_WHITE, { sides: 16 });
    // Volute ears give the Ionic capital its sideways silhouette at 20-60 m.
    pushBox(sink, x, colZ, 1.08, 0.34, 8.96, 9.22, COLUMN_WHITE);
  }
  pushBox(sink, 0, frontZ + 1.25, 30.6, 4.6, 8.86, 9.28, TRIM_WHITE, true);
  pushBox(sink, 0, frontZ + 1.32, 31.6, 5.05, 9.24, 10.14, COLUMN_WHITE);
  pushBox(sink, 0, frontZ + 1.42, 32.1, 5.35, 10.1, 10.55, TRIM_WHITE);
  pushPediment(sink, 0, frontZ + 1.42, 31.6, 5.15, 10.55, 14.05, COLUMN_WHITE, 0.2);

  // Restrained pediment relief: a few shallow light masses break the tympanum
  // without pretending to reproduce Zolnay's figures at gameplay distance.
  const reliefZ = frontZ + 4.04;
  for (const [x, y, w] of [[0, 11.55, 1.4], [-3.2, 11.32, 1.9], [3.1, 11.32, 1.8], [-6.1, 11.12, 1.35], [6.0, 11.12, 1.35]] as const) {
    pushBox(sink, x, reliefZ, w, 0.09, y, y + 0.62, TRIM_WHITE);
    pushBeamBetween(sink, [x - w * 0.35, y + 0.52, reliefZ + 0.06], [x + w * 0.36, y + 0.18, reliefZ + 0.06], 0.11, STONE);
  }
  acroterion(sink, 0, 14.0, frontZ + 1.45, 0.82);
  acroterion(sink, -15.25, 10.56, frontZ + 1.45, 0.54);
  acroterion(sink, 15.25, 10.56, frontZ + 1.45, 0.54);

  // Door, transom and the characteristic two-floor rhythm: tall lower sash
  // windows, smaller square upper windows, all recessed behind the column screen.
  pushBox(sink, 0, frontZ + 0.08, 3.15, 0.2, 1.18, 4.72, TRIM_WHITE);
  pushBox(sink, 0, frontZ + 0.18, 2.45, 0.13, 1.32, 3.82, COLUMN_WHITE);
  pushBox(sink, 0, frontZ + 0.25, 0.08, 0.1, 1.38, 3.76, STONE);
  pushBox(sink, 0, frontZ + 0.22, 2.28, 0.1, 3.82, 4.48, GLASS);
  for (const x of [-9.8, -4.9, 4.9, 9.8]) {
    pushLocalClassicalWindow(sink, x, frontZ + 0.03, 1, 0, 0, 1, 3.46, 1.22, 2.55, 4000 + Math.round(x * 10));
  }
  for (const x of [-14.9, -9.8, -4.9, 4.9, 9.8, 14.9]) {
    pushLocalClassicalWindow(sink, x, frontZ + 0.03, 1, 0, 0, 1, 7.34, 1.22, 1.32, 4100 + Math.round(x * 10));
  }
  for (const side of [-1, 1]) {
    for (const xLocal of [-0.24, 0.24]) {
      const x = side * (coreW / 2 + wingW / 2 - 0.35) + xLocal * wingW;
      pushLocalClassicalWindow(sink, x, frontZ - 1.05, 1, 0, 0, 1, 3.55, 0.95, 1.72, 4300 + side * 31 + Math.round(xLocal * 100));
    }
  }

  // A low balustrade at the outer landing edge and a broad shallow stair run
  // keep the Homer/statue foreground relationship legible from the Lawn.
  pushLatticeSpan(sink, -16.5, frontZ + 4.15, 16.5, frontZ + 4.15, 1.22, 0.66, TRIM_WHITE, 2.0);
  pushSteps(sink, 0, frontZ + 4.2, 34.5, 5.4, 6, 1.18, STONE);

  const body = new THREE.Mesh(buildGeometry(sink), materials.solid);
  body.name = "landmark-old-cabell-hall-body";
  body.castShadow = true;
  body.receiveShadow = true;
  const cabell = new THREE.Group();
  cabell.name = "landmark-old-cabell-hall";
  cabell.add(body);
  cabell.rotation.y = yaw;
  cabell.position.set(cx, 0, cz);
  group.add(cabell);
}
