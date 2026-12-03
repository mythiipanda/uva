import * as THREE from "three";
import type { WorldSnapshot } from "@/types/world";
import {
  BRICK,
  BRICK_DARK,
  COLUMN_WHITE,
  GLASS,
  ROOF_SLATE,
  STONE,
  TRIM_WHITE,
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
  pushDentilCourse,
  pushLatticeSpan,
  pushRecessedPediment,
  pushSteps,
} from "./classical";

export const CABELL_FRONT_ELEVATION_EVIDENCE = {
  source: "Front elevation of Cabell Hall (Academical Building), McKim, Mead & White, 1898, University Archives RG-31/1/2:2.872",
  porticoToCentralBlockWidthRatio: 0.43,
  pedimentRiseToSpanRatio: 0.145,
  highEntablatureRatioToColumnHeight: 0.3,
} as const;

const INSCRIPTION_STONE = 0xcfc6b8;

export const CABELL_TEMPLE_FRONT = {
  centralBlockWidth: 42,
  porticoWidth: 18.35,
  pedimentWidth: 18.0,
  columnSpacing: 3.05,
  columnRadius: 0.38,
  columnHeight: 8.18,
  columnBaseY: 1.18,
  entablatureBaseY: 9.16,
  entablatureTopY: 11.32,
  pedimentApexY: 13.96,
  tympanumRecessDepth: 0.3,
  tympanumReveal: 0.48,
  columnProjection: 2.45,
} as const;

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

  const coreW = CABELL_TEMPLE_FRONT.centralBlockWidth;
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
  pushBox(sink, 0, frontZ + 0.1, coreW + 0.3, 0.24, 9.08, 9.42, TRIM_WHITE);
  pushBox(sink, 0, frontZ + 0.08, coreW + 0.1, 0.18, 9.4, 10.22, COLUMN_WHITE);
  pushBox(sink, 0, frontZ + 0.14, coreW + 0.35, 0.3, 10.18, 10.42, TRIM_WHITE);
  pushDentilCourse(sink, 0, frontZ + 0.22, coreW, 10.28, 10.54, 0.32, COLUMN_WHITE, 0.82);
  pushBox(sink, 0, frontZ + 0.2, coreW + 0.5, 0.38, 10.52, 10.86, COLUMN_WHITE);
  pushBox(sink, 0, frontZ + 0.3, coreW + 0.65, 0.52, 10.82, 11.27, TRIM_WHITE);

  // Deep hexastyle portico: six columns, side returns, a shadowed ceiling and
  // a projecting pediment spanning the central temple front.
  const temple = CABELL_TEMPLE_FRONT;
  const colZ = frontZ + temple.columnProjection;
  const columnSpan = temple.columnSpacing * 5;
  for (let i = 0; i < 6; i += 1) {
    const x = -columnSpan / 2 + i * temple.columnSpacing;
    pushClassicalColumn(sink, x, colZ, temple.columnBaseY, temple.columnHeight, temple.columnRadius, COLUMN_WHITE, { sides: 16 });
    // Volute ears give the Ionic capital its sideways silhouette at 20-60 m.
    pushBox(sink, x, colZ, temple.columnRadius * 2.85, 0.34, 8.96, 9.22, COLUMN_WHITE);
  }
  pushBox(sink, 0, frontZ + 1.28, temple.porticoWidth - 1.05, 4.45, 8.86, temple.entablatureBaseY, TRIM_WHITE, true);
  for (const z of [frontZ + 0.28, frontZ + 1.38, frontZ + 2.48, frontZ + 3.35]) {
    pushBox(sink, 0, z, temple.porticoWidth - 1.2, 0.14, 8.72, 8.91, COLUMN_WHITE);
  }
  for (const x of [-temple.columnSpacing * 1.5, 0, temple.columnSpacing * 1.5]) {
    pushBox(sink, x, frontZ + 1.2, 0.14, 4.2, 8.74, 8.93, TRIM_WHITE);
  }
  pushBox(sink, 0, frontZ + 1.36, temple.porticoWidth - 0.75, 4.65, 9.14, 9.44, TRIM_WHITE);
  pushBox(sink, 0, frontZ + 1.38, temple.porticoWidth - 0.55, 4.82, 9.42, 9.72, COLUMN_WHITE);
  pushBox(sink, 0, frontZ + 1.4, temple.porticoWidth - 0.35, 4.98, 9.7, 10.28, TRIM_WHITE);
  // The inscription is deliberately a quiet value shift rather than fake tiny letters.
  pushBox(sink, 0, frontZ + 3.93, 12.8, 0.08, 9.83, 10.15, INSCRIPTION_STONE);
  pushBox(sink, 0, frontZ + 1.44, temple.porticoWidth - 0.2, 5.18, 10.26, 10.52, COLUMN_WHITE);
  pushDentilCourse(sink, 0, frontZ + 4.12, temple.porticoWidth - 0.45, 10.35, 10.62, 0.32, COLUMN_WHITE, 0.68);
  pushBox(sink, 0, frontZ + 1.48, temple.porticoWidth, 5.42, 10.52, 10.82, TRIM_WHITE);
  pushBox(sink, 0, frontZ + 1.53, temple.porticoWidth + 0.2, 5.68, 10.8, 11.12, COLUMN_WHITE);
  pushBox(sink, 0, frontZ + 1.58, temple.porticoWidth + 0.35, 5.86, 11.12, temple.entablatureTopY, TRIM_WHITE);
  pushRecessedPediment(sink, 0, frontZ + 1.58, temple.pedimentWidth, 5.55, temple.entablatureTopY, temple.pedimentApexY, COLUMN_WHITE, {
    rakingCornice: 0.22,
    recessDepth: temple.tympanumRecessDepth,
    reveal: temple.tympanumReveal,
    tympanumHex: STONE,
  });

  // Restrained pediment relief: a few shallow light masses break the tympanum
  // without pretending to reproduce Zolnay's figures at gameplay distance.
  const reliefZ = frontZ + 4.09;
  for (const [x, y, w] of [[0, 12.03, 1.15], [-2.2, 11.96, 1.35], [2.2, 11.96, 1.35], [-3.8, 11.86, 1.0], [3.8, 11.86, 1.0]] as const) {
    pushBox(sink, x, reliefZ, w, 0.09, y, y + 0.52, TRIM_WHITE);
    pushBeamBetween(sink, [x - w * 0.35, y + 0.44, reliefZ + 0.06], [x + w * 0.36, y + 0.15, reliefZ + 0.06], 0.09, TRIM_WHITE);
  }
  acroterion(sink, 0, temple.pedimentApexY - 0.02, frontZ + 1.58, 0.72);
  acroterion(sink, -temple.pedimentWidth / 2 + 0.35, temple.entablatureTopY - 0.02, frontZ + 1.58, 0.48);
  acroterion(sink, temple.pedimentWidth / 2 - 0.35, temple.entablatureTopY - 0.02, frontZ + 1.58, 0.48);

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
