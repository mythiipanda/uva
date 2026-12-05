export interface MeasuredBuildingHeightEvidence {
  buildingId: string;
  heightMeters: number;
  target: "roofplate" | "peak";
  confidence: number;
  measuredRoofMeters: number;
  measuredPeakMeters: number;
  proceduralRiseMeters: number;
  compactnessMeters: number;
}

export const MEASURED_BUILDING_EVIDENCE_PROVENANCE = {
  "sourceArtifactSha256": "9bf233ed6926d3d227703f2270930df9597cfe441bd2a47f94510d8e76f3b075",
  "artifactInputWorldSha256": "2dc94b1103c9a15b7a6b4311b15109abc3a26d102de1a411aa838fa19af66a93",
  "selectionInputWorldSha256": "6cb38b95633e151cad1b72e07010a2976a705abba460bcb82151de0805c5262f",
  "inputWorldHashMatchesArtifact": false,
  "integrationRule": "bounded Engineering academic/service cohort plus explicit Rouss/Cobb/Shumway Commerce measured-height IDs, Bice House Brandon measured-height ID, and Kent/Dabney/Hancock McCormick Georgian dormitory measured-height IDs; use-measured confidence-100 records only; Robertson and terrace/roofplate-ambiguous Brandon complex massing excluded; compactness, sample, flat-roofplate, duplicate-footprint, and landmark gates",
  "evidenceVersion": 2,
  "cohortBounds": {
    "minX": -780,
    "maxX": -330,
    "minZ": 230,
    "maxZ": 445
  },
  "commerceCohort": {
    "measuredBuildingIds": [
      "w44528563",
      "w1290085119",
      "w1290085120"
    ],
    "complexMassingExcludedBuildingIds": [
      "w341343965"
    ],
    "compactnessQ98MinusQ10MaxMeters": 12,
    "localValidationArtifactSha256": "7c4b4041bc4b7940b0a896d5e1e994c24571a2448caa124e1356baa48e8e895d",
    "localValidationArtifactInputWorldSha256": "290918b61e81b8bb0f17c84ca8ffcf8dd691c1af2fafc652825da44d986f1f7f",
    "localValidationTileIds": [
      "17SQC180120",
      "17SQC190120"
    ],
    "provenanceNote": "canonical hash retains the original central measurement artifact used for the Engineering cohort; the two-tile local validation artifact reproduced the parent-supplied Commerce roof/peak leads exactly because the canonical offline artifact is not committed"
  },
  "brandonCohort": {
    "measuredBuildingIds": [
      "w44528357"
    ],
    "complexMassingExcludedBuildingIds": [
      "w1316238491",
      "w1316238492",
      "w856078339"
    ],
    "roofFormRule": "Bice House uses a flat/parapet roofplate override because public renovation evidence documents a nine-story contemporary dormitory and the packed small-house gabled roof form is demonstrably false",
    "localValidationArtifactSha256": "b1577069feb217f8a5b00929322aca10210f1d7728a19e00ec1523827dc219b8",
    "localValidationArtifactInputWorldSha256": "290918b61e81b8bb0f17c84ca8ffcf8dd691c1af2fafc652825da44d986f1f7f",
    "localValidationTileIds": [
      "17SQC180120",
      "17SQC190120"
    ],
    "provenanceNote": "the Brandon two-tile local validation artifact reproduces the committed Engineering and Commerce measurements while adding Bice; canonical artifact identity remains pinned to the original central measurement artifact because that canonical offline artifact is not committed"
  },
  "mccormickGeorgianDormCohort": {
    "measuredBuildingIds": [
      "w338429403",
      "w44528132",
      "w44528094"
    ],
    "lane": "mccormick-georgian-dorm-cohort-v1-20261205a",
    "roofFormRule": "Kent, Dabney, and Hancock keep their ordinary OSM gabled roof forms; measured q98 peaks solve only wall heights and no connected-roof replacement is introduced",
    "artifactConsumptionNote": "production consumption uses a narrow building-row parser because the canonical artifact has unrelated tree-canopy candidate transforms that fail the strict whole-artifact parser; building measurements are raster-derived rows and do not consume canopy positions"
  },
  "qualityGates": {
    "recommendation": "use-measured",
    "confidence": 100,
    "kinds": [
      "academic",
      "service",
      "residential (explicit Brandon and McCormick cohorts only)"
    ],
    "compactnessQ98MinusQ10MaxMeters": 8,
    "flatRoofMinusQ50MaxMeters": 2.5,
    "minimumSampleCount": 30,
    "minimumValidFraction": 0.9,
    "maximumNegativeFractionExclusive": 0.02,
    "duplicateFootprintsExcluded": true,
    "landmarksExcluded": true,
    "complexMassingExcluded": true
  },
  "measuredInputCount": 3925,
  "useMeasuredInputCount": 3284,
  "boundedCandidateCount": 37,
  "integratedBuildingCount": 27,
  "rejectionSummary": {
    "outsideCohort": 3247,
    "notUseMeasured": 0,
    "confidenceBelow100": 3,
    "landmark": 1,
    "unsupportedKind": 2,
    "unsupportedRoof": 0,
    "missingWorldBuilding": 0,
    "missingMeasurement": 0,
    "weakSamples": 0,
    "compactness": 1,
    "flatRoofplateGap": 0,
    "duplicateFootprint": 2,
    "complexMassing": 1
  },
  "errorMetrics": {
    "count": 27,
    "beforeMedianAbsMeters": 3.32,
    "beforeP90AbsMeters": 7.1,
    "afterMedianAbsMeters": 0.03,
    "afterP90AbsMeters": 0.06,
    "medianDeltaMeters": 3.29,
    "p90DeltaMeters": 7.04,
    "maxAfterAbsMeters": 0.07
  }
} as const;

export const MEASURED_BUILDING_HEIGHT_EVIDENCE: readonly MeasuredBuildingHeightEvidence[] = [
  {"buildingId":"w1290085119","heightMeters":12.1,"target":"peak","confidence":100,"measuredRoofMeters":16.48,"measuredPeakMeters":17.6,"proceduralRiseMeters":5.45,"compactnessMeters":5.4},
  {"buildingId":"w1290085120","heightMeters":17.6,"target":"peak","confidence":100,"measuredRoofMeters":19.47,"measuredPeakMeters":23.13,"proceduralRiseMeters":5.5,"compactnessMeters":10.76},
  {"buildingId":"w273581534","heightMeters":19.3,"target":"peak","confidence":100,"measuredRoofMeters":23.39,"measuredPeakMeters":24.82,"proceduralRiseMeters":5.5,"compactnessMeters":5.25},
  {"buildingId":"w338429403","heightMeters":10.8,"target":"peak","confidence":100,"measuredRoofMeters":13.6,"measuredPeakMeters":15.61,"proceduralRiseMeters":4.86,"compactnessMeters":4.38},
  {"buildingId":"w341563346","heightMeters":12.9,"target":"peak","confidence":100,"measuredRoofMeters":15.93,"measuredPeakMeters":18.4,"proceduralRiseMeters":5.5,"compactnessMeters":6.12},
  {"buildingId":"w341563351","heightMeters":4,"target":"peak","confidence":100,"measuredRoofMeters":5.66,"measuredPeakMeters":5.74,"proceduralRiseMeters":1.8,"compactnessMeters":0.84},
  {"buildingId":"w341569723","heightMeters":14.2,"target":"roofplate","confidence":100,"measuredRoofMeters":14.2,"measuredPeakMeters":15.23,"proceduralRiseMeters":0,"compactnessMeters":3.45},
  {"buildingId":"w341569725","heightMeters":14.7,"target":"roofplate","confidence":100,"measuredRoofMeters":14.74,"measuredPeakMeters":15.45,"proceduralRiseMeters":0,"compactnessMeters":3.55},
  {"buildingId":"w341569739","heightMeters":11.7,"target":"peak","confidence":100,"measuredRoofMeters":15.29,"measuredPeakMeters":15.39,"proceduralRiseMeters":3.65,"compactnessMeters":0.48},
  {"buildingId":"w341569743","heightMeters":15.9,"target":"roofplate","confidence":100,"measuredRoofMeters":15.87,"measuredPeakMeters":16.17,"proceduralRiseMeters":0,"compactnessMeters":2.08},
  {"buildingId":"w341569762","heightMeters":6.5,"target":"peak","confidence":100,"measuredRoofMeters":8.42,"measuredPeakMeters":9.37,"proceduralRiseMeters":2.93,"compactnessMeters":3.1},
  {"buildingId":"w341569770","heightMeters":11,"target":"peak","confidence":100,"measuredRoofMeters":13.76,"measuredPeakMeters":15.94,"proceduralRiseMeters":4.95,"compactnessMeters":6.06},
  {"buildingId":"w341569773","heightMeters":6.5,"target":"peak","confidence":100,"measuredRoofMeters":8.54,"measuredPeakMeters":9.37,"proceduralRiseMeters":2.93,"compactnessMeters":3.31},
  {"buildingId":"w341699361","heightMeters":14.7,"target":"peak","confidence":100,"measuredRoofMeters":19.55,"measuredPeakMeters":20.19,"proceduralRiseMeters":5.5,"compactnessMeters":3.39},
  {"buildingId":"w341699363","heightMeters":17.4,"target":"peak","confidence":100,"measuredRoofMeters":20.47,"measuredPeakMeters":22.93,"proceduralRiseMeters":5.5,"compactnessMeters":5.12},
  {"buildingId":"w341699366","heightMeters":12.4,"target":"peak","confidence":100,"measuredRoofMeters":14.87,"measuredPeakMeters":14.88,"proceduralRiseMeters":2.46,"compactnessMeters":0.75},
  {"buildingId":"w341699367","heightMeters":15.2,"target":"peak","confidence":100,"measuredRoofMeters":18.05,"measuredPeakMeters":18.56,"proceduralRiseMeters":3.38,"compactnessMeters":2},
  {"buildingId":"w341699368","heightMeters":14.8,"target":"peak","confidence":100,"measuredRoofMeters":18.16,"measuredPeakMeters":19.41,"proceduralRiseMeters":4.62,"compactnessMeters":4.54},
  {"buildingId":"w341699384","heightMeters":8.5,"target":"peak","confidence":100,"measuredRoofMeters":11.38,"measuredPeakMeters":12.39,"proceduralRiseMeters":3.83,"compactnessMeters":4.04},
  {"buildingId":"w44528094","heightMeters":14.1,"target":"peak","confidence":100,"measuredRoofMeters":14.08,"measuredPeakMeters":19.62,"proceduralRiseMeters":5.5,"compactnessMeters":7.78},
  {"buildingId":"w44528119","heightMeters":12.3,"target":"peak","confidence":100,"measuredRoofMeters":15,"measuredPeakMeters":17.76,"proceduralRiseMeters":5.5,"compactnessMeters":6.78},
  {"buildingId":"w44528132","heightMeters":11.2,"target":"peak","confidence":100,"measuredRoofMeters":13.96,"measuredPeakMeters":16.22,"proceduralRiseMeters":5.04,"compactnessMeters":4.42},
  {"buildingId":"w44528325","heightMeters":11.1,"target":"peak","confidence":100,"measuredRoofMeters":13.8,"measuredPeakMeters":16.04,"proceduralRiseMeters":5,"compactnessMeters":6.21},
  {"buildingId":"w44528357","heightMeters":24.3,"target":"roofplate","confidence":100,"measuredRoofMeters":24.34,"measuredPeakMeters":28.41,"proceduralRiseMeters":0,"compactnessMeters":6.75},
  {"buildingId":"w44528421","heightMeters":10.1,"target":"peak","confidence":100,"measuredRoofMeters":12.97,"measuredPeakMeters":14.68,"proceduralRiseMeters":4.55,"compactnessMeters":4.37},
  {"buildingId":"w44528542","heightMeters":10.6,"target":"peak","confidence":100,"measuredRoofMeters":15.21,"measuredPeakMeters":15.36,"proceduralRiseMeters":4.77,"compactnessMeters":3.78},
  {"buildingId":"w44528563","heightMeters":9.7,"target":"peak","confidence":100,"measuredRoofMeters":13.23,"measuredPeakMeters":14.11,"proceduralRiseMeters":4.37,"compactnessMeters":2.98},
];

export const MEASURED_BUILDING_HEIGHT_IDS: ReadonlySet<string> = new Set(
  MEASURED_BUILDING_HEIGHT_EVIDENCE.map((entry) => entry.buildingId),
);

export const MEASURED_BUILDING_HEIGHT_BY_ID: ReadonlyMap<string, MeasuredBuildingHeightEvidence> = new Map(
  MEASURED_BUILDING_HEIGHT_EVIDENCE.map((entry) => [entry.buildingId, entry]),
);
