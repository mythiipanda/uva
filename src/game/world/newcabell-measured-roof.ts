import earcut from "earcut";
import type { Vec2 } from "@/types/world";
import { colorRGB, pushTri, type GeometrySink } from "../render/merge";
import { ensureCCW } from "./geo";
import type { TerrainSampler } from "./terrain-sampler";

/**
 * Evidence-labelled measured New Cabell Hall roofscape (R5NEWCABELLROOF1).
 *
 * [M] USGS LAZ tile USGS_LPC_VA_Central_D24_17SQC190120 (LAS 1.4 point format 6,
 * EPSG:6346 horizontal, EPSG:5703 NAVD88 vertical, SHA256
 * ff9d0877cddca2c40da446a354d17156891e998712e81a0a18488f5997097974) was segmented
 * in R5LAZSCAN0 into exactly seven plane components. The implementation evidence is
 * `.artifacts/orchestrate/uva/r5lazscan0/newcabell-roof-plane-evidence-v1.json`.
 * Plane normals/offsets are measured in UTM/NAVD88; the coefficients below are the
 * first-order exact simulator-local registration of those same plane equations,
 * anchored at each measured centroid. They are not vertically retuned.
 *
 * [D] The roof-face polygons are the deterministic arrangement of the unchanged
 * w339366929 shell with all useAsRidgeValleyEvidence seam lines extended 250m
 * (endpoints are not architectural evidence), labelled by exact LAZ point majority.
 * The measured plane-6 flat-deck point support is priority ownership inside the
 * shell. Sub-0.5m² arrangement artifacts are reassigned to the dominant adjoining
 * label. Final arrangement: 9 faces, 106 exterior vertices,
 * 99.659% shell coverage within the contract raster gate; mutually exclusive XY ownership.
 *
 * [M]/[D] Walltop knots come from the exported per-column zQ90 termination series.
 * A three-column median filter removes isolated single-column occlusion noise, then
 * profile-space RDP at 0.15m preserves flat eaves flat and triangular gable/rake
 * profiles sloped. Sparse short-step columns are retained only as local anchors.
 * Eastern zero-coverage runs 23/25/27 use endpoint connectors to the nearest measured
 * termination knot in plan; they are explicitly classified conservative interpolation,
 * not independent measurement. Edge sampling uses measured-run parallelism only as a
 * corner ownership tie-breaker (perpendicular runs may terminate at different heights);
 * it does not alter any measured position or height. Emission breakpoints are reduced
 * only where the resulting piecewise-linear wall top stays within 0.35m of the full
 * measured sampler, inside the contract's ±0.5m reproduction gate.
 */
export interface NewCabellPlaneCoefficient {
  readonly planeId: number;
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly slopeDeg: number;
  readonly pointCount: number;
}

export interface NewCabellRoofFace {
  readonly planeId: number;
  readonly shell: readonly (readonly [number, number])[];
  readonly holes: readonly (readonly (readonly [number, number])[])[];
}

export interface NewCabellTerminationKnot {
  readonly runIndex: number;
  readonly pieceIndex: number;
  readonly classification: string;
  readonly x: number;
  readonly z: number;
  readonly y: number;
  readonly planeId: number;
}

export const NEWCABELL_PROVENANCE_FALLBACK_OUTER_ORIGIN_ELEVATION_METERS = 174.90011596679688;
export const NEWCABELL_WALLTOP_CONTRACT_NAVD88_TO_PRE_PAD_LOCAL_Y = 159.0787409667969;
export const NEWCABELL_ROOF_FACE_COUNT = 9;
export const NEWCABELL_WALLTOP_KNOT_COUNT = 148;

export const NEWCABELL_ROOF_PLANES: readonly NewCabellPlaneCoefficient[] = Object.freeze([{"planeId":0,"a":0.1720400596,"b":-0.4034909445,"c":345.7055223844,"slopeDeg":23.728,"pointCount":7264},{"planeId":1,"a":-0.1716737752,"b":0.4031281644,"c":16.221633167,"slopeDeg":23.705,"pointCount":6613},{"planeId":2,"a":-0.3867022498,"b":-0.1631012106,"c":197.3326167893,"slopeDeg":22.75,"pointCount":2497},{"planeId":3,"a":0.3846080812,"b":0.1615966876,"c":198.1457620862,"slopeDeg":22.627,"pointCount":2218},{"planeId":4,"a":0.3923821341,"b":0.1660876829,"c":163.1362936505,"slopeDeg":23.06,"pointCount":2065},{"planeId":5,"a":-0.3886787573,"b":-0.1648695119,"c":163.0201360891,"slopeDeg":22.872,"pointCount":1921},{"planeId":6,"a":0.0027793923,"b":0.0024536703,"c":173.8083824059,"slopeDeg":0.212,"pointCount":393}] as const);

export const NEWCABELL_ROOF_FACES: readonly NewCabellRoofFace[] = Object.freeze([{"planeId":0,"shell":[[-108.6405,361.1015],[-109.0118,361.9803],[-101.5805,365.147],[-101.7658,365.5998],[-103.8658,370.4998],[-105.6658,369.6998],[-108.2658,375.8998],[-123.8657,369.4998],[-121.5657,363.9998],[-140.9657,355.9998],[-141.4657,357.1998],[-145.3657,355.5998],[-149.9657,353.6998],[-152.3657,352.6998],[-157.8657,350.3998],[-157.3657,349.1998],[-177.1657,340.8998],[-179.1657,345.6998],[-194.0656,339.4998],[-191.6656,333.7998],[-193.0656,333.2998],[-190.9656,328.2998],[-190.5656,327.2998],[-190.54,327.2399],[-184.6181,329.7632],[-184.225,328.8321],[-183.6397,330.1802],[-109.9273,361.5902]],"holes":[[[-122.3686,369.1396],[-113.7646,373.2285],[-111.2922,374.4034],[-109.7734,374.7554],[-109.1113,373.9005],[-107.869,370.7743],[-109.3011,369.4217],[-111.7309,368.4155],[-113.6282,367.6299],[-115.4584,368.4632],[-117.2587,366.3082],[-119.4685,365.2135],[-121.1132,364.3988],[-121.9971,366.1737],[-123.2031,368.5955]]]},{"planeId":1,"shell":[[-99.9196,357.7898],[-99.9658,357.8998],[-98.7658,358.3998],[-100.8658,363.3998],[-101.5805,365.147],[-109.0118,361.9803],[-108.6405,361.1015]],"holes":[]},{"planeId":1,"shell":[[-137.1657,340.2998],[-137.8657,341.9998],[-112.1562,352.7357],[-108.6405,361.1015],[-109.9273,361.5902],[-183.6397,330.1802],[-184.225,328.8321],[-176.2828,325.7977],[-176.3657,325.9998],[-149.0657,337.3998],[-148.3657,335.6998],[-143.0657,337.8998]],"holes":[]},{"planeId":1,"shell":[[-190.54,327.2399],[-189.9656,325.8998],[-187.9657,321.0998],[-187.4947,321.3016],[-184.225,328.8321],[-184.6181,329.7632]],"holes":[]},{"planeId":2,"shell":[[-88.7658,331.2998],[-89.9658,333.9998],[-88.7658,334.4998],[-91.0658,339.9998],[-92.2658,342.8998],[-93.4658,342.3998],[-99.9196,357.7898],[-108.6405,361.1015],[-94.935,328.6654],[-94.3658,328.8998]],"holes":[]},{"planeId":3,"shell":[[-179.3657,300.8998],[-177.7657,296.9998],[-176.4657,297.4998],[-175.1657,294.3998],[-174.4657,294.6998],[-170.4987,296.319],[-184.225,328.8321],[-187.4947,321.3016],[-186.5657,321.6998],[-179.7657,305.5998],[-181.1657,305.0998],[-180.0657,302.4998]],"holes":[]},{"planeId":4,"shell":[[-104.1658,338.0998],[-105.5658,337.5998],[-101.8658,328.7998],[-100.5658,329.3998],[-99.4658,326.7998],[-94.935,328.6654],[-108.6405,361.1015],[-112.1562,352.7357],[-110.5658,353.3998]],"holes":[]},{"planeId":5,"shell":[[-165.7657,298.2998],[-164.9657,298.5998],[-166.2657,301.6998],[-165.0657,302.1998],[-168.3657,310.1998],[-169.5657,309.6998],[-169.9657,310.3998],[-176.2828,325.7977],[-184.225,328.8321],[-170.4987,296.319],[-169.5657,296.6998]],"holes":[]},{"planeId":6,"shell":[[-109.3011,369.4217],[-107.869,370.7743],[-109.1113,373.9005],[-109.7734,374.7554],[-111.2922,374.4034],[-122.3686,369.1396],[-123.2031,368.5955],[-121.1132,364.3988],[-117.2587,366.3082],[-115.4584,368.4632],[-113.6282,367.6299]],"holes":[]}] as const);

export const NEWCABELL_WALLTOP_TERMINATION_KNOTS: readonly NewCabellTerminationKnot[] = Object.freeze([{"runIndex":0,"pieceIndex":0,"classification":"flat-or-horizontal-eave","x":-181.1657,"z":305.0998,"y":19.1213,"planeId":3},{"runIndex":0,"pieceIndex":0,"classification":"flat-or-horizontal-eave","x":-177.7658,"z":297.0003,"y":19.1213,"planeId":3},{"runIndex":1,"pieceIndex":0,"classification":"sparse-short-run-column","x":-177.2994,"z":297.1794,"y":19.0913,"planeId":-1},{"runIndex":2,"pieceIndex":0,"classification":"flat-or-horizontal-eave","x":-176.4656,"z":297.4997,"y":19.5333,"planeId":3},{"runIndex":2,"pieceIndex":0,"classification":"flat-or-horizontal-eave","x":-175.1662,"z":294.4001,"y":19.5333,"planeId":3},{"runIndex":3,"pieceIndex":0,"classification":"measured-gable-rake-profile","x":-175.1662,"z":294.4001,"y":19.7993,"planeId":3},{"runIndex":3,"pieceIndex":0,"classification":"measured-gable-rake-profile","x":-174.0668,"z":294.8528,"y":19.7993,"planeId":3},{"runIndex":3,"pieceIndex":0,"classification":"measured-gable-rake-profile","x":-171.2953,"z":295.994,"y":21.0893,"planeId":3},{"runIndex":3,"pieceIndex":0,"classification":"measured-gable-rake-profile","x":-170.3715,"z":296.3744,"y":21.2403,"planeId":3},{"runIndex":3,"pieceIndex":0,"classification":"measured-gable-rake-profile","x":-166.6761,"z":297.896,"y":19.7033,"planeId":3},{"runIndex":3,"pieceIndex":0,"classification":"measured-gable-rake-profile","x":-164.9661,"z":298.6001,"y":19.7033,"planeId":3},{"runIndex":4,"pieceIndex":0,"classification":"flat-or-horizontal-eave","x":-164.9661,"z":298.6001,"y":19.0273,"planeId":5},{"runIndex":4,"pieceIndex":0,"classification":"flat-or-horizontal-eave","x":-166.2656,"z":301.6997,"y":19.0273,"planeId":5},{"runIndex":6,"pieceIndex":0,"classification":"sparse-short-run-column","x":-165.4857,"z":303.2185,"y":18.9793,"planeId":-1},{"runIndex":9,"pieceIndex":0,"classification":"flat-or-horizontal-eave","x":-169.9652,"z":310.4,"y":19.0583,"planeId":5},{"runIndex":9,"pieceIndex":0,"classification":"flat-or-horizontal-eave","x":-176.3654,"z":325.9999,"y":19.0583,"planeId":5},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-176.3654,"z":325.9999,"y":19.1573,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-172.4471,"z":327.6361,"y":19.1573,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-171.9861,"z":327.8286,"y":18.3723,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-171.5252,"z":328.0211,"y":18.3173,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-171.0642,"z":328.2135,"y":17.9083,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-170.1422,"z":328.5985,"y":19.0293,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-168.2983,"z":329.3685,"y":19.1413,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-167.8374,"z":329.561,"y":18.3113,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-167.3764,"z":329.7535,"y":18.3113,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-166.9154,"z":329.946,"y":18.9833,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-163.6886,"z":331.2934,"y":19.1233,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-163.2276,"z":331.4859,"y":18.3093,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-162.7667,"z":331.6784,"y":19.0543,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-161.3837,"z":332.2558,"y":19.1163,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-160.9228,"z":332.4483,"y":18.0653,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-160.4618,"z":332.6408,"y":17.7313,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-160.0008,"z":332.8333,"y":16.1833,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-159.0789,"z":333.2183,"y":18.9793,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-158.6179,"z":333.4108,"y":18.9793,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-157.6959,"z":333.7958,"y":16.0613,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-157.235,"z":333.9883,"y":16.0613,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-156.774,"z":334.1807,"y":15.2613,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-156.313,"z":334.3732,"y":16.0323,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-155.3911,"z":334.7582,"y":16.0323,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-154.9301,"z":334.9507,"y":18.2203,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-154.4691,"z":335.1432,"y":18.2203,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-153.5472,"z":335.5282,"y":17.9633,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-153.0862,"z":335.7207,"y":16.3983,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-152.6252,"z":335.9132,"y":17.9633,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-151.7033,"z":336.2981,"y":17.8873,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-150.7813,"z":336.6831,"y":15.2013,"planeId":1},{"runIndex":10,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-149.0656,"z":337.3996,"y":15.2013,"planeId":1},{"runIndex":11,"pieceIndex":0,"classification":"sparse-short-run-column","x":-148.875,"z":336.9365,"y":18.4073,"planeId":-1},{"runIndex":12,"pieceIndex":0,"classification":"flat-or-horizontal-eave","x":-148.3659,"z":335.7002,"y":19.3693,"planeId":-1},{"runIndex":12,"pieceIndex":0,"classification":"flat-or-horizontal-eave","x":-137.1658,"z":340.2993,"y":19.3693,"planeId":-1},{"runIndex":14,"pieceIndex":0,"classification":"flat-or-horizontal-eave","x":-137.8655,"z":341.9997,"y":16.3973,"planeId":1},{"runIndex":14,"pieceIndex":0,"classification":"flat-or-horizontal-eave","x":-110.5658,"z":353.3995,"y":16.3973,"planeId":1},{"runIndex":15,"pieceIndex":0,"classification":"flat-or-horizontal-eave","x":-110.5658,"z":353.3995,"y":19.6193,"planeId":4},{"runIndex":15,"pieceIndex":0,"classification":"flat-or-horizontal-eave","x":-104.1656,"z":338.0996,"y":19.6193,"planeId":4},{"runIndex":16,"pieceIndex":0,"classification":"sparse-short-run-column","x":-104.636,"z":337.9315,"y":19.1713,"planeId":-1},{"runIndex":17,"pieceIndex":0,"classification":"flat-or-horizontal-eave","x":-105.5656,"z":337.5994,"y":19.1073,"planeId":4},{"runIndex":17,"pieceIndex":0,"classification":"flat-or-horizontal-eave","x":-101.8663,"z":328.7998,"y":19.1073,"planeId":4},{"runIndex":18,"pieceIndex":0,"classification":"sparse-short-run-column","x":-101.4125,"z":329.0091,"y":18.9713,"planeId":-1},{"runIndex":19,"pieceIndex":0,"classification":"flat-or-horizontal-eave","x":-100.5658,"z":329.3996,"y":19.5713,"planeId":4},{"runIndex":19,"pieceIndex":0,"classification":"flat-or-horizontal-eave","x":-99.4655,"z":326.8002,"y":19.5713,"planeId":4},{"runIndex":20,"pieceIndex":0,"classification":"measured-gable-rake-profile","x":-99.4655,"z":326.8002,"y":19.9073,"planeId":2},{"runIndex":20,"pieceIndex":0,"classification":"measured-gable-rake-profile","x":-98.3512,"z":327.2688,"y":19.9073,"planeId":2},{"runIndex":20,"pieceIndex":0,"classification":"measured-gable-rake-profile","x":-95.1279,"z":328.6243,"y":21.3253,"planeId":2},{"runIndex":20,"pieceIndex":0,"classification":"measured-gable-rake-profile","x":-94.6674,"z":328.818,"y":21.3253,"planeId":2},{"runIndex":20,"pieceIndex":0,"classification":"measured-gable-rake-profile","x":-90.0628,"z":330.7544,"y":19.1013,"planeId":2},{"runIndex":20,"pieceIndex":0,"classification":"measured-gable-rake-profile","x":-88.7661,"z":331.2997,"y":19.1013,"planeId":2},{"runIndex":28,"pieceIndex":0,"classification":"sparse-short-run-column","x":-104.7792,"z":370.0943,"y":19.3593,"planeId":-1},{"runIndex":29,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-105.6658,"z":369.7003,"y":19.0233,"planeId":-1},{"runIndex":29,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-105.8673,"z":370.1807,"y":19.0233,"planeId":-1},{"runIndex":29,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-106.0611,"z":370.6427,"y":16.2613,"planeId":-1},{"runIndex":29,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-106.2548,"z":371.1047,"y":16.1913,"planeId":-1},{"runIndex":29,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-106.4486,"z":371.5667,"y":15.6313,"planeId":-1},{"runIndex":29,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-107.2236,"z":373.4147,"y":16.1853,"planeId":-1},{"runIndex":29,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-107.4174,"z":373.8768,"y":15.4413,"planeId":-1},{"runIndex":29,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-107.6112,"z":374.3388,"y":15.4413,"planeId":-1},{"runIndex":29,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-107.8049,"z":374.8008,"y":15.5593,"planeId":-1},{"runIndex":29,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-107.9987,"z":375.2628,"y":16.2593,"planeId":-1},{"runIndex":29,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-108.2657,"z":375.8994,"y":16.2593,"planeId":-1},{"runIndex":30,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-108.2657,"z":375.8994,"y":16.3233,"planeId":6},{"runIndex":30,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-109.1253,"z":375.5467,"y":16.3233,"planeId":6},{"runIndex":30,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-110.0497,"z":375.1675,"y":15.3313,"planeId":6},{"runIndex":30,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-112.8226,"z":374.0299,"y":15.3243,"planeId":6},{"runIndex":30,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-119.2929,"z":371.3754,"y":15.3703,"planeId":6},{"runIndex":30,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-119.7551,"z":371.1858,"y":16.3313,"planeId":6},{"runIndex":30,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-123.8655,"z":369.4994,"y":16.3453,"planeId":6},{"runIndex":31,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-123.8655,"z":369.4994,"y":16.3243,"planeId":6},{"runIndex":31,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-123.6723,"z":369.0372,"y":16.3243,"planeId":6},{"runIndex":31,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-123.479,"z":368.5749,"y":15.3053,"planeId":6},{"runIndex":31,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-121.566,"z":363.9994,"y":15.3733,"planeId":6},{"runIndex":32,"pieceIndex":0,"classification":"flat-or-horizontal-eave","x":-121.566,"z":363.9994,"y":19.0153,"planeId":0},{"runIndex":32,"pieceIndex":0,"classification":"flat-or-horizontal-eave","x":-140.9656,"z":355.9994,"y":19.0153,"planeId":0},{"runIndex":33,"pieceIndex":0,"classification":"sparse-short-run-column","x":-141.1586,"z":356.4621,"y":16.3213,"planeId":-1},{"runIndex":34,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-141.4662,"z":357.1996,"y":16.3213,"planeId":-1},{"runIndex":34,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-146.505,"z":355.1104,"y":16.3743,"planeId":-1},{"runIndex":34,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-149.2736,"z":353.9624,"y":17.6413,"planeId":-1},{"runIndex":34,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-150.1965,"z":353.5798,"y":17.8133,"planeId":-1},{"runIndex":34,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-153.8879,"z":352.0492,"y":16.3053,"planeId":-1},{"runIndex":34,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-157.8655,"z":350.4,"y":16.3193,"planeId":-1},{"runIndex":35,"pieceIndex":0,"classification":"sparse-short-run-column","x":-157.6729,"z":349.9373,"y":16.3113,"planeId":-1},{"runIndex":36,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-157.3659,"z":349.1997,"y":18.9473,"planeId":0},{"runIndex":36,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-158.3887,"z":348.771,"y":18.9473,"planeId":0},{"runIndex":36,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-158.8494,"z":348.5779,"y":18.4233,"planeId":0},{"runIndex":36,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-159.7708,"z":348.1916,"y":18.3673,"planeId":0},{"runIndex":36,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-160.2315,"z":347.9985,"y":16.3113,"planeId":0},{"runIndex":36,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-167.1421,"z":345.1017,"y":16.3213,"planeId":0},{"runIndex":36,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-167.6028,"z":344.9086,"y":17.6713,"planeId":0},{"runIndex":36,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-168.0635,"z":344.7155,"y":17.6713,"planeId":0},{"runIndex":36,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-168.5242,"z":344.5223,"y":17.3673,"planeId":0},{"runIndex":36,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-168.9849,"z":344.3292,"y":16.3103,"planeId":0},{"runIndex":36,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-175.4348,"z":341.6255,"y":16.3083,"planeId":0},{"runIndex":36,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-175.8955,"z":341.4324,"y":17.9013,"planeId":0},{"runIndex":36,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-177.1652,"z":340.9002,"y":17.9013,"planeId":0},{"runIndex":37,"pieceIndex":0,"classification":"flat-or-horizontal-eave","x":-177.1652,"z":340.9002,"y":16.3063,"planeId":-1},{"runIndex":37,"pieceIndex":0,"classification":"flat-or-horizontal-eave","x":-179.1654,"z":345.7002,"y":16.3063,"planeId":-1},{"runIndex":38,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-179.1654,"z":345.7002,"y":16.3153,"planeId":-1},{"runIndex":38,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-183.6853,"z":343.8193,"y":16.2963,"planeId":-1},{"runIndex":38,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-184.1465,"z":343.6273,"y":15.3333,"planeId":-1},{"runIndex":38,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-192.4484,"z":340.1726,"y":15.3313,"planeId":-1},{"runIndex":38,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-192.9096,"z":339.9807,"y":16.0303,"planeId":-1},{"runIndex":38,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-194.0654,"z":339.4997,"y":16.0303,"planeId":-1},{"runIndex":39,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-194.0654,"z":339.4997,"y":16.3483,"planeId":-1},{"runIndex":39,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-193.871,"z":339.038,"y":16.3483,"planeId":-1},{"runIndex":39,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-193.6766,"z":338.5762,"y":15.9313,"planeId":-1},{"runIndex":39,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-193.2878,"z":337.6527,"y":15.6313,"planeId":-1},{"runIndex":39,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-193.0934,"z":337.1909,"y":15.9273,"planeId":-1},{"runIndex":39,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-192.899,"z":336.7292,"y":15.3213,"planeId":-1},{"runIndex":39,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-192.7046,"z":336.2674,"y":16.0283,"planeId":-1},{"runIndex":39,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-192.3158,"z":335.3439,"y":16.3193,"planeId":-1},{"runIndex":39,"pieceIndex":0,"classification":"piecewise-stepped-or-mixed-profile","x":-191.6657,"z":333.7997,"y":16.3193,"planeId":-1},{"runIndex":40,"pieceIndex":0,"classification":"sparse-short-run-column","x":-192.1361,"z":333.6317,"y":19.1313,"planeId":-1},{"runIndex":41,"pieceIndex":0,"classification":"measured-gable-rake-profile","x":-193.0657,"z":333.2996,"y":19.5813,"planeId":0},{"runIndex":41,"pieceIndex":0,"classification":"measured-gable-rake-profile","x":-192.571,"z":332.1162,"y":19.5813,"planeId":0},{"runIndex":41,"pieceIndex":0,"classification":"measured-gable-rake-profile","x":-190.6388,"z":327.4938,"y":21.7453,"planeId":0},{"runIndex":41,"pieceIndex":0,"classification":"measured-gable-rake-profile","x":-190.0591,"z":326.1071,"y":21.3653,"planeId":0},{"runIndex":41,"pieceIndex":0,"classification":"measured-gable-rake-profile","x":-188.8997,"z":323.3337,"y":19.9113,"planeId":0},{"runIndex":41,"pieceIndex":0,"classification":"measured-gable-rake-profile","x":-188.5133,"z":322.4092,"y":19.6463,"planeId":0},{"runIndex":41,"pieceIndex":0,"classification":"measured-gable-rake-profile","x":-187.9661,"z":321.1001,"y":19.6463,"planeId":0},{"runIndex":42,"pieceIndex":0,"classification":"sparse-short-run-column","x":-187.5066,"z":321.2968,"y":18.9833,"planeId":-1},{"runIndex":43,"pieceIndex":0,"classification":"flat-or-horizontal-eave","x":-186.5657,"z":321.6996,"y":19.5773,"planeId":3},{"runIndex":43,"pieceIndex":0,"classification":"flat-or-horizontal-eave","x":-179.7656,"z":305.5999,"y":19.5773,"planeId":3},{"runIndex":44,"pieceIndex":0,"classification":"sparse-short-run-column","x":-180.2361,"z":305.4319,"y":19.0713,"planeId":-1},{"runIndex":23,"pieceIndex":0,"classification":"conservative-interpolated-weak-coverage-from-run-19","x":-88.7658,"z":334.4995,"y":19.5713,"planeId":-1},{"runIndex":23,"pieceIndex":0,"classification":"conservative-interpolated-weak-coverage-from-run-15","x":-92.2657,"z":342.9002,"y":19.6193,"planeId":-1},{"runIndex":25,"pieceIndex":0,"classification":"conservative-interpolated-weak-coverage-from-run-15","x":-93.4659,"z":342.3994,"y":19.6193,"planeId":-1},{"runIndex":25,"pieceIndex":0,"classification":"conservative-interpolated-weak-coverage-from-run-15","x":-99.9654,"z":357.9003,"y":19.6193,"planeId":-1},{"runIndex":27,"pieceIndex":0,"classification":"conservative-interpolated-weak-coverage-from-run-15","x":-98.7662,"z":358.4,"y":19.6193,"planeId":-1},{"runIndex":27,"pieceIndex":0,"classification":"conservative-interpolated-weak-coverage-from-run-29","x":-103.8662,"z":370.5001,"y":19.0233,"planeId":-1}] as const);

export interface NewCabellWallTopProfile {
  readonly totalLengthMeters: number;
  readonly measuredKnotCount: number;
  readonly maximumProjectionErrorMeters: number;
  readonly minimumY: number;
  readonly maximumY: number;
  heightAtEdge(edgeIndex: number, alongT: number): number;
  breakpointsForEdge(edgeIndex: number): readonly number[];
  projectPoint(point: readonly [number, number]): { lateralDistanceMeters: number; edgeIndex: number; edgeT: number };
  heightAtPoint(point: readonly [number, number]): number;
}

interface RingLayout {
  readonly cumulative: readonly number[];
  readonly lengths: readonly number[];
  readonly totalLength: number;
}

function ringLayout(ring: readonly (readonly number[])[]): RingLayout {
  const cumulative: number[] = [];
  const lengths: number[] = [];
  let totalLength = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index]!;
    const b = ring[(index + 1) % ring.length]!;
    const length = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!);
    cumulative.push(totalLength);
    lengths.push(length);
    totalLength += length;
  }
  return { cumulative, lengths, totalLength };
}

function projectPointToEdge(point: readonly [number, number], a: readonly number[], b: readonly number[]) {
  const dx = b[0]! - a[0]!;
  const dz = b[1]! - a[1]!;
  const lengthSquared = dx * dx + dz * dz;
  const rawT = lengthSquared < 1e-9 ? 0 : ((point[0] - a[0]!) * dx + (point[1] - a[1]!) * dz) / lengthSquared;
  const t = Math.max(0, Math.min(1, rawT));
  const x = a[0]! + dx * t;
  const z = a[1]! + dz * t;
  return { t, rawT, lateralDistanceMeters: Math.hypot(point[0] - x, point[1] - z) };
}

function projectPointToRing(ring: readonly (readonly number[])[], point: readonly [number, number]) {
  let best = { lateralDistanceMeters: Infinity, edgeIndex: 0, edgeT: 0 };
  for (let index = 0; index < ring.length; index += 1) {
    const projected = projectPointToEdge(point, ring[index]!, ring[(index + 1) % ring.length]!);
    if (projected.lateralDistanceMeters < best.lateralDistanceMeters) {
      best = { lateralDistanceMeters: projected.lateralDistanceMeters, edgeIndex: index, edgeT: projected.t };
    }
  }
  return best;
}

/** [D] Spatial sampler for the measured piecewise termination polylines. Heights
 * are stored in the evidence snapshot's pre-pad landmark frame; the live
 * terrain/provenance correction is applied at sampling time. XY ownership remains
 * the unchanged production shell, with only the evidence chain's sub-centimetre/
 * simplification registration tolerance absorbed by nearest-polyline projection. */
export function createNewCabellTerminationProfile(
  ring: readonly (readonly number[])[],
  originX: number,
  originZ: number,
  capY = Infinity,
  verticalOffsetMeters = 0,
): NewCabellWallTopProfile {
  const layout = ringLayout(ring);
  const knots = NEWCABELL_WALLTOP_TERMINATION_KNOTS.map((knot) => ({ ...knot, x: knot.x - originX, z: knot.z - originZ }));
  const localizedProjections = knots.map((knot) => projectPointToRing(ring, [knot.x, knot.z]));
  const edgeBreakpoints: number[][] = Array.from({ length: ring.length }, () => []);
  for (const knot of knots) {
    for (let edgeIndex = 0; edgeIndex < ring.length; edgeIndex += 1) {
      const projected = projectPointToEdge([knot.x, knot.z], ring[edgeIndex]!, ring[(edgeIndex + 1) % ring.length]!);
      if (projected.rawT > 1e-6 && projected.rawT < 1 - 1e-6 && projected.lateralDistanceMeters <= 0.65) {
        edgeBreakpoints[edgeIndex]!.push(projected.t);
      }
    }
  }
  for (const breakpoints of edgeBreakpoints) {
    breakpoints.sort((a, b) => a - b);
    for (let index = breakpoints.length - 1; index > 0; index -= 1) {
      if (breakpoints[index]! - breakpoints[index - 1]! < 1e-5) breakpoints.splice(index, 1);
    }
  }
  const sampleAtPoint = (x: number, z: number, edgeDirection?: readonly [number, number]): number => {
    let bestY = 0;
    let bestDistance = Infinity;
    const consider = (y: number, distance: number) => {
      if (distance < bestDistance - 1e-9) {
        bestDistance = distance;
        bestY = y;
      }
    };
    for (let index = 0; index < knots.length; index += 1) {
      const a = knots[index]!;
      const previous = knots[index - 1];
      const next = knots[index + 1];
      const hasRunSegment = (previous?.runIndex === a.runIndex && previous.pieceIndex === a.pieceIndex)
        || (next?.runIndex === a.runIndex && next.pieceIndex === a.pieceIndex);
      // Multi-knot runs are considered through their oriented segments below.
      // Counting their endpoints a second time as orientationless points makes a
      // perpendicular neighbor win exactly at shared corners despite the edge
      // ownership tie-breaker. Sparse one-point evidence remains point-like.
      if (!edgeDirection || !hasRunSegment || a.classification === "sparse-short-run-column") {
        consider(a.y, Math.hypot(x - a.x, z - a.z));
      }
      const b = knots[index + 1];
      if (!b || b.runIndex !== a.runIndex || b.pieceIndex !== a.pieceIndex) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const lengthSquared = dx * dx + dz * dz;
      if (lengthSquared < 1e-9) continue;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lengthSquared));
      const px = a.x + dx * t;
      const pz = a.z + dz * t;
      let distance = Math.hypot(x - px, z - pz);
      if (edgeDirection) {
        const length = Math.sqrt(lengthSquared);
        const alignment = length > 1e-9 ? Math.abs((dx / length) * edgeDirection[0] + (dz / length) * edgeDirection[1]) : 1;
        // Walltop runs meeting at a corner can legitimately have different
        // termination heights. When sampling a wall edge, prefer the measured
        // polyline parallel to that wall over an equally close perpendicular
        // endpoint so flat eaves do not become long false ramps toward a
        // neighboring run's corner height. The one-metre maximum angular penalty
        // is only an ownership tie-breaker; measured positions/heights are not
        // altered.
        distance += (1 - alignment) * 1.0;
      }
      consider(a.y + (b.y - a.y) * t, distance);
    }
    if (!Number.isFinite(bestDistance)) throw new Error("New Cabell termination evidence is incomplete");
    return Math.min(capY, bestY + verticalOffsetMeters);
  };
  const heightAtEdge = (edgeIndex: number, alongT: number): number => {
    const a = ring[edgeIndex]!;
    const b = ring[(edgeIndex + 1) % ring.length]!;
    const dx = b[0]! - a[0]!;
    const dz = b[1]! - a[1]!;
    const length = Math.hypot(dx, dz) || 1;
    const t = Math.max(0, Math.min(1, alongT));
    return sampleAtPoint(a[0]! + dx * t, a[1]! + dz * t, [dx / length, dz / length]);
  };
  // Reduce only vertically redundant emission breakpoints. The sampler above remains
  // the full measured polyline; this is a 0.35m maximum-vertical-deviation render
  // simplification, inside the contract's ±0.5m reproduction gate. Gable/rake
  // inflections with structural height change are retained rather than flattened.
  for (let edgeIndex = 0; edgeIndex < edgeBreakpoints.length; edgeIndex += 1) {
    const stops = [0, ...edgeBreakpoints[edgeIndex]!, 1];
    if (stops.length <= 3) continue;
    const keep = new Set<number>([0, stops.length - 1]);
    const reduceRun = (first: number, last: number): void => {
      if (last <= first + 1) return;
      const t0 = stops[first]!;
      const t1 = stops[last]!;
      const y0 = heightAtEdge(edgeIndex, t0);
      const y1 = heightAtEdge(edgeIndex, t1);
      let greatestDeviation = 0;
      let greatestIndex = first;
      for (let index = first + 1; index < last; index += 1) {
        const t = stops[index]!;
        const linearY = y0 + (y1 - y0) * ((t - t0) / (t1 - t0));
        const deviation = Math.abs(heightAtEdge(edgeIndex, t) - linearY);
        if (deviation > greatestDeviation) {
          greatestDeviation = deviation;
          greatestIndex = index;
        }
      }
      if (greatestDeviation > 0.35) {
        keep.add(greatestIndex);
        reduceRun(first, greatestIndex);
        reduceRun(greatestIndex, last);
      }
    };
    reduceRun(0, stops.length - 1);
    edgeBreakpoints[edgeIndex] = stops.filter((_, index) => keep.has(index)).slice(1, -1);
  }
  const heights = knots.map((knot) => Math.min(capY, knot.y + verticalOffsetMeters));
  return {
    totalLengthMeters: layout.totalLength,
    measuredKnotCount: knots.length,
    maximumProjectionErrorMeters: Math.max(...localizedProjections.map((projection) => projection.lateralDistanceMeters)),
    minimumY: Math.min(...heights),
    maximumY: Math.max(...heights),
    heightAtEdge,
    breakpointsForEdge(edgeIndex) {
      return edgeBreakpoints[edgeIndex] ?? [];
    },
    projectPoint(point) {
      return projectPointToRing(ring, point);
    },
    heightAtPoint(point) {
      return sampleAtPoint(point[0], point[1]);
    },
  };
}

/** [M]/[D] Reads the live terrain provenance datum. The fallback exists only for
 * terrainless structural construction probes; production terrain supplies the
 * provenance value and tests pin the current equivalence. */
export function newCabellOuterOriginElevationMeters(terrain?: TerrainSampler): number {
  const provenance = terrain?.terrain?.provenance?.verticalAlignment?.outerOriginElevationMeters;
  return Number.isFinite(provenance) ? provenance! : NEWCABELL_PROVENANCE_FALLBACK_OUTER_ORIGIN_ELEVATION_METERS;
}

function crossY(ax: number, az: number, bx: number, bz: number, cx: number, cz: number): number {
  return (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
}

/** Emit all seven measured LAZ plane ownership surfaces once into the landmark's
 * existing merged solid sink. Input/output horizontal coordinates are the unchanged
 * world-local shell; only the landmark-local translation is applied at emission. */
export function pushNewCabellMeasuredRoofscape(
  sink: GeometrySink,
  originX: number,
  originZ: number,
  parentPadBaseY: number,
  outerOriginElevationMeters: number,
  hex: number,
): number {
  const [r, g, b] = colorRGB(hex);
  const startTriangles = sink.triangleCount;
  for (const face of NEWCABELL_ROOF_FACES) {
    const plane = NEWCABELL_ROOF_PLANES[face.planeId];
    if (!plane || plane.planeId !== face.planeId) throw new Error(`New Cabell roof plane evidence order mismatch at ${face.planeId}`);
    const outer = ensureCCW(face.shell as readonly Vec2[]);
    const flat: number[] = [];
    const holeIndices: number[] = [];
    for (const point of outer) flat.push(point[0], point[1]);
    for (const hole of face.holes) {
      holeIndices.push(flat.length / 2);
      const inner = ensureCCW(hole as readonly Vec2[]).reverse();
      for (const point of inner) flat.push(point[0], point[1]);
    }
    const indices = earcut(flat, holeIndices.length > 0 ? holeIndices : undefined, 2);
    if (indices.length < 3) continue;
    const normalLength = Math.hypot(plane.a, 1, plane.b) || 1;
    const nx = -plane.a / normalLength;
    const ny = 1 / normalLength;
    const nz = -plane.b / normalLength;
    const yAt = (x: number, z: number) => plane.a * x + plane.b * z + plane.c - outerOriginElevationMeters - parentPadBaseY;
    for (let index = 0; index + 2 < indices.length; index += 3) {
      const ia = indices[index]! * 2;
      const ib = indices[index + 1]! * 2;
      const ic = indices[index + 2]! * 2;
      const wax = flat[ia]!;
      const waz = flat[ia + 1]!;
      const wbx = flat[ib]!;
      const wbz = flat[ib + 1]!;
      const wcx = flat[ic]!;
      const wcz = flat[ic + 1]!;
      const ax = wax - originX;
      const az = waz - originZ;
      const bx = wbx - originX;
      const bz = wbz - originZ;
      const cx = wcx - originX;
      const cz = wcz - originZ;
      if (crossY(wax, waz, wbx, wbz, wcx, wcz) >= 0) {
        pushTri(sink, ax, yAt(wax, waz), az, bx, yAt(wbx, wbz), bz, cx, yAt(wcx, wcz), cz, nx, ny, nz, r, g, b);
      } else {
        pushTri(sink, ax, yAt(wax, waz), az, cx, yAt(wcx, wcz), cz, bx, yAt(wbx, wbz), bz, nx, ny, nz, r, g, b);
      }
    }
  }
  return sink.triangleCount - startTriangles;
}
