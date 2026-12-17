/**
 * Measured Dell Building 1+2 two-plane roof evidence for lane R5DELLROOF1.
 * Do not hand-edit values independently of the binding evidence contract.
 *
 * Source artifacts:
 * - r5nexttierev0/r5delloof1-contract.json [M]
 * - r5nexttierev0/dell-regeometry-evidence-augmented.json [M]
 * - USGS_LPC_VA_Central_D24_17SQC180120.laz SHA256
 *   3716a8892596000786318e64718cc520a0853f40f6f968a674fb92f0abfe4752 [M]
 *
 * Coordinates are simulator-local x/z meters. Heights are NAVD88 meters and are
 * registered at emission time by subtracting live terrain provenance plus the
 * freshly recomputed terrain pad. The local plane coefficients are derived from
 * the contract's UTM localHeightModel rows through the production geodetic
 * transform. Inverse-registered long-eave positions reproduce the original
 * UTM plane equations within 0.00002m, while the exact local plane
 * intersection is within 0.0001m horizontally and 0.00005m vertically of the
 * inverse-registered contract ridge endpoints, far inside the binding
 * 0.15m/0.1m tolerances. [D]
 *
 * Plane ownership is exact signed ownership in the implemented plane-height
 * difference: semanticId 0 owns the negative split-value side and semanticId 1
 * owns the positive side. In the contract's ridge-frame cross coordinates that
 * is plane 0 on the positive-cross long eave and plane 1 on the negative-cross
 * long eave for both shells, matching the dense NPZ ownership and dominant
 * long-eave assignments. [M][D]
 */
export const DELL_TWO_PLANE_ROOF_DATA = {
  w44528331: {
    buildingName: "Dell Building 1",
    footprintVertexCount: 5,
    packedHeightMeters: 9.8,
    referenceLocalXZ: [-577.08, 89.4],
    planes: [
      {
        semanticId: 0,
        z0AtReferenceNavd88: 174.19047648,
        dzPerLocalX: -0.1304533233,
        dzPerLocalZ: 0.3071069906,
        tiltDegrees: 18.488,
        horizontalNormalAspectDeg: 21.394,
        rmseM: 0.02857,
      },
      {
        semanticId: 1,
        z0AtReferenceNavd88: 175.01990519,
        dzPerLocalX: 0.1316924635,
        dzPerLocalZ: -0.3067604248,
        tiltDegrees: 18.496,
        horizontalNormalAspectDeg: 201.612,
        rmseM: 0.03514,
      },
    ],
    ridgeEvidenceEndpointsLocalXZ: [
      [-600.071518504447, 80.932849143224],
      [-557.196724243434, 99.242118295521],
    ],
    ridgeEvidenceEndpointZNavd88: [174.5895, 174.6192],
    minimumEaveZNavd88: 172.426,
    longEaves: [
      {
        edgeIndex: 2,
        dominantPlane: 1,
        exactPlaneZAtStartMidEndM: [172.4618, 172.4439, 172.426],
      },
      {
        edgeIndex: 4,
        dominantPlane: 0,
        exactPlaneZAtStartMidEndM: [172.4758, 172.4782, 172.4807],
      },
    ],
    productionPadNavd88: 168.48299,
    twoPlaneOwnershipShare: 0.9989,
    interiorCoverageWithin05Share: 0.9995,
  },
  w44528219: {
    buildingName: "Dell Building 2",
    footprintVertexCount: 6,
    packedHeightMeters: 10.2,
    referenceLocalXZ: [-569.3, 68.68333333333334],
    planes: [
      {
        semanticId: 0,
        z0AtReferenceNavd88: 173.7567495,
        dzPerLocalX: -0.1287225225,
        dzPerLocalZ: 0.307558408,
        tiltDegrees: 18.475,
        horizontalNormalAspectDeg: 21.091,
        rmseM: 0.0354,
      },
      {
        semanticId: 1,
        z0AtReferenceNavd88: 174.78378266,
        dzPerLocalX: 0.1313495034,
        dzPerLocalZ: -0.3040927573,
        tiltDegrees: 18.363,
        horizontalNormalAspectDeg: 201.739,
        rmseM: 0.03118,
      },
    ],
    ridgeEvidenceEndpointsLocalXZ: [
      [-591.465878114818, 60.93766997334],
      [-548.682547962713, 79.128969608894],
    ],
    ridgeEvidenceEndpointZNavd88: [174.2277, 174.3154],
    minimumEaveZNavd88: 172.1091,
    longEaves: [
      {
        edgeIndex: 1,
        dominantPlane: 1,
        exactPlaneZAtStartMidEndM: [172.2126, 172.1842, 172.1558],
      },
      {
        edgeIndex: 4,
        dominantPlane: 0,
        exactPlaneZAtStartMidEndM: [172.1091, 172.1562, 172.2033],
      },
    ],
    productionPadNavd88: 168.15055,
    twoPlaneOwnershipShare: 0.9996,
    interiorCoverageWithin05Share: 1.0,
  },
} as const;

export type DellMeasuredRoofBuildingId = keyof typeof DELL_TWO_PLANE_ROOF_DATA;
