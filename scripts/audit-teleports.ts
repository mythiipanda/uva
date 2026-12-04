import { readFileSync } from "node:fs";
import { decodeWorldPack } from "../src/game/world/pack";
import { auditTeleportDestinations } from "../src/game/world/teleport-audit";

const world = decodeWorldPack(readFileSync("public/data/world.bin"));
const report = auditTeleportDestinations(world);

for (const result of report.results) {
  console.log([
    result.landmarkId,
    `pos=${result.destination.x.toFixed(1)},${result.destination.z.toFixed(1)}`,
    `offset=${result.destination.arrivalOffset.toFixed(1)}`,
    `rayDelta=${result.rayDelta.toFixed(3)}`,
    `massing=${result.nearestMassingId}@${result.massingClearance.toFixed(2)}`,
    `walk=${result.walkwayDistance.toFixed(1)}:${result.walkwayKind ?? "-"}`,
    `area=${result.areaKinds.join("+") || "-"}`,
    `yawErr=${result.yawErrorDegrees.toFixed(1)}`,
    `slope=${(result.terrainMaxSlope * 100).toFixed(1)}%/${result.terrainRelief.toFixed(2)}m`,
    `target=${result.targetMassingIds.length > 0 ? `${result.targetMassingIds[0]}@${result.targetMassingClearance.toFixed(1)}` : "-"}`,
    `frame=${result.framing ? `${result.framing.topElevationDegrees.toFixed(1)}up/${result.framing.horizontalSpreadDegrees.toFixed(1)}wide/${result.framing.nearestClearance.toFixed(1)}clear/${result.framing.centralFrameFillRatio.toFixed(2)}central` : "-"}`,
    `front=${result.frontComposition ? `${result.frontComposition.normalAlignmentDegrees.toFixed(1)}align/${result.frontComposition.normalDistance.toFixed(1)}out/${result.frontComposition.lateralOffset.toFixed(1)}lat/${result.frontComposition.centeringRatio.toFixed(2)}ctr/${result.frontComposition.detailAngularWidthDegrees.toFixed(1)}detail` : "-"}`,
    `view=${result.centralViewMaxSeverity.toFixed(2)}:${result.centralViewOccluders.length}`,
  ].join("\t"));
}

if (report.violations.length > 0) {
  console.error("\nViolations:");
  for (const violation of report.violations) {
    console.error(`${violation.landmarkId}\t${violation.code}\t${violation.detail}`);
  }
  process.exitCode = 1;
}
