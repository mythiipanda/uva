export interface MeasuredCanopyPilotEvidence {
  treeId: string;
  candidateId: string;
  position: readonly [number, number];
  heightMeters: number;
  crownRadiusMeters: number;
  confidence: number;
}

export const MEASURED_CANOPY_PILOT_PROVENANCE = {
  "generator": "uva-measured-canopy-pilot/1.1.0",
  "sourceEvidenceArtifactId": "tree-canopy-measurements.v1",
  "sourceEvidenceArtifactSha256": "c71f81e700f5e0ba39e20297e8f72ad37b2bad3e5337cbf8d98d5504c6f7a1bf",
  "sourceEvidenceValidationStatus": "pass-with-warnings",
  "worldSha256": "a3454d3b167238d129444247cf2e20ad98626483a78a59d946c45b02e444ee43",
  "integrationRule": "reviewed unmatched measured-canopy pilot only; existing OSM trees and the 126 OSM-matched measured records are unchanged",
  "defaultEnabled": false,
  "comparisonQueryParam": "measuredCanopyPilot",
  "selectionAreas": [
    {
      "id": "central-grounds-southeast-fringe",
      "name": "Central Grounds southeast fringe / The Corner edge",
      "minX": 330,
      "minZ": 220,
      "maxX": 420,
      "maxZ": 290
    },
    {
      "id": "northeast-woodland-edge",
      "name": "Northeast woodland edge",
      "minX": -100,
      "minZ": -910,
      "maxX": 230,
      "maxZ": -740
    },
    {
      "id": "east-residential-green-edge",
      "name": "East residential green edge",
      "minX": 730,
      "minZ": 450,
      "maxX": 910,
      "maxZ": 600
    },
    {
      "id": "fifeville-carter-harrison-corridor",
      "name": "Fifeville Park / Carter-Harrison green corridor",
      "minX": 130,
      "minZ": 675,
      "maxX": 370,
      "maxZ": 860
    }
  ],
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
  "inAreaCandidateCount": 33,
  "selectedCandidateCount": 24,
  "rejectedInAreaCandidateCount": 9,
  "areaCounts": [
    {
      "areaId": "central-grounds-southeast-fringe",
      "candidateCount": 2,
      "selectedCount": 2,
      "rejectedCount": 0
    },
    {
      "areaId": "northeast-woodland-edge",
      "candidateCount": 10,
      "selectedCount": 7,
      "rejectedCount": 3
    },
    {
      "areaId": "east-residential-green-edge",
      "candidateCount": 7,
      "selectedCount": 4,
      "rejectedCount": 3
    },
    {
      "areaId": "fifeville-carter-harrison-corridor",
      "candidateCount": 14,
      "selectedCount": 11,
      "rejectedCount": 3
    }
  ],
  "rendererCost": {
    "visibleDetailedTriangleDelta": 3696,
    "loadedLodTriangleDelta": 3984,
    "pilotCellCount": 6,
    "preExistingOsmCellCount": 4,
    "newCellCount": 2,
    "loadedMeshObjectDelta": 18
  }
} as const;

export const MEASURED_CANOPY_PILOT_EVIDENCE: readonly MeasuredCanopyPilotEvidence[] = [
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7190445-n42118535","candidateId":"lidar-canopy-e7190445-n42118535","position":[-84.81,-858.58],"heightMeters":19.32,"crownRadiusMeters":3.43,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7191925-n42118915","candidateId":"lidar-canopy-e7191925-n42118915","position":[63.93,-824.48],"heightMeters":16.86,"crownRadiusMeters":4.89,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7192085-n42119075","candidateId":"lidar-canopy-e7192085-n42119075","position":[80.33,-808.87],"heightMeters":11.41,"crownRadiusMeters":4.26,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7192245-n42133955","candidateId":"lidar-canopy-e7192245-n42133955","position":[136.22,682.2],"heightMeters":15.83,"crownRadiusMeters":2.59,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7192355-n42119535","candidateId":"lidar-canopy-e7192355-n42119535","position":[108.51,-763.49],"heightMeters":20.78,"crownRadiusMeters":3.43,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7192365-n42134095","candidateId":"lidar-canopy-e7192365-n42134095","position":[148.57,695.91],"heightMeters":13.32,"crownRadiusMeters":2.19,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7192385-n42134275","candidateId":"lidar-canopy-e7192385-n42134275","position":[151.05,713.9],"heightMeters":24.15,"crownRadiusMeters":6.56,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7192535-n42118255","candidateId":"lidar-canopy-e7192535-n42118255","position":[123.04,-892.27],"heightMeters":15.25,"crownRadiusMeters":5.81,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7192705-n42118355","candidateId":"lidar-canopy-e7192705-n42118355","position":[140.27,-882.71],"heightMeters":13.59,"crownRadiusMeters":5.56,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7192815-n42134035","candidateId":"lidar-canopy-e7192815-n42134035","position":[193.33,688.69],"heightMeters":13.87,"crownRadiusMeters":6.15,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7193065-n42135565","candidateId":"lidar-canopy-e7193065-n42135565","position":[222.4,841.37],"heightMeters":21.28,"crownRadiusMeters":4.82,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7193095-n42134965","candidateId":"lidar-canopy-e7193095-n42134965","position":[223.78,781.15],"heightMeters":12.85,"crownRadiusMeters":4.33,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7193205-n42135705","candidateId":"lidar-canopy-e7193205-n42135705","position":[236.75,855.03],"heightMeters":10.56,"crownRadiusMeters":3.66,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7193335-n42133965","candidateId":"lidar-canopy-e7193335-n42133965","position":[245.06,680.27],"heightMeters":12.45,"crownRadiusMeters":5.84,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7193345-n42118275","candidateId":"lidar-canopy-e7193345-n42118275","position":[203.94,-892.45],"heightMeters":9.83,"crownRadiusMeters":6.93,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7194115-n42135435","candidateId":"lidar-canopy-e7194115-n42135435","position":[326.87,825.51],"heightMeters":18.81,"crownRadiusMeters":5.7,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7194335-n42135255","candidateId":"lidar-canopy-e7194335-n42135255","position":[348.35,806.87],"heightMeters":17.25,"crownRadiusMeters":3.09,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7194445-n42135465","candidateId":"lidar-canopy-e7194445-n42135465","position":[359.89,827.63],"heightMeters":21.11,"crownRadiusMeters":3.61,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7194635-n42129695","candidateId":"lidar-canopy-e7194635-n42129695","position":[363.36,248.76],"heightMeters":12.77,"crownRadiusMeters":2.39,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7194955-n42129805","candidateId":"lidar-canopy-e7194955-n42129805","position":[395.6,258.92],"heightMeters":11.11,"crownRadiusMeters":4.15,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7198465-n42132655","candidateId":"lidar-canopy-e7198465-n42132655","position":[753.64,535.11],"heightMeters":14.06,"crownRadiusMeters":4.41,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7199145-n42132175","candidateId":"lidar-canopy-e7199145-n42132175","position":[820.22,485.16],"heightMeters":12.01,"crownRadiusMeters":2.82,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7199195-n42133135","candidateId":"lidar-canopy-e7199195-n42133135","position":[827.8,581.25],"heightMeters":14.81,"crownRadiusMeters":6.86,"confidence":100},
  {"treeId":"measured-canopy-pilot/lidar-canopy-e7199775-n42132255","candidateId":"lidar-canopy-e7199775-n42132255","position":[883.33,491.48],"heightMeters":12.74,"crownRadiusMeters":3.61,"confidence":100}
];

export const MEASURED_CANOPY_PILOT_BY_TREE_ID: ReadonlyMap<string, MeasuredCanopyPilotEvidence> = new Map(
  MEASURED_CANOPY_PILOT_EVIDENCE.map((entry) => [entry.treeId, entry]),
);
