import earcut from "earcut";
import type { Vec2 } from "@/types/world";
import { colorRGB, pushQuadHex, pushTri, type GeometrySink } from "../render/merge";
import { ensureCCW } from "./geo";
import type { TerrainSampler } from "./terrain-sampler";

/**
 * Evidence-labelled measured James Monroe Hall roofscape (R5MONROEROOF1).
 *
 * [M] OSM relation/4167951 supplies the unchanged multipolygon shell: outer
 * way/44528193 and exactly one open courtyard hole way/44528373. No nested
 * building parts exist. USGS LAZ tile USGS_LPC_VA_Central_D24_17SQC180120
 * (EPSG:6346 horizontal, EPSG:5703 NAVD88 vertical, SHA256
 * 3716a8892596000786318e64718cc520a0853f40f6f968a674fb92f0abfe4752) was segmented
 * by R5MONROEEV0 into 32 plane components with final orthogonal RMSE
 * 0.02737-0.10633m and 96.605% assigned single-return coverage.
 *
 * [D] Face ownership is a deterministic arrangement of analytic intersections
 * for the evidence-bearing sloped-plane seams, extended beyond the shell as in
 * prior measured roof lanes, plus bounded 0.5m occupied-cell ownership for the
 * low courtyard roofs and scan-separated hip/end fragments 2/8/9/12/15/16/19/23/31.
 * Sparse fragments 28/29/30 are not expanded into broad decks; the thin residual
 * is disclosed rather than invented. Coverage-aware simplification is 0.5m on
 * interior ownership lines only; exterior/courtyard XY remains the unchanged OSM shell.
 * Sub-1.0m² arrangement artifacts are reassigned to dominant touching neighbours.
 *
 * [M]/[D] Plane coefficients express measured NAVD88 z as a*xLocal+b*zLocal+c.
 * They are first-order simulator-local registrations of the exact measured UTM
 * plane equations anchored at measured centroids, not vertical retuning. Runtime
 * height is zAbs-liveOuterOriginElevation-liveParentPadBase. Walltop knots are
 * R5MONROEEV0 piecewise plane-corrected termination vertices in the same pre-pad
 * frame; raw-only/short teeth are not independently interpolated.
 *
 * [I]/[U] Vertical internal closure is retained for the 35 longest measured
 * wall/curb/gable-backed transition segments (about 198m, 85% of extracted closure
 * length). Shorter residual contact teeth are disclosed rather than expanded into
 * unsupported precision. This closes multi-level roof volume without fabricating
 * wall evidence for every scan-fragment contact; exact occluded wall XY remains
 * uncertain even for retained closure.
 *
 * [U] Exact vertical wall XY at occluded transitions, membrane seams, gutters,
 * fascia/eave projection, rooftop equipment, and sparse fragments 28/29/30 remain
 * unresolved. No dormers, vents, equipment, parapets, or invented flat decks are added.
 */
export interface MonroePlaneCoefficient {
  readonly planeId: number;
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly slopeDeg: number;
  readonly pointCount: number;
}

export interface MonroeRoofFace {
  readonly planeId: number;
  readonly shell: readonly (readonly [number, number])[];
  readonly holes: readonly (readonly (readonly [number, number])[])[];
}

export interface MonroeTerminationKnot {
  readonly segmentId: string;
  readonly pieceIndex: number;
  readonly ringKind: "outerShell" | "courtyardRing";
  readonly classification: string;
  readonly x: number;
  readonly z: number;
  readonly y: number;
  readonly planeId: number;
}

export interface MonroeInternalWallSegment {
  readonly highPlaneId: number;
  readonly lowPlaneId: number;
  readonly x1z1Local: readonly [number, number];
  readonly x2z2Local: readonly [number, number];
  readonly topZ1: number;
  readonly topZ2: number;
  readonly bottomZ1: number;
  readonly bottomZ2: number;
  readonly normalLocalXZ: readonly [number, number];
  readonly lengthM: number;
  readonly verticalSeparationM: number;
}

export const MONROE_PROVENANCE_FALLBACK_OUTER_ORIGIN_ELEVATION_METERS = 174.90011596679688;
export const MONROE_PROVENANCE_FALLBACK_PAD_BASE_Y = -0.069;
export const MONROE_WALLTOP_CONTRACT_NAVD88_TO_PRE_PAD_LOCAL_Y = 174.8311159667969;
export const MONROE_ROOF_FACE_COUNT = 43;
export const MONROE_ROOF_SOURCE_PLANE_IDS = Object.freeze([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 31] as const);
export const MONROE_WALLTOP_KNOT_COUNT = 98;
export const MONROE_INTERNAL_WALL_SEGMENT_COUNT = 62;
export const MONROE_ROOF_FACE_TRIANGLE_EVIDENCE_COUNT = 346;

export const MONROE_ROOF_PLANES: readonly MonroePlaneCoefficient[] = Object.freeze([{"planeId":0,"a":-0.4614553738,"b":-0.1974655787,"c":77.7461278834,"slopeDeg":26.635,"pointCount":4001},{"planeId":1,"a":-0.1977120977,"b":0.4599350872,"c":95.6054222012,"slopeDeg":26.641,"pointCount":3614},{"planeId":2,"a":-0.1970397616,"b":0.4571647097,"c":96.0019305574,"slopeDeg":26.512,"pointCount":151},{"planeId":3,"a":0.4565412725,"b":0.1934859544,"c":268.7782452467,"slopeDeg":26.356,"pointCount":3746},{"planeId":4,"a":-0.4641442451,"b":-0.1986607269,"c":100.7564975458,"slopeDeg":26.769,"pointCount":3328},{"planeId":5,"a":0.1978853883,"b":-0.4570871316,"c":284.8297442622,"slopeDeg":26.524,"pointCount":3450},{"planeId":6,"a":0.4618786804,"b":0.1958959793,"c":293.2401130305,"slopeDeg":26.624,"pointCount":3138},{"planeId":7,"a":-0.2317374613,"b":0.5398204173,"c":97.0241111783,"slopeDeg":30.484,"pointCount":2395},{"planeId":8,"a":-0.0017730243,"b":-0.0007218391,"c":178.9211717594,"slopeDeg":0.11,"pointCount":1159},{"planeId":9,"a":0.0003981612,"b":0.0008188259,"c":179.3485451438,"slopeDeg":0.052,"pointCount":1020},{"planeId":10,"a":0.2339459138,"b":-0.5429957016,"c":281.1592692829,"slopeDeg":30.645,"pointCount":1996},{"planeId":11,"a":0.1879065861,"b":-0.4380672648,"c":275.4538826721,"slopeDeg":25.532,"pointCount":599},{"planeId":12,"a":0.1955663805,"b":-0.4385552522,"c":277.5342746452,"slopeDeg":25.695,"pointCount":575},{"planeId":13,"a":0.2078786564,"b":-0.4566899961,"c":282.0279809451,"slopeDeg":26.692,"pointCount":333},{"planeId":14,"a":0.1827465255,"b":-0.4592300383,"c":275.9126891866,"slopeDeg":26.35,"pointCount":298},{"planeId":15,"a":-0.196389151,"b":0.4575998777,"c":91.2072306508,"slopeDeg":26.519,"pointCount":557},{"planeId":16,"a":-0.2002771003,"b":0.4615733736,"c":89.8266790456,"slopeDeg":26.757,"pointCount":467},{"planeId":17,"a":-0.191145148,"b":0.4669740088,"c":91.3615568727,"slopeDeg":26.823,"pointCount":283},{"planeId":18,"a":-0.2029305071,"b":0.4618673309,"c":89.0680747575,"slopeDeg":26.817,"pointCount":260},{"planeId":19,"a":0.224654997,"b":-0.5187801739,"c":273.2835095603,"slopeDeg":29.531,"pointCount":387},{"planeId":20,"a":0.2238453107,"b":-0.5227226714,"c":273.3281298483,"slopeDeg":29.675,"pointCount":348},{"planeId":21,"a":-0.23131753,"b":0.5281832861,"c":93.9632015268,"slopeDeg":30.019,"pointCount":333},{"planeId":22,"a":-0.2332450798,"b":0.5335652229,"c":93.0923630236,"slopeDeg":30.264,"pointCount":313},{"planeId":23,"a":-0.0894780166,"b":0.2016939634,"c":151.7111701506,"slopeDeg":12.467,"pointCount":99},{"planeId":24,"a":0.2012142156,"b":-0.4598072116,"c":266.4471414024,"slopeDeg":26.699,"pointCount":338},{"planeId":25,"a":0.1921085731,"b":-0.4490346262,"c":263.5800794665,"slopeDeg":26.078,"pointCount":323},{"planeId":26,"a":-0.1960131902,"b":0.4517029626,"c":106.0493674588,"slopeDeg":26.262,"pointCount":283},{"planeId":27,"a":-0.191733013,"b":0.4638856099,"c":106.027719412,"slopeDeg":26.703,"pointCount":266},{"planeId":28,"a":-0.0106675505,"b":0.0227080207,"c":179.2931205192,"slopeDeg":1.44,"pointCount":232},{"planeId":29,"a":0.0213374876,"b":-0.0505458096,"c":191.680489414,"slopeDeg":3.147,"pointCount":131},{"planeId":30,"a":-0.1419860716,"b":0.331828996,"c":130.6300376218,"slopeDeg":19.884,"pointCount":132},{"planeId":31,"a":0.0119357163,"b":-0.0192182729,"c":191.7562402014,"slopeDeg":1.298,"pointCount":164}] as const);

export const MONROE_ROOF_FACES: readonly MonroeRoofFace[] = Object.freeze([{"planeId":0,"shell":[[-268.7896,97.3007],[-270.0754,92.7428],[-270.9995,89.4672],[-271.0192,89.3975],[-271.0274,89.3682],[-271.4444,89.1783],[-271.5087,89.1603],[-271.5575,89.2265],[-271.4793,89.2602],[-275.5468,98.8078],[-269.9655,101.1998],[-268.9655,98.7998],[-267.3775,99.4865],[-268.1472,97.5625]],"holes":[]},{"planeId":0,"shell":[[-271.4444,89.1783],[-262.3956,85.3228],[-262.9649,84.9191],[-257.6392,72.5241],[-253.6599,73.1329],[-256.6142,71.5487],[-254.9563,65.5749],[-254.2291,65.8049],[-256.399,61.2329],[-257.3103,59.3129],[-250.1763,57.0858],[-249.9656,55.3998],[-255.9622,52.8371],[-260.1918,62.7651],[-260.2058,62.7979],[-260.4199,62.9148],[-260.2808,62.9739]],"holes":[]},{"planeId":0,"shell":[[-253.6599,73.1329],[-257.4387,83.2108],[-257.4129,83.1998],[-257.3977,83.1649],[-257.2092,82.7317],[-254.6844,76.9291],[-252.3656,71.5998],[-251.2492,72.0833],[-251.3093,71.9567],[-252.5948,70.6539]],"holes":[]},{"planeId":1,"shell":[[-262.3956,85.3228],[-271.4444,89.1783],[-271.0274,89.3682],[-268.513,90.1993],[-270.5717,89.228],[-262.9917,85.9215],[-260.523,86.9911],[-262.6801,92.9514],[-262.8138,92.8883],[-262.8461,92.9845],[-235.7894,104.6566],[-235.9316,104.357],[-237.4946,103.6609],[-235.3375,97.7005],[-234.346,97.978],[-234.8384,97.714],[-233.5619,94.3946],[-233.7019,94.0298],[-234.1656,95.0998],[-241.9285,91.7218],[-242.0495,91.6691],[-242.1517,91.6247],[-242.2051,91.6014],[-250.3591,88.0532],[-258.0656,84.6998],[-257.5696,83.5599],[-259.4579,84.5121],[-260.0239,87.0045]],"holes":[]},{"planeId":1,"shell":[[-231.8841,99.2982],[-229.2841,106.8728],[-228.6724,107.1289],[-231.7515,99.1097]],"holes":[]},{"planeId":2,"shell":[[-225.3826,98.9719],[-224.7246,98.9896],[-223.8853,99.0123],[-216.8178,96.1935],[-216.2785,94.7034],[-224.2898,97.9688],[-224.3576,97.9964],[-227.9316,90.3097],[-227.9717,90.4131]],"holes":[]},{"planeId":3,"shell":[[-233.3518,109.7926],[-238.7242,111.996],[-238.7156,111.9998],[-238.6948,112.009],[-238.6221,112.0414],[-237.3656,112.5998],[-238.2656,114.7998],[-232.5042,117.2547],[-228.4811,107.8093],[-228.3973,107.8455],[-228.4255,107.7721],[-228.4479,107.7137]],"holes":[]},{"planeId":3,"shell":[[-230.0922,88.3127],[-229.5622,86.4032],[-230.3521,86.2995],[-230.578,86.8208],[-231.2114,88.2825]],"holes":[]},{"planeId":3,"shell":[[-228.4479,107.7137],[-224.7246,98.9896],[-225.3826,98.9719],[-227.9717,90.4131],[-230.8457,97.8216],[-231.7515,99.1097],[-228.6724,107.1289]],"holes":[]},{"planeId":3,"shell":[[-224.3576,97.9964],[-224.2898,97.9688],[-217.2103,81.3246],[-225.819,84.8641],[-227.9316,90.3097]],"holes":[]},{"planeId":3,"shell":[[-217.1852,81.2886],[-212.8796,71.1799],[-218.4656,68.7998],[-219.4656,70.9998],[-219.7135,70.8946],[-216.825,76.8309],[-217.2938,76.6293],[-217.3069,77.1218],[-218.6588,77.5342]],"holes":[]},{"planeId":4,"shell":[[-228.4811,107.8093],[-232.5042,117.2547],[-231.7084,117.5937],[-230.8349,117.9659],[-229.1273,118.6935],[-226.7656,119.6998],[-225.2656,116.1998],[-225.1758,116.2357],[-228.3973,107.8455]],"holes":[]},{"planeId":4,"shell":[[-213.654,90.2855],[-217.1631,81.3449],[-217.1765,81.3107],[-217.1852,81.2886],[-217.2103,81.3246],[-224.2898,97.9688],[-216.2785,94.7034],[-216.8178,96.1935],[-223.8853,99.0123],[-224.7246,98.9896],[-228.4479,107.7137],[-228.4255,107.7721],[-227.7743,107.505],[-219.1759,103.9785],[-219.1328,103.8716],[-219.102,103.7952],[-219.0743,103.7266],[-215.3105,94.393],[-214.2259,91.7035]],"holes":[]},{"planeId":4,"shell":[[-215.0672,80.4434],[-208.6153,77.7907],[-206.9656,73.6998],[-212.8796,71.1799],[-217.1852,81.2886],[-217.1765,81.3107]],"holes":[]},{"planeId":5,"shell":[[-264.8371,98.9118],[-268.1472,97.5625],[-267.3775,99.4865],[-265.2655,100.3998],[-265.5926,101.2175],[-265.8655,101.8998],[-253.6656,107.0998],[-241.0656,112.4998],[-240.5656,111.1998],[-239.1656,111.7998],[-238.7242,111.996],[-233.3518,109.7926],[-235.7894,104.6566],[-262.8461,92.9845]],"holes":[]},{"planeId":6,"shell":[[-279.6891,92.6912],[-281.1655,96.3998],[-275.5468,98.8078],[-271.4793,89.2602],[-271.5575,89.2265]],"holes":[]},{"planeId":6,"shell":[[-274.9044,80.6724],[-271.5087,89.1603],[-271.4444,89.1783],[-260.2808,62.9739],[-260.4199,62.9148],[-269.3165,66.6362]],"holes":[]},{"planeId":6,"shell":[[-260.1918,62.7651],[-255.9622,52.8371],[-256.8982,52.4371],[-260.1632,51.0418],[-261.5088,50.4668],[-261.6655,50.3998],[-263.3655,54.5998]],"holes":[]},{"planeId":7,"shell":[[-221.5746,70.1051],[-221.5746,70.1051],[-222.7656,69.5998],[-222.2447,68.3978],[-222.148,68.1745],[-222.068,67.99],[-221.854,67.4962],[-221.6247,66.9668],[-221.4656,66.5998],[-221.8921,66.4173],[-222.3038,66.241],[-230.113,62.8987],[-238.5526,59.2865],[-245.0736,56.4956],[-246.4283,55.9158],[-246.4656,55.8998],[-246.48,55.9319],[-246.9786,57.0441],[-247.1155,57.3497],[-247.1445,57.4143],[-247.1447,57.4147],[-247.4765,58.155],[-247.7656,58.7998],[-249.2054,58.2239],[-254.6063,60.483],[-254.7234,60.532],[-224.7062,73.4414],[-219.5374,75.2957]],"holes":[]},{"planeId":8,"shell":[[-257.4129,83.1998],[-257.4387,83.2108],[-253.6599,73.1329],[-257.6392,72.5241],[-262.9649,84.9191],[-262.3956,85.3228],[-260.0239,87.0045],[-259.4579,84.5121],[-257.5696,83.5599],[-257.5696,83.5599],[-257.5696,83.5599],[-257.4638,83.3167]],"holes":[]},{"planeId":8,"shell":[[-251.3093,71.9567],[-251.2492,72.0833],[-251.1359,72.1324],[-248.5052,73.2718],[-246.1736,73.3346],[-245.2112,74.6985],[-244.1639,72.8873],[-252.0823,70.1662],[-252.5278,68.148],[-251.4895,66.6714],[-254.2291,65.8049],[-254.9563,65.5749],[-256.6142,71.5487],[-253.6599,73.1329],[-252.5948,70.6539]],"holes":[]},{"planeId":9,"shell":[[-229.5622,86.4032],[-230.0922,88.3127],[-231.2114,88.2825],[-233.7019,94.0298],[-233.5619,94.3946],[-234.8384,97.714],[-234.346,97.978],[-231.8841,99.2982],[-231.7515,99.1097],[-230.8457,97.8216],[-227.9717,90.4131],[-227.9316,90.3097],[-225.819,84.8641],[-223.5158,78.927],[-223.3362,78.4639],[-225.6786,77.723],[-226.803,77.3674],[-227.8555,80.0164],[-227.6656,80.0998],[-230.3521,86.2995]],"holes":[]},{"planeId":10,"shell":[[-254.7234,60.532],[-256.399,61.2329],[-254.2291,65.8049],[-251.4895,66.6714],[-252.5278,68.148],[-252.0823,70.1662],[-244.1639,72.8873],[-245.2112,74.6985],[-242.692,75.7896],[-241.3675,76.3633],[-240.9271,76.554],[-240.586,76.7018],[-240.3092,76.8217],[-236.6656,78.3998],[-235.8656,76.4998],[-227.8555,80.0164],[-226.803,77.3674],[-225.6786,77.723],[-224.7062,73.4414]],"holes":[[[-233.6696,72.6685],[-235.5483,73.5493],[-234.7214,74.6463],[-243.0987,70.4083],[-242.0241,70.688],[-242.5996,70.4217],[-242.047,68.4304],[-237.5954,70.055],[-237.6222,71.0574],[-236.1115,70.5966],[-233.6429,71.6662]]]},{"planeId":10,"shell":[[-245.2112,74.6985],[-246.1736,73.3346],[-248.5052,73.2718],[-248.0933,73.4502],[-246.0518,74.3344],[-245.7006,74.4865]],"holes":[]},{"planeId":10,"shell":[[-217.2103,81.3246],[-217.1852,81.2886],[-218.6588,77.5342],[-223.5158,78.927],[-225.819,84.8641]],"holes":[]},{"planeId":11,"shell":[[-235.9316,104.357],[-235.7894,104.6566],[-233.3518,109.7926],[-228.4479,107.7137],[-228.6724,107.1289],[-229.2841,106.8728],[-229.1039,107.3978]],"holes":[]},{"planeId":12,"shell":[[-270.9995,89.4672],[-270.0754,92.7428],[-268.7896,97.3007],[-268.1472,97.5625],[-264.8371,98.9118],[-262.8461,92.9845],[-262.8138,92.8883],[-268.513,90.1993],[-271.0274,89.3682],[-271.0192,89.3975]],"holes":[]},{"planeId":13,"shell":[[-228.3973,107.8455],[-225.1758,116.2357],[-224.2656,116.5998],[-221.8707,110.661],[-221.8511,110.6123],[-221.8121,110.5155],[-221.6347,110.0758],[-227.7743,107.505],[-228.4255,107.7721]],"holes":[]},{"planeId":14,"shell":[[-279.1027,91.2182],[-279.6891,92.6912],[-271.5575,89.2265],[-271.5087,89.1603],[-277.2893,86.6631],[-277.2979,86.6847],[-277.3176,86.7342],[-277.3265,86.7565],[-277.7578,87.8399]],"holes":[]},{"planeId":15,"shell":[[-231.8841,99.2982],[-234.346,97.978],[-235.3375,97.7005],[-237.4946,103.6609],[-235.9316,104.357],[-229.1039,107.3978],[-229.2841,106.8728]],"holes":[]},{"planeId":16,"shell":[[-270.5717,89.228],[-268.513,90.1993],[-262.8138,92.8883],[-262.6801,92.9514],[-260.523,86.9911],[-262.9917,85.9215]],"holes":[]},{"planeId":17,"shell":[[-227.7743,107.505],[-221.6347,110.0758],[-221.469,109.6649],[-220.2237,106.5767],[-219.1759,103.9785]],"holes":[]},{"planeId":18,"shell":[[-271.5087,89.1603],[-274.9044,80.6724],[-277.2893,86.6631]],"holes":[]},{"planeId":19,"shell":[[-217.2802,76.1194],[-219.5374,75.2957],[-224.7062,73.4414],[-225.6786,77.723],[-223.3362,78.4639],[-223.5158,78.927],[-218.6588,77.5342],[-217.3069,77.1218],[-217.2938,76.6293]],"holes":[]},{"planeId":20,"shell":[[-254.6063,60.483],[-257.3103,59.3129],[-256.399,61.2329],[-254.7234,60.532]],"holes":[]},{"planeId":21,"shell":[[-216.825,76.8309],[-219.7135,70.8946],[-221.5746,70.1051],[-219.5374,75.2957],[-217.2802,76.1194],[-217.2938,76.6293]],"holes":[]},{"planeId":22,"shell":[[-254.6063,60.483],[-249.2054,58.2239],[-250.2656,57.7998],[-250.1763,57.0858],[-257.3103,59.3129]],"holes":[]},{"planeId":23,"shell":[[-235.6928,73.6171],[-242.0241,70.688],[-243.0987,70.4083],[-234.7214,74.6463],[-235.5483,73.5493]],"holes":[]},{"planeId":24,"shell":[[-217.1631,81.3449],[-213.654,90.2855],[-212.9828,88.6209],[-212.7517,88.0478],[-212.1242,86.4919],[-211.1019,83.9567],[-211.0913,83.9305],[-211.0806,83.904],[-213.9845,82.6686],[-215.0672,80.4434],[-217.1765,81.3107]],"holes":[]},{"planeId":25,"shell":[[-260.2058,62.7979],[-266.6782,60.009],[-266.7611,60.2172],[-267.6912,62.5535],[-269.3165,66.6362],[-260.4199,62.9148]],"holes":[]},{"planeId":26,"shell":[[-260.1918,62.7651],[-263.3655,54.5998],[-264.3655,54.1998],[-265.0651,55.9571],[-265.1003,56.0453],[-265.1084,56.0658],[-266.6782,60.009],[-260.2058,62.7979]],"holes":[]},{"planeId":27,"shell":[[-213.9845,82.6686],[-211.0806,83.904],[-210.8574,83.3506],[-209.7058,80.4947],[-209.5061,79.9995],[-209.4989,79.9816],[-208.6153,77.7907],[-215.0672,80.4434]],"holes":[]},{"planeId":31,"shell":[[-237.5954,70.055],[-242.047,68.4304],[-242.5996,70.4217],[-242.0241,70.688],[-235.6928,73.6171],[-235.5483,73.5493],[-233.6696,72.6685],[-233.6429,71.6662],[-236.1115,70.5966],[-237.6222,71.0574]],"holes":[]}] as const);

export const MONROE_WALLTOP_TERMINATION_KNOTS: readonly MonroeTerminationKnot[] = Object.freeze([{"segmentId":"innerCourtyard0:0","pieceIndex":0,"ringKind":"courtyardRing","classification":"horizontal-eave","x":-233.806,"z":94.2699,"y":4.5016,"planeId":9},{"segmentId":"innerCourtyard0:0","pieceIndex":0,"ringKind":"courtyardRing","classification":"horizontal-eave","x":-228.0289,"z":80.9381,"y":4.4929,"planeId":9},{"segmentId":"innerCourtyard0:3","pieceIndex":0,"ringKind":"courtyardRing","classification":"horizontal-eave","x":-245.3163,"z":74.653,"y":4.471,"planeId":8},{"segmentId":"innerCourtyard0:3","pieceIndex":0,"ringKind":"courtyardRing","classification":"horizontal-eave","x":-251.2761,"z":72.0717,"y":4.4834,"planeId":8},{"segmentId":"innerCourtyard0:4","pieceIndex":0,"ringKind":"courtyardRing","classification":"horizontal-eave","x":-252.6936,"z":72.3535,"y":4.4857,"planeId":8},{"segmentId":"innerCourtyard0:4","pieceIndex":0,"ringKind":"courtyardRing","classification":"horizontal-eave","x":-257.6911,"z":83.839,"y":4.4863,"planeId":8},{"segmentId":"innerCourtyard0:5","pieceIndex":0,"ringKind":"courtyardRing","classification":"horizontal-eave","x":-256.9203,"z":85.1982,"y":10.7433,"planeId":1},{"segmentId":"innerCourtyard0:5","pieceIndex":0,"ringKind":"courtyardRing","classification":"horizontal-eave","x":-235.3894,"z":94.5673,"y":10.7956,"planeId":1},{"segmentId":"outerShell:1","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-247.5607,"z":58.3426,"y":11.0415,"planeId":7},{"segmentId":"outerShell:1","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-246.9459,"z":56.9711,"y":10.1587,"planeId":7},{"segmentId":"outerShell:1","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-246.7409,"z":56.514,"y":9.5764,"planeId":30},{"segmentId":"outerShell:10","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-227.4554,"z":119.4059,"y":7.7458,"planeId":4},{"segmentId":"outerShell:10","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-232.511,"z":117.2517,"y":10.5128,"planeId":3},{"segmentId":"outerShell:10","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-237.5667,"z":115.0976,"y":7.7879,"planeId":3},{"segmentId":"outerShell:14","pieceIndex":0,"ringKind":"outerShell","classification":"horizontal-eave","x":-242.2141,"z":112.0089,"y":10.8831,"planeId":5},{"segmentId":"outerShell:14","pieceIndex":0,"ringKind":"outerShell","classification":"horizontal-eave","x":-264.2644,"z":102.5842,"y":10.8276,"planeId":5},{"segmentId":"outerShell:18","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-270.6431,"z":100.9094,"y":7.8483,"planeId":0},{"segmentId":"outerShell:18","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-275.6942,"z":98.7446,"y":10.6067,"planeId":0},{"segmentId":"outerShell:18","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-276.1534,"z":98.5478,"y":10.195,"planeId":6},{"segmentId":"outerShell:18","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-280.2862,"z":96.7767,"y":7.9392,"planeId":6},{"segmentId":"outerShell:19","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-280.7022,"z":95.236,"y":7.4453,"planeId":6},{"segmentId":"outerShell:19","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-279.4048,"z":91.9772,"y":7.4061,"planeId":6},{"segmentId":"outerShell:19","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-279.2195,"z":91.5117,"y":8.0422,"planeId":14},{"segmentId":"outerShell:19","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-277.3662,"z":86.8563,"y":10.5187,"planeId":14},{"segmentId":"outerShell:19","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-277.1809,"z":86.3908,"y":10.3733,"planeId":18},{"segmentId":"outerShell:19","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-275.5129,"z":82.2009,"y":8.0996,"planeId":18},{"segmentId":"outerShell:19","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-275.3275,"z":81.7354,"y":7.283,"planeId":6},{"segmentId":"outerShell:19","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-268.8409,"z":65.4416,"y":7.0871,"planeId":6},{"segmentId":"outerShell:19","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-268.6556,"z":64.9761,"y":7.9739,"planeId":25},{"segmentId":"outerShell:19","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-266.6169,"z":59.8551,"y":10.665,"planeId":25},{"segmentId":"outerShell:19","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-266.4316,"z":59.3896,"y":10.2561,"planeId":26},{"segmentId":"outerShell:19","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-264.9489,"z":55.6653,"y":8.2832,"planeId":26},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-245.3174,"z":56.3912,"y":9.4683,"planeId":7},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-244.8581,"z":56.5878,"y":9.3336,"planeId":30},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-244.3988,"z":56.7844,"y":9.4676,"planeId":7},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-243.0209,"z":57.3741,"y":9.4667,"planeId":7},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-242.5616,"z":57.5707,"y":9.3337,"planeId":30},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-242.1023,"z":57.7673,"y":9.3337,"planeId":30},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-241.6431,"z":57.9639,"y":9.4657,"planeId":7},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-241.1838,"z":58.1604,"y":9.4654,"planeId":7},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-240.7245,"z":58.357,"y":9.3337,"planeId":30},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-240.2652,"z":58.5536,"y":9.4648,"planeId":7},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-239.3466,"z":58.9467,"y":9.4641,"planeId":7},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-238.8873,"z":59.1433,"y":9.3338,"planeId":30},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-237.9687,"z":59.5365,"y":9.3338,"planeId":30},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-237.5094,"z":59.733,"y":9.4628,"planeId":7},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-237.0501,"z":59.9296,"y":9.3339,"planeId":30},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-236.5909,"z":60.1262,"y":8.7634,"planeId":29},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-236.1316,"z":60.3228,"y":9.3339,"planeId":30},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-235.6723,"z":60.5193,"y":9.4616,"planeId":7},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-235.213,"z":60.7159,"y":9.3339,"planeId":30},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-234.7537,"z":60.9125,"y":9.4609,"planeId":7},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-234.2944,"z":61.1091,"y":9.334,"planeId":30},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-233.8351,"z":61.3056,"y":9.334,"planeId":30},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-233.3758,"z":61.5022,"y":8.7624,"planeId":29},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-232.9165,"z":61.6988,"y":9.334,"planeId":30},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-232.4572,"z":61.8954,"y":9.4593,"planeId":7},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-230.1608,"z":62.8783,"y":9.4577,"planeId":7},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-229.7015,"z":63.0748,"y":8.7613,"planeId":29},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-229.2422,"z":63.2714,"y":9.3342,"planeId":30},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-228.7829,"z":63.468,"y":9.4568,"planeId":7},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-228.3236,"z":63.6646,"y":9.3342,"planeId":30},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-227.8643,"z":63.8611,"y":9.4561,"planeId":7},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-225.1086,"z":65.0406,"y":9.4542,"planeId":7},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-224.6493,"z":65.2372,"y":9.3343,"planeId":30},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-224.19,"z":65.4337,"y":9.4536,"planeId":7},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-223.7307,"z":65.6303,"y":9.3344,"planeId":30},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-223.2714,"z":65.8269,"y":9.453,"planeId":7},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-222.8121,"z":66.0235,"y":9.4526,"planeId":7},{"segmentId":"outerShell:21","pieceIndex":0,"ringKind":"outerShell","classification":"horizontal-eave","x":-263.1775,"z":54.1353,"y":7.4881,"planeId":6},{"segmentId":"outerShell:21","pieceIndex":0,"ringKind":"outerShell","classification":"horizontal-eave","x":-261.8615,"z":50.8841,"y":7.459,"planeId":6},{"segmentId":"outerShell:22","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-260.9678,"z":50.698,"y":7.8353,"planeId":6},{"segmentId":"outerShell:22","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-256.3739,"z":52.6612,"y":10.3418,"planeId":6},{"segmentId":"outerShell:22","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-255.9145,"z":52.8575,"y":10.5403,"planeId":0},{"segmentId":"outerShell:22","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-250.8612,"z":55.0171,"y":7.782,"planeId":0},{"segmentId":"outerShell:3","pieceIndex":0,"ringKind":"outerShell","classification":"monoslope-rake-edge-profile","x":-221.6648,"z":67.0595,"y":9.746,"planeId":7},{"segmentId":"outerShell:3","pieceIndex":0,"ringKind":"outerShell","classification":"monoslope-rake-edge-profile","x":-222.4616,"z":68.8984,"y":10.9234,"planeId":7},{"segmentId":"outerShell:6","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-217.7758,"z":69.0937,"y":7.9221,"planeId":3},{"segmentId":"outerShell:6","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-212.7201,"z":71.2479,"y":10.647,"planeId":3},{"segmentId":"outerShell:6","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-212.2605,"z":71.4437,"y":10.2214,"planeId":4},{"segmentId":"outerShell:6","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-207.6645,"z":73.402,"y":7.6991,"planeId":4},{"segmentId":"outerShell:7","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-207.4341,"z":74.8616,"y":7.3022,"planeId":4},{"segmentId":"outerShell:7","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-208.9333,"z":78.5792,"y":7.2595,"planeId":4},{"segmentId":"outerShell:7","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-209.1207,"z":79.0439,"y":7.9468,"planeId":27},{"segmentId":"outerShell:7","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-210.8072,"z":83.2262,"y":10.2103,"planeId":27},{"segmentId":"outerShell:7","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-210.9946,"z":83.6909,"y":10.6923,"planeId":24},{"segmentId":"outerShell:7","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-213.056,"z":88.8026,"y":7.9271,"planeId":24},{"segmentId":"outerShell:7","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-213.2434,"z":89.2673,"y":7.1367,"planeId":4},{"segmentId":"outerShell:7","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-215.4922,"z":94.8437,"y":7.0726,"planeId":4},{"segmentId":"outerShell:7","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-215.6796,"z":95.3084,"y":7.2271,"planeId":2},{"segmentId":"outerShell:7","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-216.0544,"z":96.2379,"y":7.7258,"planeId":2},{"segmentId":"outerShell:7","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-216.2418,"z":96.7026,"y":7.0513,"planeId":4},{"segmentId":"outerShell:7","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-219.6149,"z":105.0672,"y":6.9552,"planeId":4},{"segmentId":"outerShell:7","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-219.8023,"z":105.5319,"y":7.8128,"planeId":17},{"segmentId":"outerShell:7","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-221.8637,"z":110.6436,"y":10.5599,"planeId":13},{"segmentId":"outerShell:7","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-223.7377,"z":115.2906,"y":8.048,"planeId":13},{"segmentId":"outerShell:9","pieceIndex":0,"ringKind":"outerShell","classification":"horizontal-eave","x":-225.463,"z":116.6603,"y":7.3664,"planeId":4},{"segmentId":"outerShell:9","pieceIndex":0,"ringKind":"outerShell","classification":"horizontal-eave","x":-226.4498,"z":118.963,"y":7.367,"planeId":4}] as const);

export const MONROE_INTERNAL_WALL_SEGMENTS: readonly MonroeInternalWallSegment[] = Object.freeze([{"highPlaneId":1,"lowPlaneId":0,"x1z1Local":[-262.3956,85.3228],"x2z2Local":[-271.4444,89.1783],"topZ1":186.7143,"topZ2":190.2766,"bottomZ1":181.9514,"bottomZ2":185.3657,"normalLocalXZ":[0.389208,0.92115],"lengthM":9.8441,"verticalSeparationM":4.8369},{"highPlaneId":1,"lowPlaneId":0,"x1z1Local":[-271.4444,89.1783],"x2z2Local":[-271.0274,89.3682],"topZ1":190.2766,"topZ2":190.2815,"bottomZ1":185.3657,"bottomZ2":185.1358,"normalLocalXZ":[0.411546,-0.911389],"lengthM":0.4585,"verticalSeparationM":5.0283},{"highPlaneId":5,"lowPlaneId":0,"x1z1Local":[-268.1472,97.5625],"x2z2Local":[-267.3775,99.4865],"topZ1":187.1856,"topZ2":186.4585,"bottomZ1":182.1886,"bottomZ2":181.4535,"normalLocalXZ":[0.927375,-0.374134],"lengthM":2.0678,"verticalSeparationM":5.0011},{"highPlaneId":0,"lowPlaneId":8,"x1z1Local":[-254.2291,65.8049],"x2z2Local":[-254.9563,65.5749],"topZ1":182.037,"topZ2":182.418,"bottomZ1":179.3243,"bottomZ2":179.3258,"normalLocalXZ":[-0.299273,0.954168],"lengthM":0.7636,"verticalSeparationM":2.9025},{"highPlaneId":0,"lowPlaneId":8,"x1z1Local":[-254.9563,65.5749],"x2z2Local":[-256.6142,71.5487],"topZ1":182.418,"topZ2":182.0035,"bottomZ1":179.3258,"bottomZ2":179.3244,"normalLocalXZ":[0.962996,0.269515],"lengthM":6.1847,"verticalSeparationM":2.8857},{"highPlaneId":0,"lowPlaneId":8,"x1z1Local":[-256.6142,71.5487],"x2z2Local":[-253.6599,73.1329],"topZ1":182.0035,"topZ2":180.3273,"bottomZ1":179.3244,"bottomZ2":179.318,"normalLocalXZ":[0.469513,-0.882926],"lengthM":3.3541,"verticalSeparationM":1.8442},{"highPlaneId":0,"lowPlaneId":8,"x1z1Local":[-253.6599,73.1329],"x2z2Local":[-257.6392,72.5241],"topZ1":180.3273,"topZ2":182.2838,"bottomZ1":179.318,"bottomZ2":179.3255,"normalLocalXZ":[-0.149992,0.988687],"lengthM":4.0311,"verticalSeparationM":1.9838},{"highPlaneId":0,"lowPlaneId":8,"x1z1Local":[-257.6392,72.5241],"x2z2Local":[-262.9649,84.9191],"topZ1":182.2838,"topZ2":182.2938,"bottomZ1":179.3255,"bottomZ2":179.326,"normalLocalXZ":[0.917576,0.397561],"lengthM":13.4629,"verticalSeparationM":2.963},{"highPlaneId":0,"lowPlaneId":8,"x1z1Local":[-262.9649,84.9191],"x2z2Local":[-262.3956,85.3228],"topZ1":182.2938,"topZ2":181.9514,"bottomZ1":179.326,"bottomZ2":179.3247,"normalLocalXZ":[0.575208,-0.818007],"lengthM":0.6979,"verticalSeparationM":2.7972},{"highPlaneId":0,"lowPlaneId":8,"x1z1Local":[-253.6599,73.1329],"x2z2Local":[-252.5948,70.6539],"topZ1":180.3273,"topZ2":180.3253,"bottomZ1":179.318,"bottomZ2":179.3179,"normalLocalXZ":[-0.917576,-0.397561],"lengthM":2.6926,"verticalSeparationM":1.0084},{"highPlaneId":0,"lowPlaneId":8,"x1z1Local":[-252.5948,70.6539],"x2z2Local":[-251.3093,71.9567],"topZ1":180.3253,"topZ2":179.4749,"bottomZ1":179.3179,"bottomZ2":179.3147,"normalLocalXZ":[0.708873,-0.705336],"lengthM":1.829,"verticalSeparationM":0.5838},{"highPlaneId":0,"lowPlaneId":8,"x1z1Local":[-257.4387,83.2108],"x2z2Local":[-253.6599,73.1329],"topZ1":180.081,"topZ2":180.3273,"bottomZ1":179.3174,"bottomZ2":179.318,"normalLocalXZ":[-0.93537,-0.353669],"lengthM":10.7394,"verticalSeparationM":0.8865},{"highPlaneId":10,"lowPlaneId":0,"x1z1Local":[-256.399,61.2329],"x2z2Local":[-254.2291,65.8049],"topZ1":187.9418,"topZ2":185.9669,"bottomZ1":183.9412,"bottomZ2":182.037,"normalLocalXZ":[0.902013,-0.431708],"lengthM":5.051,"verticalSeparationM":3.9653},{"highPlaneId":1,"lowPlaneId":3,"x1z1Local":[-231.7515,99.1097],"x2z2Local":[-228.6724,107.1289],"topZ1":186.9966,"topZ2":190.0762,"bottomZ1":182.1804,"bottomZ2":185.1378,"normalLocalXZ":[0.93254,-0.361068],"lengthM":8.5714,"verticalSeparationM":4.8773},{"highPlaneId":1,"lowPlaneId":8,"x1z1Local":[-260.0239,87.0045],"x2z2Local":[-259.4579,84.5121],"topZ1":187.0189,"topZ2":185.7606,"bottomZ1":179.3193,"bottomZ2":179.3201,"normalLocalXZ":[-0.974765,-0.223234],"lengthM":2.5495,"verticalSeparationM":7.07},{"highPlaneId":1,"lowPlaneId":8,"x1z1Local":[-259.4579,84.5121],"x2z2Local":[-257.5696,83.5599],"topZ1":185.7606,"topZ2":184.9493,"bottomZ1":179.3201,"bottomZ2":179.3174,"normalLocalXZ":[-0.447254,-0.894407],"lengthM":2.1161,"verticalSeparationM":6.0362},{"highPlaneId":1,"lowPlaneId":9,"x1z1Local":[-233.7019,94.0298],"x2z2Local":[-233.5619,94.3946],"topZ1":185.0459,"topZ2":185.1859,"bottomZ1":179.3325,"bottomZ2":179.3329,"normalLocalXZ":[0.93254,-0.361068],"lengthM":0.3899,"verticalSeparationM":5.7832},{"highPlaneId":1,"lowPlaneId":9,"x1z1Local":[-233.5619,94.3946],"x2z2Local":[-234.8384,97.714],"topZ1":185.1859,"topZ2":186.965,"bottomZ1":179.3329,"bottomZ2":179.3351,"normalLocalXZ":[0.93235,0.361558],"lengthM":3.5487,"verticalSeparationM":6.7415},{"highPlaneId":1,"lowPlaneId":9,"x1z1Local":[-234.8384,97.714],"x2z2Local":[-234.346,97.978],"topZ1":186.965,"topZ2":186.9891,"bottomZ1":179.3351,"bottomZ2":179.3355,"normalLocalXZ":[0.469514,-0.882925],"lengthM":0.559,"verticalSeparationM":7.6418},{"highPlaneId":1,"lowPlaneId":11,"x1z1Local":[-228.6724,107.1289],"x2z2Local":[-229.2841,106.8728],"topZ1":190.0762,"topZ2":190.0793,"bottomZ1":185.5674,"bottomZ2":185.5646,"normalLocalXZ":[-0.383485,0.923547],"lengthM":0.6637,"verticalSeparationM":4.5118},{"highPlaneId":1,"lowPlaneId":12,"x1z1Local":[-268.513,90.1993],"x2z2Local":[-271.0274,89.3682],"topZ1":190.1667,"topZ2":190.2815,"bottomZ1":185.4775,"bottomZ2":185.3503,"normalLocalXZ":[-0.311498,0.950247],"lengthM":2.6511,"verticalSeparationM":4.8102},{"highPlaneId":1,"lowPlaneId":15,"x1z1Local":[-229.2841,106.8728],"x2z2Local":[-231.8841,99.2982],"topZ1":190.0793,"topZ2":187.1096,"bottomZ1":185.1283,"bottomZ2":182.1728,"normalLocalXZ":[-0.94499,0.3271],"lengthM":7.9902,"verticalSeparationM":4.9439},{"highPlaneId":1,"lowPlaneId":15,"x1z1Local":[-234.346,97.978],"x2z2Local":[-235.3375,97.7005],"topZ1":186.9891,"topZ2":187.0575,"bottomZ1":182.0522,"bottomZ2":182.1199,"normalLocalXZ":[-0.267433,0.963577],"lengthM":1.0308,"verticalSeparationM":4.9373},{"highPlaneId":1,"lowPlaneId":15,"x1z1Local":[-235.3375,97.7005],"x2z2Local":[-237.4946,103.6609],"topZ1":187.0575,"topZ2":190.2254,"bottomZ1":182.1199,"bottomZ2":185.271,"normalLocalXZ":[0.939398,0.342828],"lengthM":6.3246,"verticalSeparationM":4.946},{"highPlaneId":1,"lowPlaneId":15,"x1z1Local":[-237.4946,103.6609],"x2z2Local":[-235.9316,104.357],"topZ1":190.2254,"topZ2":190.2365,"bottomZ1":185.271,"bottomZ2":185.2826,"normalLocalXZ":[0.404001,-0.914758],"lengthM":1.7123,"verticalSeparationM":4.9541},{"highPlaneId":1,"lowPlaneId":16,"x1z1Local":[-262.6801,92.9514],"x2z2Local":[-260.523,86.9911],"topZ1":190.2792,"topZ2":187.1114,"bottomZ1":185.3264,"bottomZ2":182.1432,"normalLocalXZ":[-0.939399,-0.342825],"lengthM":6.3246,"verticalSeparationM":4.9605},{"highPlaneId":1,"lowPlaneId":16,"x1z1Local":[-260.523,86.9911],"x2z2Local":[-262.9917,85.9215],"topZ1":187.1114,"topZ2":187.1075,"bottomZ1":182.1432,"bottomZ2":182.1439,"normalLocalXZ":[-0.394766,0.918782],"lengthM":2.6926,"verticalSeparationM":4.9659},{"highPlaneId":1,"lowPlaneId":16,"x1z1Local":[-262.9917,85.9215],"x2z2Local":[-270.5717,89.228],"topZ1":187.1075,"topZ2":190.1269,"bottomZ1":182.1439,"bottomZ2":185.1882,"normalLocalXZ":[0.397026,0.917807],"lengthM":8.2765,"verticalSeparationM":4.9511},{"highPlaneId":1,"lowPlaneId":16,"x1z1Local":[-270.5717,89.228],"x2z2Local":[-268.513,90.1993],"topZ1":190.1269,"topZ2":190.1667,"bottomZ1":185.1882,"bottomZ2":185.2243,"normalLocalXZ":[0.423792,-0.90576],"lengthM":2.2779,"verticalSeparationM":4.9405},{"highPlaneId":2,"lowPlaneId":3,"x1z1Local":[-224.7246,98.9896],"x2z2Local":[-225.3826,98.9719],"topZ1":185.5233,"topZ2":185.6449,"bottomZ1":185.3653,"bottomZ2":185.0615,"normalLocalXZ":[-0.026716,0.999643],"lengthM":0.6592,"verticalSeparationM":0.3707},{"highPlaneId":5,"lowPlaneId":3,"x1z1Local":[-238.7242,111.996],"x2z2Local":[-233.3518,109.7926],"topZ1":186.4107,"topZ2":188.481,"bottomZ1":181.4904,"bottomZ2":183.5168,"normalLocalXZ":[-0.376748,-0.926316],"lengthM":5.8117,"verticalSeparationM":4.9422},{"highPlaneId":3,"lowPlaneId":9,"x1z1Local":[-227.9316,90.3097],"x2z2Local":[-225.819,84.8641],"topZ1":182.2217,"topZ2":182.1325,"bottomZ1":179.3318,"bottomZ2":179.3281,"normalLocalXZ":[-0.931276,-0.364313],"lengthM":5.8283,"verticalSeparationM":2.8472},{"highPlaneId":3,"lowPlaneId":9,"x1z1Local":[-231.7515,99.1097],"x2z2Local":[-230.8457,97.8216],"topZ1":182.1804,"topZ2":182.3447,"bottomZ1":179.3375,"bottomZ2":179.3368,"normalLocalXZ":[-0.81573,-0.578433],"lengthM":1.5726,"verticalSeparationM":2.9255},{"highPlaneId":3,"lowPlaneId":9,"x1z1Local":[-230.8457,97.8216],"x2z2Local":[-227.9717,90.4131],"topZ1":182.3447,"topZ2":182.2234,"bottomZ1":179.3368,"bottomZ2":179.3318,"normalLocalXZ":[-0.931276,-0.364313],"lengthM":7.9292,"verticalSeparationM":2.9498},{"highPlaneId":3,"lowPlaneId":9,"x1z1Local":[-230.3521,86.2995],"x2z2Local":[-229.5622,86.4032],"topZ1":180.3407,"topZ2":180.7214,"bottomZ1":179.3275,"bottomZ2":179.3279,"normalLocalXZ":[0.129063,-0.991636],"lengthM":0.7978,"verticalSeparationM":1.2033},{"highPlaneId":3,"lowPlaneId":9,"x1z1Local":[-229.5622,86.4032],"x2z2Local":[-230.0922,88.3127],"topZ1":180.7214,"topZ2":180.8489,"bottomZ1":179.3279,"bottomZ2":179.3293,"normalLocalXZ":[0.962995,0.269519],"lengthM":1.9769,"verticalSeparationM":1.4566},{"highPlaneId":3,"lowPlaneId":9,"x1z1Local":[-230.0922,88.3127],"x2z2Local":[-231.2114,88.2825],"topZ1":180.8489,"topZ2":180.3321,"bottomZ1":179.3293,"bottomZ2":179.3288,"normalLocalXZ":[-0.026715,0.999643],"lengthM":1.1213,"verticalSeparationM":1.2615},{"highPlaneId":10,"lowPlaneId":3,"x1z1Local":[-217.1852,81.2886],"x2z2Local":[-218.6588,77.5342],"topZ1":186.2256,"topZ2":187.9195,"bottomZ1":185.3824,"bottomZ2":183.9833,"normalLocalXZ":[-0.929821,0.368012],"lengthM":4.0246,"verticalSeparationM":2.3897},{"highPlaneId":5,"lowPlaneId":11,"x1z1Local":[-235.7894,104.6566],"x2z2Local":[-233.3518,109.7926],"topZ1":190.3462,"topZ2":188.481,"bottomZ1":185.3131,"bottomZ2":183.5212,"normalLocalXZ":[0.902014,-0.431708],"lengthM":5.6741,"verticalSeparationM":4.9964},{"highPlaneId":5,"lowPlaneId":12,"x1z1Local":[-264.8371,98.9118],"x2z2Local":[-262.8461,92.9845],"topZ1":187.2239,"topZ2":190.3272,"bottomZ1":182.3755,"bottomZ2":185.3643,"normalLocalXZ":[-0.94714,-0.320819],"lengthM":6.2385,"verticalSeparationM":4.9057},{"highPlaneId":5,"lowPlaneId":12,"x1z1Local":[-268.1472,97.5625],"x2z2Local":[-264.8371,98.9118],"topZ1":187.1856,"topZ2":187.2239,"bottomZ1":182.3199,"bottomZ2":182.3755,"normalLocalXZ":[0.374762,-0.927121],"lengthM":3.5777,"verticalSeparationM":4.8571},{"highPlaneId":7,"lowPlaneId":19,"x1z1Local":[-219.5374,75.2957],"x2z2Local":[-224.7062,73.4414],"topZ1":188.5302,"topZ2":188.727,"bottomZ1":184.9161,"bottomZ2":184.7168,"normalLocalXZ":[-0.335172,0.942157],"lengthM":5.4968,"verticalSeparationM":3.8122},{"highPlaneId":7,"lowPlaneId":22,"x1z1Local":[-254.6063,60.483],"x2z2Local":[-249.2054,58.2239],"topZ1":188.6608,"topZ2":186.1897,"bottomZ1":184.7345,"bottomZ2":182.2693,"normalLocalXZ":[-0.383152,-0.923685],"lengthM":5.8593,"verticalSeparationM":3.9233},{"highPlaneId":10,"lowPlaneId":8,"x1z1Local":[-251.4895,66.6714],"x2z2Local":[-252.5278,68.148],"topZ1":186.1373,"topZ2":185.0926,"bottomZ1":179.3188,"bottomZ2":179.3196,"normalLocalXZ":[0.815732,0.57843],"lengthM":1.8028,"verticalSeparationM":6.2957},{"highPlaneId":10,"lowPlaneId":8,"x1z1Local":[-252.5278,68.148],"x2z2Local":[-252.0823,70.1662],"topZ1":185.0926,"topZ2":184.1009,"bottomZ1":179.3196,"bottomZ2":179.3174,"normalLocalXZ":[0.976107,-0.217289],"lengthM":2.0616,"verticalSeparationM":5.2783},{"highPlaneId":10,"lowPlaneId":8,"x1z1Local":[-252.0823,70.1662],"x2z2Local":[-244.1639,72.8873],"topZ1":184.1009,"topZ2":184.4759,"bottomZ1":179.3174,"bottomZ2":179.3014,"normalLocalXZ":[0.322561,-0.946549],"lengthM":8.3815,"verticalSeparationM":4.9791},{"highPlaneId":10,"lowPlaneId":8,"x1z1Local":[-244.1639,72.8873],"x2z2Local":[-245.2112,74.6985],"topZ1":184.4759,"topZ2":183.2474,"bottomZ1":179.3014,"bottomZ2":179.3019,"normalLocalXZ":[0.863878,0.503701],"lengthM":2.0888,"verticalSeparationM":4.56},{"highPlaneId":10,"lowPlaneId":8,"x1z1Local":[-245.2112,74.6985],"x2z2Local":[-246.1736,73.3346],"topZ1":183.2474,"topZ2":183.7628,"bottomZ1":179.3019,"bottomZ2":179.3046,"normalLocalXZ":[-0.814769,0.579786],"lengthM":1.6671,"verticalSeparationM":4.2018},{"highPlaneId":10,"lowPlaneId":8,"x1z1Local":[-246.1736,73.3346],"x2z2Local":[-248.5052,73.2718],"topZ1":183.7628,"topZ2":183.2515,"bottomZ1":179.3046,"bottomZ2":179.3088,"normalLocalXZ":[-0.026713,0.999643],"lengthM":2.3358,"verticalSeparationM":4.2004},{"highPlaneId":10,"lowPlaneId":9,"x1z1Local":[-227.8555,80.0164],"x2z2Local":[-226.803,77.3674],"topZ1":184.4201,"topZ2":186.1047,"bottomZ1":179.3234,"bottomZ2":179.3216,"normalLocalXZ":[-0.928256,-0.371941],"lengthM":2.8443,"verticalSeparationM":5.9399},{"highPlaneId":10,"lowPlaneId":9,"x1z1Local":[-226.803,77.3674],"x2z2Local":[-225.6786,77.723],"topZ1":186.1047,"topZ2":186.1746,"bottomZ1":179.3216,"bottomZ2":179.3224,"normalLocalXZ":[0.299276,-0.954167],"lengthM":1.1806,"verticalSeparationM":6.8177},{"highPlaneId":19,"lowPlaneId":9,"x1z1Local":[-223.3362,78.4639],"x2z2Local":[-223.5158,78.927],"topZ1":182.419,"topZ2":182.1384,"bottomZ1":179.3239,"bottomZ2":179.3242,"normalLocalXZ":[0.931276,0.364314],"lengthM":0.4957,"verticalSeparationM":2.9547},{"highPlaneId":10,"lowPlaneId":19,"x1z1Local":[-223.5158,78.927],"x2z2Local":[-218.6588,77.5342],"topZ1":186.0269,"topZ2":187.9195,"bottomZ1":182.1384,"bottomZ2":183.9522,"normalLocalXZ":[-0.273535,-0.961862],"lengthM":5.0586,"verticalSeparationM":3.9279},{"highPlaneId":10,"lowPlaneId":19,"x1z1Local":[-224.7062,73.4414],"x2z2Local":[-225.6786,77.723],"topZ1":188.727,"topZ2":186.1746,"bottomZ1":184.7168,"bottomZ2":182.2771,"normalLocalXZ":[0.974764,0.223238],"lengthM":4.3797,"verticalSeparationM":3.9539},{"highPlaneId":10,"lowPlaneId":20,"x1z1Local":[-256.399,61.2329],"x2z2Local":[-254.7234,60.532],"topZ1":187.9418,"topZ2":188.7144,"bottomZ1":183.9412,"bottomZ2":184.6826,"normalLocalXZ":[-0.383152,-0.923685],"lengthM":1.8178,"verticalSeparationM":4.0162},{"highPlaneId":23,"lowPlaneId":10,"x1z1Local":[-242.0241,70.688],"x2z2Local":[-243.0987,70.4083],"topZ1":187.6185,"topZ2":187.6583,"bottomZ1":186.1707,"bottomZ2":186.0712,"normalLocalXZ":[-0.249935,0.968263],"lengthM":1.1118,"verticalSeparationM":1.5175},{"highPlaneId":23,"lowPlaneId":10,"x1z1Local":[-243.0987,70.4083],"x2z2Local":[-234.7214,74.6463],"topZ1":187.6583,"topZ2":187.7635,"bottomZ1":186.0712,"bottomZ2":185.7298,"normalLocalXZ":[0.448417,-0.893825],"lengthM":9.3941,"verticalSeparationM":1.8104},{"highPlaneId":23,"lowPlaneId":10,"x1z1Local":[-234.7214,74.6463],"x2z2Local":[-235.5483,73.5493],"topZ1":187.7635,"topZ2":187.6162,"bottomZ1":185.7298,"bottomZ2":186.132,"normalLocalXZ":[-0.796129,0.605127],"lengthM":1.3721,"verticalSeparationM":1.759},{"highPlaneId":31,"lowPlaneId":10,"x1z1Local":[-242.047,68.4304],"x2z2Local":[-242.5996,70.4217],"topZ1":187.5529,"topZ2":187.508,"bottomZ1":187.3912,"bottomZ2":186.1806,"normalLocalXZ":[0.962996,0.269517],"lengthM":2.0616,"verticalSeparationM":0.7446},{"highPlaneId":31,"lowPlaneId":10,"x1z1Local":[-242.5996,70.4217],"x2z2Local":[-242.0241,70.688],"topZ1":187.508,"topZ2":187.5098,"bottomZ1":186.1806,"bottomZ2":186.1707,"normalLocalXZ":[0.416992,-0.90891],"lengthM":0.6346,"verticalSeparationM":1.3333},{"highPlaneId":31,"lowPlaneId":10,"x1z1Local":[-235.5483,73.5493],"x2z2Local":[-233.6696,72.6685],"topZ1":187.5321,"topZ2":187.5714,"bottomZ1":186.132,"bottomZ2":187.0498,"normalLocalXZ":[-0.421607,-0.906779],"lengthM":2.0763,"verticalSeparationM":0.9609},{"highPlaneId":13,"lowPlaneId":17,"x1z1Local":[-227.7743,107.505],"x2z2Local":[-221.6347,110.0758],"topZ1":185.5956,"topZ2":185.6979,"bottomZ1":185.0891,"bottomZ2":185.116,"normalLocalXZ":[0.383486,-0.923547],"lengthM":6.6617,"verticalSeparationM":0.5442}] as const);

export interface MonroeWallTopProfile {
  readonly ringKind: "outerShell" | "courtyardRing";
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

/** [D] Spatial sampler for measured Monroe termination polylines. Evidence XY is
 * world-local and is translated into the landmark frame at construction. Sparse raw-only
 * teeth inherit the nearest measured context instead of fabricated independent precision;
 * explicit unsupported piece gaps are never linearly bridged. */
export function createMonroeTerminationProfile(
  ring: readonly (readonly number[])[],
  ringKind: "outerShell" | "courtyardRing",
  originX: number,
  originZ: number,
  capY = Infinity,
  verticalOffsetMeters = 0,
): MonroeWallTopProfile {
  const layout = ringLayout(ring);
  const knots = MONROE_WALLTOP_TERMINATION_KNOTS
    .filter((knot) => knot.ringKind === ringKind)
    .map((knot) => ({ ...knot, x: knot.x - originX, z: knot.z - originZ }));
  if (knots.length < 2) throw new Error(`Monroe ${ringKind} termination evidence is incomplete`);
  const projections = knots.map((knot) => projectPointToRing(ring, [knot.x, knot.z]));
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
      const sameRun = (candidate: MonroeTerminationKnot | undefined) => candidate?.segmentId === a.segmentId && candidate.pieceIndex === a.pieceIndex;
      const hasRunSegment = sameRun(previous) || sameRun(next);
      if (!edgeDirection || !hasRunSegment) consider(a.y, Math.hypot(x - a.x, z - a.z));
      const b = knots[index + 1];
      if (!b || b.segmentId !== a.segmentId || b.pieceIndex !== a.pieceIndex) continue;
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
        distance += (1 - alignment) * 1.0;
      }
      consider(a.y + (b.y - a.y) * t, distance);
    }
    if (!Number.isFinite(bestDistance)) throw new Error(`Monroe ${ringKind} termination evidence is incomplete`);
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
  // Reduce only vertically redundant breakpoints. The full sampler remains measured;
  // emitted piecewise walls deviate by at most 0.35m, inside the contract's ±0.5m gate.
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
    ringKind,
    totalLengthMeters: layout.totalLength,
    measuredKnotCount: knots.length,
    maximumProjectionErrorMeters: Math.max(...projections.map((projection) => projection.lateralDistanceMeters)),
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

/** [M]/[D] Reads live terrain provenance. The fallback exists only for terrainless
 * structural probes; production terrain supplies the provenance datum. */
export function monroeOuterOriginElevationMeters(terrain?: TerrainSampler): number {
  const provenance = terrain?.terrain?.provenance?.verticalAlignment?.outerOriginElevationMeters;
  return Number.isFinite(provenance) ? provenance! : MONROE_PROVENANCE_FALLBACK_OUTER_ORIGIN_ELEVATION_METERS;
}

/** Emit measured roof planes once into the existing merged landmark solid sink. */
export function pushMonroeMeasuredRoofscape(
  sink: GeometrySink,
  originX: number,
  originZ: number,
  parentPadBaseY: number,
  outerOriginElevationMeters: number,
  hex: number,
): number {
  const [r, g, b] = colorRGB(hex);
  const startTriangles = sink.triangleCount;
  for (const face of MONROE_ROOF_FACES) {
    const plane = MONROE_ROOF_PLANES[face.planeId];
    if (!plane || plane.planeId !== face.planeId) throw new Error(`Monroe roof plane evidence order mismatch at ${face.planeId}`);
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
      pushTri(
        sink,
        wax - originX, yAt(wax, waz), waz - originZ,
        wcx - originX, yAt(wcx, wcz), wcz - originZ,
        wbx - originX, yAt(wbx, wbz), wbz - originZ,
        nx, ny, nz,
        r, g, b,
      );
    }
  }
  return sink.triangleCount - startTriangles;
}

/** Emit only evidence-backed wall-backed vertical roof transitions. */
export function pushMonroeInternalRoofWalls(
  sink: GeometrySink,
  originX: number,
  originZ: number,
  parentPadBaseY: number,
  outerOriginElevationMeters: number,
  hex: number,
): number {
  const startTriangles = sink.triangleCount;
  const y = (zAbs: number) => zAbs - outerOriginElevationMeters - parentPadBaseY;
  for (const wall of MONROE_INTERNAL_WALL_SEGMENTS) {
    // Keep the substantial measured closure runs and omit only short residual teeth.
    // At the production simplification tolerance this deterministic length cutoff
    // retains 35 segments / about 198m (85% of extracted closure length) and keeps
    // the lane inside its strict triangle ceiling without facade clipping.
    if (wall.lengthM < 2.1) continue;
    const x1 = wall.x1z1Local[0] - originX;
    const z1 = wall.x1z1Local[1] - originZ;
    const x2 = wall.x2z2Local[0] - originX;
    const z2 = wall.x2z2Local[1] - originZ;
    pushQuadHex(
      sink,
      [x1, y(wall.bottomZ1), z1],
      [x1, y(wall.topZ1), z1],
      [x2, y(wall.topZ2), z2],
      [x2, y(wall.bottomZ2), z2],
      [wall.normalLocalXZ[0], 0, wall.normalLocalXZ[1]],
      hex,
    );
  }
  return sink.triangleCount - startTriangles;
}
