import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import * as THREE from "three";

const [outDir = ".artifacts/r1winterscaffold1", rootArg = process.cwd(), baselinePath = ".artifacts/r1winterscaffold1/baseline-deterministic-metrics.json"] = process.argv.slice(2);
const root = path.resolve(rootArg);
const vegetation = await import(pathToFileURL(path.join(root, "src/game/world/vegetation.ts")).href);
const treeEvidence = await import(pathToFileURL(path.join(root, "src/game/world/tree-evidence.ts")).href);
const geo = await import(pathToFileURL(path.join(root, "src/game/world/geo.ts")).href);
const {
  buildWinterBranchSkeleton,
  buildWinterWoodGeometry,
  CANOPY_ARCHETYPES,
  planTreeRender,
} = vegetation;
const { treePlacement } = treeEvidence;
const { hashString, mulberry32 } = geo;

function quantile(values, q) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) * q)] ?? 0;
}
function round(value, digits = 6) {
  return Number(value.toFixed(digits));
}
function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
function distance(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
function pointSegmentDistance(point, a, b) {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ap = [point[0] - a[0], point[1] - a[1], point[2] - a[2]];
  const lengthSquared = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
  const t = lengthSquared <= 1e-12 ? 0 : clamp((ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / lengthSquared, 0, 1);
  const closest = [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t];
  return { distance: distance(point, closest), t, closest };
}
function chainSample(chain, t) {
  const spans = chain.points.length - 1;
  const scaled = clamp(t, 0, 1) * spans;
  const span = Math.min(spans - 1, Math.floor(scaled));
  const localT = t >= 1 ? 1 : scaled - span;
  const a = chain.points[span];
  const b = chain.points[span + 1];
  return {
    point: [a[0] + (b[0] - a[0]) * localT, a[1] + (b[1] - a[1]) * localT, a[2] + (b[2] - a[2]) * localT],
    radius: chain.radii[span] + (chain.radii[span + 1] - chain.radii[span]) * localT,
    span,
    localT,
  };
}

const world = JSON.parse(await readFile(path.join(root, "public/data/world.json"), "utf8"));
const tree = world.points.find((point) => point.id === "n3465746670");
if (!tree) throw new Error("pinned winter-form pilot n3465746670 unavailable");

function pilotMatrices() {
  const plan = planTreeRender(tree, 0, treePlacement(tree));
  const yawRng = mulberry32(hashString(`${tree.id}:yaw`));
  const yaw = yawRng() * Math.PI * 2;
  const trunkEuler = new THREE.Euler((yawRng() - 0.5) * 0.07, yaw, (yawRng() - 0.5) * 0.07);
  const trunkMatrix = new THREE.Matrix4().compose(
    new THREE.Vector3(),
    new THREE.Quaternion().setFromEuler(trunkEuler),
    new THREE.Vector3(plan.trunkWidthScale, plan.trunkHeightScale, plan.trunkWidthScale),
  );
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
  const winterMatrix = new THREE.Matrix4().compose(new THREE.Vector3(), quaternion, scale);
  const mirror = (hashString(`${tree.id}:winter-mirror`) & 1) !== 0;
  if (mirror) {
    const elements = winterMatrix.elements;
    elements[0] *= -1;
    elements[1] *= -1;
    elements[2] *= -1;
  }
  return { plan, euler, trunkEuler, scale, matrix: winterMatrix, trunkMatrix, mirror };
}

function canonicalGeometryHash(geometry) {
  const hash = createHash("sha256");
  for (const name of Object.keys(geometry.attributes)) {
    hash.update(Buffer.from(geometry.attributes[name].array.buffer));
  }
  if (geometry.index) hash.update(Buffer.from(geometry.index.array.buffer));
  return hash.digest("hex");
}

function canonicalGeometryBytes(geometry) {
  let bytes = geometry.index ? geometry.index.array.byteLength : 0;
  for (const attribute of Object.values(geometry.attributes)) bytes += attribute.array.byteLength;
  return bytes;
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

  const regionNames = ["centerDisk", "middleAnnulus", "outerAnnulus", "interiorPlusMiddle"];
  const regionHits = Object.fromEntries(regionNames.map((name) => [name, 0]));
  const regionInside = Object.fromEntries(regionNames.map((name) => [name, 0]));
  const verticalHits = [0, 0, 0, 0];
  const verticalInside = [0, 0, 0, 0];
  let inside = 0;
  let hit = 0;
  const byRole = Object.fromEntries([...masks.keys()].map((role) => [role, 0]));
  for (let py = 0; py < res; py += 1) {
    for (let px = 0; px < res; px += 1) {
      const x = (px / (res - 1)) * 2 - 1;
      const y = (py / (res - 1)) * 2 - 1;
      const radius = Math.hypot(x, y);
      if (radius > 1) continue;
      const at = py * res + px;
      const filled = union[at] ? 1 : 0;
      inside += 1;
      hit += filled;
      const center = radius <= 0.45;
      const middle = radius > 0.45 && radius <= 0.75;
      const outer = radius > 0.75;
      if (center) { regionInside.centerDisk += 1; regionHits.centerDisk += filled; }
      if (middle) { regionInside.middleAnnulus += 1; regionHits.middleAnnulus += filled; }
      if (outer) { regionInside.outerAnnulus += 1; regionHits.outerAnnulus += filled; }
      if (center || middle) { regionInside.interiorPlusMiddle += 1; regionHits.interiorPlusMiddle += filled; }
      const verticalBand = y < -0.5 ? 0 : y < 0 ? 1 : y < 0.5 ? 2 : 3;
      verticalInside[verticalBand] += 1;
      verticalHits[verticalBand] += filled;
      for (const [role, mask] of masks) byRole[role] += mask[at] ? 1 : 0;
    }
  }
  const occupancyOf = (hits, total) => round(hits / Math.max(1, total), 7);
  return {
    occupancy: occupancyOf(hit, inside),
    structuralOccupancy: occupancyOf(byRole.structural ?? 0, inside),
    twigOccupancy: occupancyOf(byRole.twig ?? 0, inside),
    centerDiskOccupancy: occupancyOf(regionHits.centerDisk, regionInside.centerDisk),
    middleAnnulusOccupancy: occupancyOf(regionHits.middleAnnulus, regionInside.middleAnnulus),
    interiorPlusMiddleOccupancy: occupancyOf(regionHits.interiorPlusMiddle, regionInside.interiorPlusMiddle),
    outerAnnulusOccupancy: occupancyOf(regionHits.outerAnnulus, regionInside.outerAnnulus),
    verticalBandOccupancy: verticalHits.map((hitsInBand, index) => occupancyOf(hitsInBand, verticalInside[index])),
    samples: { inside, hit, regionHits, regionInside, verticalHits, verticalInside },
  };
}

function curvatureForChain(chain, scale) {
  const points = chain.points.map((point) => new THREE.Vector3(point[0] * scale.x, point[1] * scale.y, point[2] * scale.z));
  const vectors = [];
  let lengthMeters = 0;
  for (let index = 1; index < points.length; index += 1) {
    const vector = points[index].clone().sub(points[index - 1]);
    lengthMeters += vector.length();
    vectors.push(vector.normalize());
  }
  const jointTurnsRadians = [];
  let totalTurnRadians = 0;
  for (let index = 1; index < vectors.length; index += 1) {
    const angle = vectors[index - 1].angleTo(vectors[index]);
    jointTurnsRadians.push(round(angle, 6));
    totalTurnRadians += angle;
  }
  return {
    chainId: chain.id,
    role: chain.role,
    order: chain.order,
    lengthMeters: round(lengthMeters, 5),
    totalTurnRadians: round(totalTurnRadians, 5),
    curvatureRadiansPerMeter: round(totalTurnRadians / Math.max(0.0001, lengthMeters), 5),
    jointTurnsRadians,
    nonzeroDistributedJoints: jointTurnsRadians.filter((angle) => angle > 0.01).length,
  };
}

function analyzeConnectivity(skeleton) {
  const byId = new Map(skeleton.chains.map((chain) => [chain.id, chain]));
  const attachments = [];
  const taperViolations = [];
  const independentHairlineStarts = [];
  for (const chain of skeleton.chains) {
    for (let index = 1; index < chain.radii.length; index += 1) {
      if (chain.radii[index] > chain.radii[index - 1] + 1e-9) taperViolations.push({ chainId: chain.id, index, before: chain.radii[index - 1], after: chain.radii[index] });
    }
    if (!chain.parentId) continue;
    const parent = byId.get(chain.parentId);
    if (!parent) {
      attachments.push({ chainId: chain.id, order: chain.order, error: "missing-parent" });
      continue;
    }
    let best = null;
    let parentRadius = 0;
    for (let span = 0; span < parent.points.length - 1; span += 1) {
      const result = pointSegmentDistance(chain.points[0], parent.points[span], parent.points[span + 1]);
      if (!best || result.distance < best.distance) {
        best = { ...result, span };
        parentRadius = parent.radii[span] + (parent.radii[span + 1] - parent.radii[span]) * result.t;
      }
    }
    const ratio = chain.radii[0] / Math.max(parentRadius, 0.000001);
    attachments.push({
      chainId: chain.id,
      order: chain.order,
      role: chain.role,
      parentId: chain.parentId,
      parentT: chain.parentT,
      distanceToParentCenterline: round(best.distance, 10),
      parentRadiusAtExactAttachment: round(parentRadius, 8),
      childBaseRadius: round(chain.radii[0], 8),
      childParentRadiusRatio: round(ratio, 5),
      metadataRadiusError: round(Math.abs((chain.parentRadiusAtAttachment ?? 0) - parentRadius), 8),
    });
    if (chain.order === 4 && (chain.radii[0] >= parentRadius || best.distance > 1e-6)) independentHairlineStarts.push(chain.id);
  }
  const attached = attachments.filter((attachment) => attachment.distanceToParentCenterline <= 1e-6);
  return {
    attachments,
    exactAttachmentCount: attached.length,
    attachmentCount: attachments.length,
    exactOrder2PlusAttachmentFraction: round(attachments.filter((attachment) => attachment.order >= 2).filter((attachment) => attachment.distanceToParentCenterline <= 1e-6).length / Math.max(1, attachments.filter((attachment) => attachment.order >= 2).length), 8),
    maxDistanceToParentCenterline: round(Math.max(0, ...attachments.map((attachment) => attachment.distanceToParentCenterline)), 10),
    maxMetadataRadiusError: round(Math.max(0, ...attachments.map((attachment) => attachment.metadataRadiusError)), 8),
    childParentRatioRange: [round(Math.min(...attachments.map((attachment) => attachment.childParentRadiusRatio)), 5), round(Math.max(...attachments.map((attachment) => attachment.childParentRadiusRatio)), 5)],
    taperViolations,
    independentHairlineStarts,
  };
}

function analyzeUpperBole(skeleton, instance) {
  const transition = skeleton.chains.find((chain) => chain.role === "transition");
  const scaffolds = skeleton.chains.filter((chain) => chain.role === "scaffold");
  if (!transition) return { available: false };
  const inverseTrunk = instance.trunkMatrix.clone().invert();
  const toTrunkLocal = (point) => new THREE.Vector3(point[0], point[1], point[2]).applyMatrix4(instance.matrix).applyMatrix4(inverseTrunk);
  const trunkEmbed = (point) => {
    const local = toTrunkLocal(point);
    if (local.y < -0.02 || local.y > 2.32) return { embedded: false, local: local.toArray() };
    const t = clamp(local.y / 2.3, 0, 1);
    const centerX = 0.065 * t;
    const centerZ = -0.038 * t;
    const meanRadius = 0.345 + (0.14 - 0.345) * t;
    const harmonicAllowance = 1.085;
    const radialDistance = Math.hypot(local.x - centerX, local.z - centerZ);
    return { embedded: radialDistance <= meanRadius * harmonicAllowance + 0.012, local: local.toArray(), radialDistance, allowedRadius: meanRadius * harmonicAllowance + 0.012 };
  };
  const transitionSamples = [];
  for (let sample = 0; sample <= 40; sample += 1) {
    const at = chainSample(transition, sample / 40);
    transitionSamples.push({ t: round(sample / 40, 3), normalizedY: round(at.point[1], 5), ...trunkEmbed(at.point) });
  }
  const embedded = transitionSamples.filter((sample) => sample.embedded);
  const scaffoldRoots = scaffolds.map((chain) => {
    const embed = trunkEmbed(chain.points[0]);
    return {
      chainId: chain.id,
      normalizedY: round(chain.points[0][1], 5),
      embeddedInSharedTrunk: embed.embedded,
      trunkLocal: embed.local.map((value) => round(value, 5)),
      childParentRadiusRatio: round(chain.radii[0] / chain.parentRadiusAtAttachment, 5),
      childBaseRadius: round(chain.radii[0], 6),
      parentTransitionRadius: round(chain.parentRadiusAtAttachment, 6),
    };
  });
  return {
    available: true,
    pilot: "n3465746670",
    method: "pilot winter-matrix samples inverse-transformed into the exact shared trunk matrix; trunk swept volume uses the authored bottom/top taper plus its maximum radial harmonic allowance",
    transitionSamplesInsideSharedTrunk: embedded.length,
    transitionSampleCount: transitionSamples.length,
    transitionEmbeddedFraction: round(embedded.length / transitionSamples.length, 5),
    transitionLowestEmbeddedNormalizedY: embedded.length ? round(Math.min(...embedded.map((sample) => sample.normalizedY)), 5) : null,
    transitionHighestEmbeddedNormalizedY: embedded.length ? round(Math.max(...embedded.map((sample) => sample.normalizedY)), 5) : null,
    transitionOverlapsSharedBole: embedded.length >= 8,
    scaffoldRoots,
    scaffoldRootsEmbeddedInSharedTrunk: scaffoldRoots.filter((sample) => sample.embeddedInSharedTrunk).length,
    scaffoldRootRadiusRatioRange: [round(Math.min(...scaffoldRoots.map((sample) => sample.childParentRadiusRatio)), 5), round(Math.max(...scaffoldRoots.map((sample) => sample.childParentRadiusRatio)), 5)],
    transitionPhysicalDiameterMeters: {
      startMinor: round(transition.radii[0] * 2 * Math.min(instance.scale.x, instance.scale.z), 5),
      endMinor: round(transition.radii.at(-1) * 2 * Math.min(instance.scale.x, instance.scale.z), 5),
      startMajor: round(transition.radii[0] * 2 * Math.max(instance.scale.x, instance.scale.z), 5),
      endMajor: round(transition.radii.at(-1) * 2 * Math.max(instance.scale.x, instance.scale.z), 5),
    },
  };
}

const near = buildWinterBranchSkeleton("near");
const mid = buildWinterBranchSkeleton("mid");
const instance = pilotMatrices();
const nearStructuralGeometry = buildWinterWoodGeometry("near", "structural");
const nearTwigGeometry = buildWinterWoodGeometry("near", "twig");
const midGeometry = buildWinterWoodGeometry("mid", "structural");
const geometries = [
  { role: "structural", geometry: nearStructuralGeometry },
  { role: "twig", geometry: nearTwigGeometry },
];
const raster = {
  close: rasterMeasure(geometries, instance, -Math.PI, [0.25, 0.9]),
  lawnAxis: rasterMeasure(geometries, instance, -0.40151, [0.25, 0.9]),
  midClose: rasterMeasure([{ role: "structural", geometry: midGeometry }], instance, -Math.PI, [0.25, 0.9]),
};
const hasChainMetadata = Array.isArray(near.chains) && near.chains.length > 0;
const connectivity = hasChainMetadata ? analyzeConnectivity(near) : { attachments: [], exactAttachmentCount: 0, attachmentCount: 0, exactOrder2PlusAttachmentFraction: 0, maxDistanceToParentCenterline: 0, maxMetadataRadiusError: 0, childParentRatioRange: [0, 0], taperViolations: [], independentHairlineStarts: [] };
const midConnectivity = Array.isArray(mid.chains) && mid.chains.length > 0 ? analyzeConnectivity(mid) : { ...connectivity };
const upperBole = hasChainMetadata ? analyzeUpperBole(near, instance) : { available: false };
const curvature = {
  dominantScaffold: hasChainMetadata ? near.chains.filter((chain) => chain.role === "scaffold" && chain.dominant).map((chain) => curvatureForChain(chain, instance.scale)) : [],
  secondary: hasChainMetadata ? near.chains.filter((chain) => chain.order === 2).map((chain) => curvatureForChain(chain, instance.scale)) : [],
  midDominantScaffold: Array.isArray(mid.chains) ? mid.chains.filter((chain) => chain.role === "scaffold" && chain.dominant).map((chain) => curvatureForChain(chain, instance.scale)) : [],
};
const terminalRadii = near.terminalTips.map((tip) => Math.hypot(tip[0], tip[2]));
const terminalHeights = near.terminalTips.map((tip) => tip[1]);
const terminalAzimuths = near.terminalTips
  .map((tip) => ((Math.atan2(tip[2], tip[0]) * 180) / Math.PI + 360) % 360)
  .sort((a, b) => a - b);
const azimuthGaps = terminalAzimuths.map((azimuth, index) => (terminalAzimuths[(index + 1) % terminalAzimuths.length] - azimuth + 360) % 360);
const order23Midpoints = near.segments.filter((segment) => segment.order === 2 || segment.order === 3).map((segment) => [(segment.start[0] + segment.end[0]) / 2, (segment.start[1] + segment.end[1]) / 2, (segment.start[2] + segment.end[2]) / 2, segment.order]);
const geometryHashes = {
  nearStructural: canonicalGeometryHash(nearStructuralGeometry),
  nearTwig: canonicalGeometryHash(nearTwigGeometry),
  midStructural: canonicalGeometryHash(midGeometry),
};
const bytes = {
  nearStructural: canonicalGeometryBytes(nearStructuralGeometry),
  nearTwig: canonicalGeometryBytes(nearTwigGeometry),
  midStructural: canonicalGeometryBytes(midGeometry),
};
bytes.total = bytes.nearStructural + bytes.nearTwig + bytes.midStructural;


function orientationMetrics(skeleton) {
  let lengthTotal = 0;
  let over40Length = 0;
  let maxSpanLength = 0;
  const spans = [];
  for (const segment of skeleton.segments.filter((candidate) => candidate.order === 1)) {
    const dx = segment.end[0] - segment.start[0];
    const dy = segment.end[1] - segment.start[1];
    const dz = segment.end[2] - segment.start[2];
    const length = Math.hypot(dx, dy, dz);
    const angleFromVerticalDegrees = Math.acos(Math.min(1, Math.abs(dy) / Math.max(0.000001, length))) * 180 / Math.PI;
    lengthTotal += length;
    if (angleFromVerticalDegrees > 40) over40Length += length;
    maxSpanLength = Math.max(maxSpanLength, length);
    spans.push({ chainId: segment.chainId, spanIndex: segment.spanIndex, length: round(length, 7), angleFromVerticalDegrees: round(angleFromVerticalDegrees, 6) });
  }
  return {
    lengthWeightedOrder1Beyond40DegreesFraction: round(over40Length / Math.max(0.000001, lengthTotal), 8),
    lengthWeightedOrder1Beyond40DegreesPercent: round(100 * over40Length / Math.max(0.000001, lengthTotal), 5),
    maxNormalizedOrder1SpanLength: round(maxSpanLength, 8),
    spans,
  };
}

function pixelTruthMetrics(skeleton) {
  // Conservative representative central-Lawn instance horizontal scale called
  // out by the binding audit. A member is one closed triangular-prism span;
  // its normalized radius is the lengthwise mean of the two tapered end radii.
  // Vertical 55deg FOV at 800px gives the exact first-screen focal length.
  const representativeInstanceScale = 2.34;
  const focalPixels = 400 / Math.tan((27.5 * Math.PI) / 180);
  const distances = [55, 75, 95];
  const members = skeleton.segments.map((segment) => {
    const meanNormalizedRadius = (segment.radiusStart + segment.radiusEnd) / 2;
    const length = Math.hypot(segment.end[0] - segment.start[0], segment.end[1] - segment.start[1], segment.end[2] - segment.start[2]);
    return {
      chainId: segment.chainId,
      spanIndex: segment.spanIndex,
      order: segment.order,
      meanNormalizedRadius: round(meanNormalizedRadius, 8),
      normalizedLength: round(length, 8),
      diametersPx: Object.fromEntries(distances.map((distance) => [distance, round(2 * meanNormalizedRadius * representativeInstanceScale * focalPixels / distance, 6)])),
    };
  });
  return {
    method: "lengthwise mean normalized radius of each closed triangular-prism member, representative horizontal instance scale 2.34, 1280x800/55deg first-screen focal length",
    representativeInstanceScale,
    focalPixels: round(focalPixels, 6),
    thresholdPx: 0.75,
    countsAt055075095m: Object.fromEntries(distances.map((distance) => [distance, members.filter((member) => member.diametersPx[distance] >= 0.75).length])),
    passingMembers75m: members.filter((member) => member.diametersPx[75] >= 0.75).map((member) => `${member.chainId}:${member.spanIndex}`),
    nearMisses75m: members.filter((member) => member.diametersPx[75] < 0.75).sort((a, b) => b.diametersPx[75] - a.diametersPx[75]).slice(0, 8),
    members,
  };
}

const midRaster = {
  close: rasterMeasure([{ role: "structural", geometry: midGeometry }], instance, -Math.PI, [0.25, 0.9]),
  lawnAxis: rasterMeasure([{ role: "structural", geometry: midGeometry }], instance, -0.40151, [0.25, 0.9]),
};
const orientation = { near: orientationMetrics(near), mid: orientationMetrics(mid) };
const pixelTruth = pixelTruthMetrics(mid);
const order2PlusMidChains = mid.chains.filter((chain) => chain.order >= 2).length;
const midSecondaryCurvature = mid.chains.filter((chain) => chain.role === "secondary").map((chain) => curvatureForChain(chain, instance.scale));
const nearTerminalRadii = near.terminalTips.map((tip) => Math.hypot(tip[0], tip[2]));
const nearTerminalHeights = near.terminalTips.map((tip) => tip[1]);
const envelopeExtrema = {
  horizontalMaxNormalized: round(Math.max(...nearTerminalRadii) / 1.9, 7),
  verticalMaxNormalized: round(Math.max(...nearTerminalHeights) / 5.6, 7),
  exactHorizontalClampTerminalCount: near.terminalTips.filter((tip) => Math.abs(Math.hypot(tip[0], tip[2]) - 1.86) < 1e-8).length,
  exactVerticalClampTerminalCount: near.terminalTips.filter((tip) => Math.abs(tip[1] - 5.48) < 1e-8).length,
};

let scaffoldBaseline = null;
if (existsSync(baselinePath)) scaffoldBaseline = JSON.parse(await readFile(baselinePath, "utf8"));
const baseMidRaster = scaffoldBaseline?.scaffoldPilot?.midRaster ?? scaffoldBaseline?.raster ?? null;
const baseMidClose = baseMidRaster?.midClose ?? baseMidRaster?.close ?? null;
const baseMidLawn = baseMidRaster?.lawnAxis ?? null;
const compareRaster = (candidate, baseline) => candidate && baseline ? {
  occupancy: round(candidate.occupancy, 7),
  baselineOccupancy: round(baseline.occupancy, 7),
  thirdVerticalBandRelativeDelta: round(candidate.verticalBandOccupancy[2] / Math.max(0.000001, baseline.verticalBandOccupancy[2]) - 1, 6),
  fourthVerticalBandRelativeDelta: round(candidate.verticalBandOccupancy[3] / Math.max(0.000001, baseline.verticalBandOccupancy[3]) - 1, 6),
  outerAnnulusRelativeDelta: round(candidate.outerAnnulusOccupancy / Math.max(0.000001, baseline.outerAnnulusOccupancy) - 1, 6),
} : null;
const rasterComparison = {
  close: compareRaster(midRaster.close, baseMidClose),
  lawnAxis: compareRaster(midRaster.lawnAxis, baseMidLawn),
};
const baselineEnvelope = scaffoldBaseline?.scaffoldPilot?.envelopeExtrema ?? scaffoldBaseline?.crownEnvelope ?? null;
const horizontalBaseline = baselineEnvelope?.horizontalMaxNormalized ?? null;
const verticalBaseline = baselineEnvelope?.verticalMaxNormalized ?? null;
const rasterViewGate = (candidate, comparison, baseline) => Boolean(candidate && comparison && baseline
  && candidate.occupancy >= 0.06 && candidate.occupancy <= 0.085
  && candidate.interiorPlusMiddleOccupancy >= baseline.interiorPlusMiddleOccupancy * 0.95
  && comparison.thirdVerticalBandRelativeDelta >= -0.10
  && comparison.fourthVerticalBandRelativeDelta >= -0.10
  && comparison.outerAnnulusRelativeDelta <= 0.15);

const chainChildren = new Map();
for (const chain of mid.chains) {
  if (chain.parentId) chainChildren.set(chain.parentId, (chainChildren.get(chain.parentId) ?? 0) + 1);
}
const chainLengthNormalized = (chain) => {
  let length = 0;
  for (let index = 1; index < chain.points.length; index += 1) {
    length += Math.hypot(
      chain.points[index][0] - chain.points[index - 1][0],
      chain.points[index][1] - chain.points[index - 1][1],
      chain.points[index][2] - chain.points[index - 1][2],
    );
  }
  return length;
};
const representativeWhipScaleMeters = 2.34;
const midCarrierChains = mid.chains.filter((chain) => chain.order === 2 && chain.role === "secondary");
const midForkChains = mid.chains.filter((chain) => chain.order === 3 && chain.role === "interior");
const zeroChildTerminalChains = mid.chains.filter((chain) => chain.role !== "transition" && !chainChildren.has(chain.id));
const zeroChildWhips = zeroChildTerminalChains.map((chain) => ({
  chainId: chain.id,
  normalizedLength: round(chainLengthNormalized(chain), 6),
  lengthMeters: round(chainLengthNormalized(chain) * representativeWhipScaleMeters, 5),
}));
const whipLengths = zeroChildWhips.map((chain) => chain.lengthMeters);
const forkDiagnostics = midForkChains.map((chain) => {
  const parent = mid.chains.find((candidate) => candidate.id === chain.parentId);
  const parentLength = chainLengthNormalized(parent) * representativeWhipScaleMeters;
  const continuationMeters = parentLength * (1 - chain.parentT);
  const parentSample = chainSample(parent, chain.parentT);
  const parentDirection = [
    parent.points[Math.min(parent.points.length - 1, parentSample.span + 1)][0] - parent.points[parentSample.span][0],
    parent.points[Math.min(parent.points.length - 1, parentSample.span + 1)][1] - parent.points[parentSample.span][1],
    parent.points[Math.min(parent.points.length - 1, parentSample.span + 1)][2] - parent.points[parentSample.span][2],
  ];
  const childVector = [chain.points[1][0] - chain.points[0][0], chain.points[1][1] - chain.points[0][1], chain.points[1][2] - chain.points[0][2]];
  const dot = parentDirection[0] * childVector[0] + parentDirection[1] * childVector[1] + parentDirection[2] * childVector[2];
  const parentLen = Math.hypot(...parentDirection);
  const childLen = Math.hypot(...childVector);
  const divergenceDegrees = Math.acos(clamp(dot / Math.max(1e-9, parentLen * childLen), -1, 1)) * 180 / Math.PI;
  const meanScaledDiameter = ((chain.radii[0] + chain.radii[chain.radii.length - 1]) / 2) * 2 * representativeWhipScaleMeters;
  return {
    chainId: chain.id,
    parentId: chain.parentId,
    parentT: chain.parentT,
    continuationMeters: round(continuationMeters, 5),
    divergenceDegrees: round(divergenceDegrees, 4),
    meanScaledDiameterMeters: round(meanScaledDiameter, 6),
    normalizedLength: round(chainLengthNormalized(chain), 6),
    lengthMeters: round(chainLengthNormalized(chain) * representativeWhipScaleMeters, 5),
  };
});
const order3MeanDiameters = forkDiagnostics.map((fork) => fork.meanScaledDiameterMeters);
const lateralPixelMembers75 = pixelTruth.members.filter((member) => member.order >= 2 && member.diametersPx[75] >= 0.75);
const lateralPixelMembers55 = pixelTruth.members.filter((member) => member.order >= 2 && member.diametersPx[55] >= 0.75);
const distinctOrder2Carriers75 = new Set(lateralPixelMembers75.filter((member) => member.order === 2).map((member) => member.chainId));
const carrierOwnership = [0, 1, 2, 3, 4, 5, 6].map((primaryIndex) => midCarrierChains.filter((chain) => chain.primaryIndex === primaryIndex).length);
const forkTValues = new Set(midForkChains.map((chain) => chain.parentT.toFixed(6)));

const gates = {
  midExactly48Spans: mid.segments.length === 48,
  midExactly288Triangles: midGeometry.userData.winterLod.triangles === 288,
  nearStructuralExactly860Triangles: nearStructuralGeometry.userData.winterLod.triangles === 860,
  nearTwigExactly492Triangles: nearTwigGeometry.userData.winterLod.triangles === 492,
  nearStructuralByteHashExactlyBaseline: geometryHashes.nearStructural === "eb50bed1b83e7fecbc3bf034914e67437b30e2d6249bb27277d49d32ceb1fdb8",
  nearTwigByteHashExactlyBaseline: geometryHashes.nearTwig === "97591025f42da1639e6a69d5d56c8b8621433b327e6446310df514b57c1ed542",
  canonicalWinterBytesAtMost68880: bytes.total <= 68880,
  midExactly24Chains: mid.chains.length === 24,
  midExactly23NonTransitionTips: mid.terminalTips.length === 23,
  midExactly16LateralChains: midCarrierChains.length + midForkChains.length === 16,
  midExactly8Order2Carriers: midCarrierChains.length === 8,
  midExactly8Order3Forks: midForkChains.length === 8,
  midOrderSpansExactly16Each: [1, 2, 3].every((order) => mid.segments.filter((segment) => segment.order === order).length === 16),
  everyCarrierExactlyOneForkChild: midCarrierChains.every((chain) => midForkChains.filter((fork) => fork.parentId === chain.id).length === 1),
  noOrder3Parents: !mid.chains.some((chain) => chain.parentId && mid.chains.find((parent) => parent.id === chain.parentId)?.order === 3),
  everyScaffoldOwnsOneCarrierAndExactlyOneScaffoldOwnsTwo: carrierOwnership.every((count) => count >= 1) && carrierOwnership.filter((count) => count === 2).length === 1 && carrierOwnership.reduce((sum, count) => sum + count, 0) === 8,
  order2PlusMidChainsAtLeast10: order2PlusMidChains >= 10,
  zeroOrder4MidChains: mid.chains.filter((chain) => chain.order === 4).length === 0,
  midExactParentAttachment100Percent: midConnectivity.exactOrder2PlusAttachmentFraction === 1 && midConnectivity.maxDistanceToParentCenterline <= 1e-6,
  zeroMidTaperInversions: midConnectivity.taperViolations.length === 0,
  childParentBaseRatios030To075: midConnectivity.childParentRatioRange[0] >= 0.3 && midConnectivity.childParentRatioRange[1] <= 0.75,
  nearOrientationBeyond40AtLeast15Percent: orientation.near.lengthWeightedOrder1Beyond40DegreesFraction >= 0.15,
  midOrientationBeyond40AtLeast15Percent: orientation.mid.lengthWeightedOrder1Beyond40DegreesFraction >= 0.15,
  nearOrder1SpanLengthAtMost160: orientation.near.maxNormalizedOrder1SpanLength <= 1.6,
  midOrder1SpanLengthAtMost160: orientation.mid.maxNormalizedOrder1SpanLength <= 1.6,
  midCloseRasterDistribution: rasterViewGate(midRaster.close, rasterComparison.close, baseMidClose),
  midLawnAxisRasterDistribution: rasterViewGate(midRaster.lawnAxis, rasterComparison.lawnAxis, baseMidLawn),
  envelopeExtremaUnchangedWithin002Normalized: horizontalBaseline !== null && verticalBaseline !== null && Math.abs(envelopeExtrema.horizontalMaxNormalized - horizontalBaseline) <= 0.002 && Math.abs(envelopeExtrema.verticalMaxNormalized - verticalBaseline) <= 0.002,
  noClampPlaneRim: envelopeExtrema.exactHorizontalClampTerminalCount === 0 && envelopeExtrema.exactVerticalClampTerminalCount === 0,
  lateralPixelTruth75mAtLeast8SpansFrom5Carriers: lateralPixelMembers75.length >= 8 && distinctOrder2Carriers75.size >= 5,
  lateralPixelTruth55mAtLeast10Spans: lateralPixelMembers55.length >= 10,
  zeroChildTerminalChainsAtMost8: zeroChildTerminalChains.length <= 8,
  forkAttachmentContinuationAndAsymmetry: midForkChains.length === 8 && forkDiagnostics.every((fork) => fork.parentT >= 0.58 && fork.parentT <= 0.82 && fork.continuationMeters >= 0.45 && fork.divergenceDegrees >= 8) && forkTValues.size === 8,
  whipLengthGates: quantile(whipLengths, 0.5) <= 2.65 && quantile(whipLengths, 0.9) <= 4.2 && Math.max(...whipLengths) <= 4.8 && whipLengths.filter((length) => length > 3).length <= 8,
  order3AntiHairlineAndAntiTelephonePole: order3MeanDiameters.every((diameter) => diameter >= 0.036 && diameter <= 0.065),
  carrierRadiusRatiosVariedAndInRange: midConnectivity.attachments.filter((attachment) => attachment.order === 2).every((attachment) => attachment.childParentRadiusRatio >= 0.58 && attachment.childParentRadiusRatio <= 0.750001) && new Set(midConnectivity.attachments.filter((attachment) => attachment.order === 2).map((attachment) => attachment.childParentRadiusRatio.toFixed(3))).size >= 2,
  forkRadiusRatiosInAsymmetricPipeBand: midConnectivity.attachments.filter((attachment) => attachment.order === 3).every((attachment) => attachment.childParentRadiusRatio >= 0.48 && attachment.childParentRadiusRatio <= 0.620001),
  forkCountMatchesCarrierCount: midForkChains.length === midCarrierChains.length,
  midSecondariesCurved: midSecondaryCurvature.every((chain) => chain.nonzeroDistributedJoints === chain.jointTurnsRadians.length && chain.jointTurnsRadians.length >= 1 && chain.totalTurnRadians >= 0.035),
};

const report = {
  schemaVersion: 1,
  artifact: "r1winterscaffold1-deterministic-topology-pixel-raster-metrics",
  root,
  baselinePath: scaffoldBaseline ? baselinePath : null,
  pilot: "n3465746670",
  topology: {
    near: {
      chains: near.chains.length,
      segments: near.segments.length,
      terminalTips: near.terminalTips.length,
      triangles: { structural: nearStructuralGeometry.userData.winterLod.triangles, twig: nearTwigGeometry.userData.winterLod.triangles },
    },
    mid: {
      chains: mid.chains.length,
      segments: mid.segments.length,
      terminalTips: mid.terminalTips.length,
      triangles: midGeometry.userData.winterLod.triangles,
      order2PlusChains: order2PlusMidChains,
      roleCounts: Object.fromEntries(["transition", "scaffold", "secondary", "interior"].map((role) => [role, mid.chains.filter((chain) => chain.role === role).length])),
      secondaryCountsByPrimary: [0, 1, 2, 3, 4, 5, 6].map((primaryIndex) => mid.chains.filter((chain) => chain.role === "secondary" && chain.primaryIndex === primaryIndex).length),
      interiorCountsByPrimary: [0, 1, 2, 3, 4, 5, 6].map((primaryIndex) => mid.chains.filter((chain) => chain.role === "interior" && chain.primaryIndex === primaryIndex).length),
    },
    canonicalGeometryBytes: bytes,
    canonicalGeometrySha256: geometryHashes,
  },
  connectivity: {
    near: { ...connectivity, attachments: undefined },
    mid: { ...midConnectivity, attachments: undefined },
  },
  orientation,
  pixelTruth,
  scaffoldPilot: {
    method: "established 256x256 opaque orthographic indexed-triangle pilot raster in normalized crown ellipse; mid-only geometry at close and Lawn-axis yaws",
    midRaster,
    rasterComparison,
    envelopeExtrema,
    baselineEnvelope,
  },
  curvature: {
    midSecondary: midSecondaryCurvature,
    nearDominantScaffold: curvature.dominantScaffold,
    midDominantScaffold: curvature.midDominantScaffold,
  },
  continuationY: {
    carrierOwnership,
    lateralPixelMembers75: lateralPixelMembers75.map((member) => `${member.chainId}:${member.spanIndex}`),
    lateralPixelMembers55Count: lateralPixelMembers55.length,
    distinctOrder2Carriers75: [...distinctOrder2Carriers75],
    zeroChildTerminalChains: zeroChildTerminalChains.map((chain) => chain.id),
    zeroChildWhips,
    whipSummary: {
      scaleMetersPerNormalizedUnit: representativeWhipScaleMeters,
      p50Meters: round(quantile(whipLengths, 0.5), 5),
      p90Meters: round(quantile(whipLengths, 0.9), 5),
      maxMeters: round(Math.max(...whipLengths), 5),
      terminalsOver3Meters: whipLengths.filter((length) => length > 3).length,
      denominator: whipLengths.length,
    },
    forkDiagnostics,
    order3MeanScaledDiameterMedianMeters: round(quantile(order3MeanDiameters, 0.5), 6),
  },
  gates,
};
report.ok = Object.values(gates).every(Boolean);
await mkdir(outDir, { recursive: true });
const output = path.join(outDir, "r1winterscaffold1-deterministic-metrics.json");
await writeFile(output, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ ok: report.ok, output, gates, topology: report.topology, orientation: { near: { ...orientation.near, spans: undefined }, mid: { ...orientation.mid, spans: undefined } }, pixelCounts: pixelTruth.countsAt055075095m, midRaster, rasterComparison, envelopeExtrema }, null, 2));
process.exit(report.ok ? 0 : 1);
