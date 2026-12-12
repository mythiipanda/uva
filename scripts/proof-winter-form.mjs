import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import * as THREE from "three";
import {
  buildWinterBranchSkeleton,
  buildWinterWoodGeometry,
  CANOPY_ARCHETYPES,
  planTreeRender,
} from "../src/game/world/vegetation.ts";
import { treePlacement } from "../src/game/world/tree-evidence.ts";
import { hashString, mulberry32 } from "../src/game/world/geo.ts";

const [outDir = ".artifacts/r1winterform1"] = process.argv.slice(2);
const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const tree = world.points.find((point) => point.id === "n3465746670");
if (!tree) throw new Error("pinned winter-form pilot n3465746670 unavailable");

function quantile(values, q) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) * q)] ?? 0;
}
function round(value, digits = 6) {
  return Number(value.toFixed(digits));
}

function pilotMatrix() {
  const plan = planTreeRender(tree, 0, treePlacement(tree));
  const yawRng = mulberry32(hashString(`${tree.id}:yaw`));
  const yaw = yawRng() * Math.PI * 2;
  yawRng();
  yawRng();
  const crownRng = mulberry32(hashString(`${tree.id}:crown-pose`));
  const euler = new THREE.Euler((crownRng() - 0.5) * 0.025 + plan.canopyLeanX, yaw + plan.canopyYawOffset, (crownRng() - 0.5) * 0.025 + plan.canopyLeanZ);
  const quaternion = new THREE.Quaternion().setFromEuler(euler);
  const spec = CANOPY_ARCHETYPES[plan.archetype];
  const crownScaleBase = plan.targetCrownRadiusMeters / spec.referenceCrownRadiusMeters;
  const scale = new THREE.Vector3(
    (plan.targetCrownRadiusMeters / 1.9) * (plan.canopyXScale / crownScaleBase),
    plan.targetHeightMeters / 5.6,
    (plan.targetCrownRadiusMeters / 1.9) * (plan.canopyZScale / crownScaleBase),
  );
  const matrix = new THREE.Matrix4().compose(new THREE.Vector3(), quaternion, scale);
  const mirror = (hashString(`${tree.id}:winter-mirror`) & 1) !== 0;
  if (mirror) {
    const elements = matrix.elements;
    elements[0] *= -1;
    elements[1] *= -1;
    elements[2] *= -1;
  }
  return { plan, euler, scale, matrix, mirror };
}

function rasterMeasure(geometries, instance, cameraYaw, verticalSpan = [0.25, 0.9], res = 256) {
  const masks = new Map(geometries.map(({ role }) => [role, new Uint8Array(res * res)]));
  const union = new Uint8Array(res * res);
  const right = new THREE.Vector3(Math.cos(cameraYaw), 0, -Math.sin(cameraYaw));
  for (const { role, geometry } of geometries) {
    const position = geometry.getAttribute("position");
    const index = geometry.index;
    const points = [];
    for (let i = 0; i < position.count; i += 1) {
      const point = new THREE.Vector3(position.getX(i), position.getY(i), position.getZ(i)).applyMatrix4(instance.matrix);
      const nx = point.dot(right) / (0.88 * instance.plan.targetCrownRadiusMeters);
      const ny = ((point.y / instance.plan.targetHeightMeters) - (verticalSpan[0] + verticalSpan[1]) / 2) / ((verticalSpan[1] - verticalSpan[0]) / 2);
      points.push([nx, ny]);
    }
    const triangleCount = index ? index.count / 3 : position.count / 3;
    const mask = masks.get(role);
    for (let triangle = 0; triangle < triangleCount; triangle += 1) {
      const ia = index ? index.getX(triangle * 3) : triangle * 3;
      const ib = index ? index.getX(triangle * 3 + 1) : triangle * 3 + 1;
      const ic = index ? index.getX(triangle * 3 + 2) : triangle * 3 + 2;
      const a = points[ia];
      const b = points[ib];
      const c = points[ic];
      const minX = Math.min(a[0], b[0], c[0]);
      const maxX = Math.max(a[0], b[0], c[0]);
      const minY = Math.min(a[1], b[1], c[1]);
      const maxY = Math.max(a[1], b[1], c[1]);
      const x0 = Math.max(0, Math.floor(((minX + 1) / 2) * (res - 1)));
      const x1 = Math.min(res - 1, Math.ceil(((maxX + 1) / 2) * (res - 1)));
      const y0 = Math.max(0, Math.floor(((minY + 1) / 2) * (res - 1)));
      const y1 = Math.min(res - 1, Math.ceil(((maxY + 1) / 2) * (res - 1)));
      const denominator = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
      if (Math.abs(denominator) < 1e-9) continue;
      for (let py = y0; py <= y1; py += 1) {
        for (let px = x0; px <= x1; px += 1) {
          const x = (px / (res - 1)) * 2 - 1;
          const y = (py / (res - 1)) * 2 - 1;
          if (x * x + y * y > 1) continue;
          const w0 = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / denominator;
          const w1 = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / denominator;
          const w2 = 1 - w0 - w1;
          if (w0 >= 0 && w1 >= 0 && w2 >= 0) {
            const at = py * res + px;
            mask[at] = 1;
            union[at] = 1;
          }
        }
      }
    }
  }
  let inside = 0;
  let hit = 0;
  let annulusInside = 0;
  let annulusHit = 0;
  const byRole = {};
  for (const [role, mask] of masks) {
    let roleHit = 0;
    for (let py = 0; py < res; py += 1) {
      for (let px = 0; px < res; px += 1) {
        const x = (px / (res - 1)) * 2 - 1;
        const y = (py / (res - 1)) * 2 - 1;
        if (x * x + y * y <= 1) roleHit += mask[py * res + px];
      }
    }
    byRole[role] = roleHit;
  }
  for (let py = 0; py < res; py += 1) {
    for (let px = 0; px < res; px += 1) {
      const x = (px / (res - 1)) * 2 - 1;
      const y = (py / (res - 1)) * 2 - 1;
      const radiusSquared = x * x + y * y;
      if (radiusSquared <= 1) {
        inside += 1;
        hit += union[py * res + px];
        if (radiusSquared >= 0.75 * 0.75) {
          annulusInside += 1;
          annulusHit += union[py * res + px];
        }
      }
    }
  }
  return {
    occupancy: round(hit / inside, 7),
    structuralOccupancy: round(byRole.structural / inside, 7),
    twigOccupancy: round((byRole.twig ?? 0) / inside, 7),
    outerAnnulusOccupancy: round(annulusHit / annulusInside, 7),
    samples: { inside, hit, annulusInside, annulusHit },
  };
}

function canonicalGeometryBytes(geometry) {
  let bytes = geometry.index ? geometry.index.array.byteLength : 0;
  for (const attribute of Object.values(geometry.attributes)) bytes += attribute.array.byteLength;
  return bytes;
}

const near = buildWinterBranchSkeleton("near");
const mid = buildWinterBranchSkeleton("mid");
const terminalRadii = near.terminalTips.map((tip) => Math.hypot(tip[0], tip[2]));
const terminalHeights = near.terminalTips.map((tip) => tip[1]);
const terminalAzimuths = near.terminalTips
  .map((tip) => ((Math.atan2(tip[2], tip[0]) * 180) / Math.PI + 360) % 360)
  .sort((a, b) => a - b);
const azimuthGaps = terminalAzimuths.map((azimuth, index) => (terminalAzimuths[(index + 1) % terminalAzimuths.length] - azimuth + 360) % 360);
const instance = pilotMatrix();
const geometries = [
  { role: "structural", geometry: buildWinterWoodGeometry("near", "structural") },
  { role: "twig", geometry: buildWinterWoodGeometry("near", "twig") },
];
const midGeometry = buildWinterWoodGeometry("mid", "structural");
const raster = {
  close: rasterMeasure(geometries, instance, -Math.PI, [0.25, 0.9]),
  lawnAxis: rasterMeasure(geometries, instance, -0.40151, [0.25, 0.9]),
};
const bytes = {
  nearStructural: canonicalGeometryBytes(geometries[0].geometry),
  nearTwig: canonicalGeometryBytes(geometries[1].geometry),
  midStructural: canonicalGeometryBytes(midGeometry),
};
const report = {
  schemaVersion: 1,
  artifact: "r1winterform1-offline-winter-form-metrics",
  pilot: "n3465746670",
  method: "exact deterministic pilot instance transform; opaque orthographic indexed-triangle raster at 256x256 in the normalized crown ellipse, using camera-right projection and the established r1winterlod1 vertical crown span",
  topology: {
    near: {
      segments: near.segments.length,
      terminalTips: near.terminalTips.length,
      orderCounts: Object.fromEntries([1, 2, 3, 4].map((order) => [order, near.segments.filter((segment) => segment.order === order).length])),
      order4PerPrimary: Object.fromEntries([...Array(8).keys()].map((primary) => [primary, near.segments.filter((segment) => segment.order === 4 && segment.primaryIndex === primary).length])),
    },
    mid: {
      segments: mid.segments.length,
      terminalTips: mid.terminalTips.length,
      orderCounts: Object.fromEntries([1, 2, 3].map((order) => [order, mid.segments.filter((segment) => segment.order === order).length])),
      allStructural: mid.segments.every((segment) => segment.component === "structural"),
    },
    triangles: {
      nearStructural: geometries[0].geometry.userData.winterLod.triangles,
      nearTwig: geometries[1].geometry.userData.winterLod.triangles,
      midStructural: midGeometry.userData.winterLod.triangles,
    },
    canonicalGeometryBytes: { ...bytes, total: bytes.nearStructural + bytes.nearTwig + bytes.midStructural },
  },
  crownEnvelope: {
    horizontalP90Normalized: round(quantile(terminalRadii, 0.9) / 1.9, 7),
    horizontalMaxNormalized: round(Math.max(...terminalRadii) / 1.9, 7),
    verticalP90Normalized: round(quantile(terminalHeights, 0.9) / 5.6, 7),
    verticalMaxNormalized: round(Math.max(...terminalHeights) / 5.6, 7),
    terminalsBelow70PercentHeight: near.terminalTips.filter((tip) => tip[1] < 0.7 * 5.6).length,
    terminalsBelow70PercentFraction: round(near.terminalTips.filter((tip) => tip[1] < 0.7 * 5.6).length / near.terminalTips.length, 7),
    terminalAzimuthMaximumGapDegrees: round(Math.max(...azimuthGaps), 5),
    terminalAzimuthUniqueGapCount: new Set(azimuthGaps.map((gap) => gap.toFixed(3))).size,
    exactHorizontalClampTerminalCount: near.terminalTips.filter((tip) => Math.abs(Math.hypot(tip[0], tip[2]) - 1.86) < 1e-8).length,
    exactVerticalClampTerminalCount: near.terminalTips.filter((tip) => Math.abs(tip[1] - 5.48) < 1e-8).length,
  },
  raster,
  gates: {
    terminalTips90To110: near.terminalTips.length >= 90 && near.terminalTips.length <= 110,
    nearTwigTrianglesAtMost732: geometries[1].geometry.userData.winterLod.triangles <= 732,
    nearStructuralTrianglesAtMost620: geometries[0].geometry.userData.winterLod.triangles <= 620,
    midSegmentsAtMost32: mid.segments.length <= 32,
    midTerminalTipsAtLeast12: mid.terminalTips.length >= 12,
    midStructuralTrianglesAtMost192: midGeometry.userData.winterLod.triangles <= 192,
    canonicalBytesAtMost65536: bytes.nearStructural + bytes.nearTwig + bytes.midStructural <= 65536,
    closeOccupancy7To12Percent: raster.close.occupancy >= 0.07 && raster.close.occupancy <= 0.12,
    lawnAxisOccupancy5To8Percent: raster.lawnAxis.occupancy >= 0.05 && raster.lawnAxis.occupancy <= 0.08,
    closeOuterAnnulusAtLeast2Percent: raster.close.outerAnnulusOccupancy >= 0.02,
    lowerTerminalPresenceAtLeast15Percent: near.terminalTips.filter((tip) => tip[1] < 0.7 * 5.6).length / near.terminalTips.length >= 0.15,
    terminalAzimuthMaxGapAtMost45: Math.max(...azimuthGaps) <= 45,
  },
};
report.ok = Object.values(report.gates).every(Boolean);
for (const { geometry } of geometries) geometry.dispose();
midGeometry.dispose();
await mkdir(outDir, { recursive: true });
const output = path.join(outDir, "offline-winter-form-metrics.json");
await writeFile(output, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ ok: report.ok, output, gates: report.gates, crownEnvelope: report.crownEnvelope, raster, topology: report.topology }, null, 2));
process.exit(report.ok ? 0 : 1);
