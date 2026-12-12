import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as THREE from "three";

const [outDir = ".artifacts/r1winterform2", rootArg = process.cwd(), baselinePath = ".artifacts/r1winterform2/baseline-pr134-winter-form2-metrics.json"] = process.argv.slice(2);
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
const bytes = {
  nearStructural: canonicalGeometryBytes(nearStructuralGeometry),
  nearTwig: canonicalGeometryBytes(nearTwigGeometry),
  midStructural: canonicalGeometryBytes(midGeometry),
};
bytes.total = bytes.nearStructural + bytes.nearTwig + bytes.midStructural;

let baseline = null;
if (existsSync(baselinePath)) baseline = JSON.parse(await readFile(baselinePath, "utf8"));
const baselineRaster = baseline?.raster ?? null;
const closeInteriorDelta = baselineRaster ? raster.close.interiorPlusMiddleOccupancy / Math.max(0.000001, baselineRaster.close.interiorPlusMiddleOccupancy) - 1 : null;
const lawnInteriorDelta = baselineRaster ? raster.lawnAxis.interiorPlusMiddleOccupancy / Math.max(0.000001, baselineRaster.lawnAxis.interiorPlusMiddleOccupancy) - 1 : null;
const closeOuterDelta = baselineRaster ? raster.close.outerAnnulusOccupancy / Math.max(0.000001, baselineRaster.close.outerAnnulusOccupancy) - 1 : null;
const lawnOuterDelta = baselineRaster ? raster.lawnAxis.outerAnnulusOccupancy / Math.max(0.000001, baselineRaster.lawnAxis.outerAnnulusOccupancy) - 1 : null;

const gates = {
  primaryOrganization7with5dominant2subordinate: near.primaryAzimuthsDegrees.length === 7 && near.dominantPrimaryCount === 5 && near.subordinateLeaderCount === 2,
  exactConnectivityOrder2Plus100Percent: connectivity.exactOrder2PlusAttachmentFraction === 1,
  exactConnectivityMax1eMinus6: connectivity.maxDistanceToParentCenterline <= 1e-6,
  noTaperViolations: connectivity.taperViolations.length === 0,
  noIndependentHairlineStarts: connectivity.independentHairlineStarts.length === 0,
  childParentRadiiBounded: connectivity.childParentRatioRange[0] >= 0.3 && connectivity.childParentRatioRange[1] <= 0.75,
  distributedScaffoldCurvature: curvature.dominantScaffold.every((chain) => chain.curvatureRadiansPerMeter >= 0.015 && chain.nonzeroDistributedJoints === chain.jointTurnsRadians.length),
  distributedSecondaryCurvature: curvature.secondary.every((chain) => chain.curvatureRadiansPerMeter >= 0.035 && chain.nonzeroDistributedJoints === chain.jointTurnsRadians.length),
  upperBoleTransitionOverlap: upperBole.transitionOverlapsSharedBole === true,
  upperBoleScaffoldRadiiContinuous: upperBole.scaffoldRootRadiusRatioRange?.[1] <= 0.68,
  nearStructuralIncreaseAtLeast120: nearStructuralGeometry.userData.winterLod.triangles >= 620 + 120,
  nearTwigTrianglesDecreaseAtLeast120: nearTwigGeometry.userData.winterLod.triangles <= 732 - 120,
  combinedNearTrianglesAtMost1352: nearStructuralGeometry.userData.winterLod.triangles + nearTwigGeometry.userData.winterLod.triangles <= 1352,
  midTrianglesAtMost192: midGeometry.userData.winterLod.triangles <= 192,
  canonicalBytesAtMost64848: bytes.total <= 64848,
  closeOccupancy55To95Percent: raster.close.occupancy >= 0.055 && raster.close.occupancy <= 0.095,
  lawnAxisOccupancy5To9Percent: raster.lawnAxis.occupancy >= 0.05 && raster.lawnAxis.occupancy <= 0.09,
  interiorPlusMiddleCloseIncrease25Percent: closeInteriorDelta !== null && closeInteriorDelta >= 0.25,
  interiorPlusMiddleLawnIncrease25Percent: lawnInteriorDelta !== null && lawnInteriorDelta >= 0.25,
  outerAnnulusCloseAtMost5PercentRelativeIncrease: closeOuterDelta !== null && closeOuterDelta <= 0.05,
  outerAnnulusLawnAtMost5PercentRelativeIncrease: lawnOuterDelta !== null && lawnOuterDelta <= 0.05,
  envelopeHorizontalMaxPreserved: Math.max(...terminalRadii) / 1.9 >= 0.85 && Math.max(...terminalRadii) / 1.9 <= 1.03,
  envelopeVerticalMaxPreserved: Math.max(...terminalHeights) / 5.6 >= 0.88 && Math.max(...terminalHeights) / 5.6 <= 1.02,
  noClampPlaneCoincidences: near.terminalTips.filter((tip) => Math.abs(Math.hypot(tip[0], tip[2]) - 1.86) < 1e-8).length === 0 && near.terminalTips.filter((tip) => Math.abs(tip[1] - 5.48) < 1e-8).length === 0,
  lowerMiddleOrder23Presence: order23Midpoints.filter((point) => point[1] >= 1.4 && point[1] < 3.9).length >= 45,
  midArchitectureShared: (mid.chains ?? []).filter((chain) => chain.role === "scaffold").length === 7 && (mid.chains ?? []).filter((chain) => chain.role === "secondary").length === 3 && (mid.chains ?? []).filter((chain) => chain.role === "interior").length === 3 && mid.segments.length === 32 && mid.chains?.length === 14,
  midConnectivity100Percent: midConnectivity.exactOrder2PlusAttachmentFraction === 1,
};

const report = {
  schemaVersion: 2,
  artifact: "r1winterform2-offline-winter-form-metrics",
  root,
  baselinePath: baseline ? baselinePath : null,
  pilot: "n3465746670",
  method: "deterministic chain census plus exact pilot-instance opaque orthographic indexed-triangle raster at 256x256 in the normalized crown ellipse",
  topology: {
    near: {
      segments: near.segments.length,
      chains: near.chains?.length ?? 0,
      terminalTips: near.terminalTips.length,
      orderCounts: Object.fromEntries([1, 2, 3, 4].map((order) => [order, near.segments.filter((segment) => segment.order === order).length])),
      roleCounts: Object.fromEntries(["transition", "scaffold", "secondary", "interior", "twig", "twigTip"].map((role) => [role, (near.chains ?? []).filter((chain) => chain.role === role).length])),
      dominantPrimaryCount: near.dominantPrimaryCount ?? null,
      subordinateLeaderCount: near.subordinateLeaderCount ?? null,
    },
    mid: {
      segments: mid.segments.length,
      chains: mid.chains?.length ?? 0,
      terminalTips: mid.terminalTips.length,
      orderCounts: Object.fromEntries([1, 2, 3, 4].map((order) => [order, mid.segments.filter((segment) => segment.order === order).length])),
      allStructural: mid.segments.every((segment) => segment.component === "structural"),
    },
    triangles: {
      nearStructural: nearStructuralGeometry.userData.winterLod.triangles,
      nearTwig: nearTwigGeometry.userData.winterLod.triangles,
      midStructural: midGeometry.userData.winterLod.triangles,
    },
    canonicalGeometryBytes: bytes,
  },
  connectivity,
  midConnectivity: { ...midConnectivity, attachments: undefined },
  upperBole,
  curvature,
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
  distribution: {
    lowerMiddleOrder23MidpointCount: order23Midpoints.filter((point) => point[1] >= 1.4 && point[1] < 3.9).length,
    order23VerticalQuartileCounts: [0, 1, 2, 3].map((quartile) => order23Midpoints.filter((point) => point[1] / 5.6 >= quartile * 0.25 && point[1] / 5.6 < (quartile + 1) * 0.25).length),
    order23AzimuthCounts: [0, 1, 2, 3, 4, 5, 6, 7].map((bin) => order23Midpoints.filter((point) => Math.floor((((Math.atan2(point[2], point[0]) * 180) / Math.PI + 360) % 360) / 45) === bin).length),
  },
  raster,
  baselineComparisons: baselineRaster ? {
    closeInteriorPlusMiddleRelativeDelta: round(closeInteriorDelta, 6),
    lawnAxisInteriorPlusMiddleRelativeDelta: round(lawnInteriorDelta, 6),
    closeOuterAnnulusRelativeDelta: round(closeOuterDelta, 6),
    lawnAxisOuterAnnulusRelativeDelta: round(lawnOuterDelta, 6),
    baselineRaster,
  } : null,
  gates,
};
report.ok = Object.values(gates).every(Boolean);
for (const { geometry } of geometries) geometry.dispose();
midGeometry.dispose();
await mkdir(outDir, { recursive: true });
const output = path.join(outDir, "offline-winter-form2-metrics.json");
await writeFile(output, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ ok: report.ok, output, gates, topology: report.topology, raster, baselineComparisons: report.baselineComparisons, connectivity: { ...connectivity, attachments: undefined }, upperBole, curvature: { dominantScaffold: curvature.dominantScaffold, midDominantScaffold: curvature.midDominantScaffold } }, null, 2));
process.exit(report.ok ? 0 : 1);
