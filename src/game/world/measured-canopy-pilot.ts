export interface MeasuredCanopyPilotEvidence {
  treeId: string;
  candidateId: string;
  position: readonly [number, number];
  heightMeters: number;
  crownRadiusMeters: number;
  confidence: number;
}

export const MEASURED_CANOPY_PILOT_PROVENANCE = {
  "generator": "uva-measured-canopy-pilot/1.0.0",
  "sourceEvidenceArtifactId": "tree-canopy-measurements.v1",
  "sourceEvidenceArtifactSha256": "c71f81e700f5e0ba39e20297e8f72ad37b2bad3e5337cbf8d98d5504c6f7a1bf",
  "sourceEvidenceValidationStatus": "pass-with-warnings",
  "worldSha256": "5df0f144a4bbdde41f3e29925922cd27156afbdc50b900bde8b7a6dfcd20c59e",
  "integrationRule": "reviewed unmatched measured-canopy pilot only; existing OSM trees and the 126 OSM-matched measured records are unchanged",
  "defaultEnabled": false,
  "comparisonQueryParam": "measuredCanopyPilot",
  "selectionArea": {
    "name": "Fifeville Park / Carter-Harrison green corridor",
    "minX": 130,
    "minZ": 675,
    "maxX": 370,
    "maxZ": 860
  },
  "quantitativeGates": {
    "heightMeters": [
      8,
      25
    ],
    "crownRadiusMeters": [
      2,
      7
    ],
    "osmTreeDistanceMeters": 100,
    "buildingEdgeDistanceMeters": 7.5,
    "roadEdgeDistanceMeters": 5,
    "pathEdgeDistanceMeters": 5,
    "waterBarrierEdgeDistanceMeters": 5,
    "hardscapeAreaEdgeDistanceMeters": 10,
    "selectedCenterSpacingMeters": 15,
    "selectedCrownRadiusSumFactor": 1.5
  },
  "inAreaCandidateCount": 14,
  "selectedCandidateCount": 11,
  "rejectedInAreaCandidateCount": 3
} as const;

export const MEASURED_CANOPY_PILOT_EVIDENCE: readonly MeasuredCanopyPilotEvidence[] = [
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7192245-n42133955","candidateId":"lidar-canopy-e7192245-n42133955","position":[136.22,682.2],"heightMeters":15.83,"crownRadiusMeters":2.59,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7192365-n42134095","candidateId":"lidar-canopy-e7192365-n42134095","position":[148.57,695.91],"heightMeters":13.32,"crownRadiusMeters":2.19,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7192385-n42134275","candidateId":"lidar-canopy-e7192385-n42134275","position":[151.05,713.9],"heightMeters":24.15,"crownRadiusMeters":6.56,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7192815-n42134035","candidateId":"lidar-canopy-e7192815-n42134035","position":[193.33,688.69],"heightMeters":13.87,"crownRadiusMeters":6.15,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7193065-n42135565","candidateId":"lidar-canopy-e7193065-n42135565","position":[222.4,841.37],"heightMeters":21.28,"crownRadiusMeters":4.82,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7193095-n42134965","candidateId":"lidar-canopy-e7193095-n42134965","position":[223.78,781.15],"heightMeters":12.85,"crownRadiusMeters":4.33,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7193205-n42135705","candidateId":"lidar-canopy-e7193205-n42135705","position":[236.75,855.03],"heightMeters":10.56,"crownRadiusMeters":3.66,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7193335-n42133965","candidateId":"lidar-canopy-e7193335-n42133965","position":[245.06,680.27],"heightMeters":12.45,"crownRadiusMeters":5.84,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7194115-n42135435","candidateId":"lidar-canopy-e7194115-n42135435","position":[326.87,825.51],"heightMeters":18.81,"crownRadiusMeters":5.7,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7194335-n42135255","candidateId":"lidar-canopy-e7194335-n42135255","position":[348.35,806.87],"heightMeters":17.25,"crownRadiusMeters":3.09,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7194445-n42135465","candidateId":"lidar-canopy-e7194445-n42135465","position":[359.89,827.63],"heightMeters":21.11,"crownRadiusMeters":3.61,"confidence":100}
];

export const MEASURED_CANOPY_PILOT_BY_TREE_ID: ReadonlyMap<string, MeasuredCanopyPilotEvidence> = new Map(
  MEASURED_CANOPY_PILOT_EVIDENCE.map((entry) => [entry.treeId, entry]),
);
