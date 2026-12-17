/**
 * [M] R5WALLTOP0 measured Thornton roof-surface termination knots at unchanged
 * parent shell/courtyard XY ownership. Heights are pre-pad parent-massing local
 * Y (`zNavd88 - outerOriginElevation - parentPadBase`) copied from the dense LAZ
 * termination contract. They are not wallplate redrawing or invented vertical
 * shifts. The sampler follows the measured piecewise polylines spatially;
 * unsupported outerShell:14 is not fabricated as an independent profile.
 */
export const THORNTON_WALLTOP_CONTRACT_NAVD88_TO_PRE_PAD_LOCAL_Y = 167.2746159667969;

export interface ThorntonTerminationKnot {
  readonly segmentId: string;
  readonly pieceIndex: number;
  readonly ringKind: "outerShell" | "courtyardRing";
  readonly classification: string;
  readonly x: number;
  readonly z: number;
  readonly y: number;
  readonly planeId: number;
}

export const THORNTON_WALLTOP_TERMINATION_KNOTS: readonly ThorntonTerminationKnot[] = Object.freeze([{"segmentId":"outerShell:0","pieceIndex":0,"ringKind":"outerShell","classification":"sloped-or-irregular-profile","x":-537.1595,"z":260.0771,"y":12.2036,"planeId":41},{"segmentId":"outerShell:0","pieceIndex":0,"ringKind":"outerShell","classification":"sloped-or-irregular-profile","x":-532.8673,"z":249.9242,"y":12.2199,"planeId":41},{"segmentId":"outerShell:0","pieceIndex":0,"ringKind":"outerShell","classification":"sloped-or-irregular-profile","x":-532.6722,"z":249.4627,"y":12.7622,"planeId":39},{"segmentId":"outerShell:1","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-531.5875,"z":248.7902,"y":12.1668,"planeId":39},{"segmentId":"outerShell:1","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-523.7814,"z":252.1357,"y":12.2297,"planeId":39},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-521.748,"z":254.9151,"y":12.5176,"planeId":23},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-532.2824,"z":279.8361,"y":12.5195,"planeId":23},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-532.4775,"z":280.2977,"y":13.1735,"planeId":1},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-533.0627,"z":281.6822,"y":12.4202,"planeId":1},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-533.4529,"z":282.6052,"y":6.3727,"planeId":32},{"segmentId":"outerShell:2","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-533.843,"z":283.5282,"y":6.3724,"planeId":32},{"segmentId":"outerShell:3","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-533.6148,"z":285.3564,"y":6.8984,"planeId":21},{"segmentId":"outerShell:3","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-520.2546,"z":290.9591,"y":6.8691,"planeId":21},{"segmentId":"outerShell:4","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-519.2792,"z":292.2383,"y":7.2217,"planeId":21},{"segmentId":"outerShell:4","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-521.6318,"z":297.7714,"y":9.8841,"planeId":21},{"segmentId":"outerShell:4","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-523.9844,"z":303.3044,"y":7.2453,"planeId":27},{"segmentId":"outerShell:5","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-524.8435,"z":303.9992,"y":6.8129,"planeId":27},{"segmentId":"outerShell:5","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-529.9111,"z":301.874,"y":6.798,"planeId":27},{"segmentId":"outerShell:6","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-531.0552,"z":302.7525,"y":6.7332,"planeId":22},{"segmentId":"outerShell:6","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-542.0331,"z":328.5738,"y":6.7041,"planeId":22},{"segmentId":"outerShell:6","pieceIndex":1,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-542.8172,"z":330.4182,"y":6.702,"planeId":22},{"segmentId":"outerShell:6","pieceIndex":1,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-543.0133,"z":330.8793,"y":6.7015,"planeId":22},{"segmentId":"outerShell:7","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-544.2711,"z":335.2094,"y":7.0438,"planeId":3},{"segmentId":"outerShell:7","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-539.2123,"z":337.3555,"y":7.039,"planeId":3},{"segmentId":"outerShell:8","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-538.4756,"z":338.5262,"y":7.3838,"planeId":3},{"segmentId":"outerShell:8","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-540.6417,"z":343.594,"y":9.7968,"planeId":3},{"segmentId":"outerShell:8","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-540.8386,"z":344.0547,"y":9.8062,"planeId":13},{"segmentId":"outerShell:8","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-543.0047,"z":349.1226,"y":7.37,"planeId":13},{"segmentId":"outerShell:9","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-544.0709,"z":349.942,"y":6.8524,"planeId":13},{"segmentId":"outerShell:9","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-551.8856,"z":346.6166,"y":6.8557,"planeId":13},{"segmentId":"outerShell:10","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-557.4343,"z":357.0516,"y":5.982,"planeId":24},{"segmentId":"outerShell:10","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-564.6283,"z":374.1373,"y":5.9838,"planeId":24},{"segmentId":"outerShell:10","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-565.0171,"z":375.0609,"y":6.4962,"planeId":11},{"segmentId":"outerShell:10","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-565.2116,"z":375.5226,"y":5.9839,"planeId":24},{"segmentId":"outerShell:10","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-565.6004,"z":376.4462,"y":5.984,"planeId":24},{"segmentId":"outerShell:10","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-565.9893,"z":377.3698,"y":7.6447,"planeId":11},{"segmentId":"outerShell:10","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-568.3225,"z":382.9111,"y":10.4013,"planeId":11},{"segmentId":"outerShell:10","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-568.5169,"z":383.3729,"y":10.7282,"planeId":9},{"segmentId":"outerShell:10","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-570.6557,"z":388.4524,"y":8.2223,"planeId":9},{"segmentId":"outerShell:11","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-572.4156,"z":389.4138,"y":7.5065,"planeId":9},{"segmentId":"outerShell:11","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-597.7265,"z":378.7229,"y":7.467,"planeId":9},{"segmentId":"outerShell:17","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-592.8192,"z":365.6178,"y":7.5391,"planeId":11},{"segmentId":"outerShell:17","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-581.7901,"z":370.3201,"y":7.5283,"planeId":11},{"segmentId":"outerShell:18","pieceIndex":0,"ringKind":"outerShell","classification":"sloped-or-irregular-profile","x":-580.178,"z":369.6458,"y":6.2226,"planeId":30},{"segmentId":"outerShell:18","pieceIndex":0,"ringKind":"outerShell","classification":"sloped-or-irregular-profile","x":-579.9832,"z":369.1842,"y":6.7232,"planeId":11},{"segmentId":"outerShell:18","pieceIndex":0,"ringKind":"outerShell","classification":"sloped-or-irregular-profile","x":-579.7883,"z":368.7226,"y":6.2227,"planeId":30},{"segmentId":"outerShell:18","pieceIndex":0,"ringKind":"outerShell","classification":"sloped-or-irregular-profile","x":-579.5935,"z":368.261,"y":6.2227,"planeId":30},{"segmentId":"outerShell:18","pieceIndex":0,"ringKind":"outerShell","classification":"sloped-or-irregular-profile","x":-579.3987,"z":367.7994,"y":6.0341,"planeId":11},{"segmentId":"outerShell:18","pieceIndex":0,"ringKind":"outerShell","classification":"sloped-or-irregular-profile","x":-579.2038,"z":367.3378,"y":6.2228,"planeId":30},{"segmentId":"outerShell:18","pieceIndex":0,"ringKind":"outerShell","classification":"sloped-or-irregular-profile","x":-572.1898,"z":350.7199,"y":6.2249,"planeId":30},{"segmentId":"outerShell:18","pieceIndex":0,"ringKind":"outerShell","classification":"sloped-or-irregular-profile","x":-571.8002,"z":349.7967,"y":6.0021,"planeId":34},{"segmentId":"outerShell:18","pieceIndex":0,"ringKind":"outerShell","classification":"sloped-or-irregular-profile","x":-568.6828,"z":342.411,"y":6.0183,"planeId":34},{"segmentId":"outerShell:18","pieceIndex":0,"ringKind":"outerShell","classification":"sloped-or-irregular-profile","x":-568.2932,"z":341.4878,"y":6.0979,"planeId":16},{"segmentId":"outerShell:21","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-571.2595,"z":337.5771,"y":7.1876,"planeId":13},{"segmentId":"outerShell:21","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-569.1134,"z":332.5006,"y":9.6238,"planeId":13},{"segmentId":"outerShell:21","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-568.9183,"z":332.0391,"y":10.0016,"planeId":3},{"segmentId":"outerShell:21","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-566.7722,"z":326.9627,"y":7.5886,"planeId":3},{"segmentId":"outerShell:22","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-567.5156,"z":325.5138,"y":5.1854,"planeId":38},{"segmentId":"outerShell:22","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-595.127,"z":313.8495,"y":5.1149,"planeId":38},{"segmentId":"outerShell:23","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-596.967,"z":313.9104,"y":7.4856,"planeId":4},{"segmentId":"outerShell:23","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-599.1227,"z":318.9827,"y":9.8996,"planeId":4},{"segmentId":"outerShell:23","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-599.3187,"z":319.4438,"y":9.6824,"planeId":14},{"segmentId":"outerShell:23","pieceIndex":1,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-600.2986,"z":321.7494,"y":8.5806,"planeId":14},{"segmentId":"outerShell:23","pieceIndex":1,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-601.0825,"z":323.5939,"y":7.6992,"planeId":14},{"segmentId":"outerShell:24","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-603.1717,"z":324.6063,"y":6.9283,"planeId":14},{"segmentId":"outerShell:24","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-607.3143,"z":322.8587,"y":6.9182,"planeId":14},{"segmentId":"outerShell:25","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-608.6526,"z":323.6536,"y":6.9286,"planeId":0},{"segmentId":"outerShell:25","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-615.4786,"z":339.8069,"y":6.8727,"planeId":0},{"segmentId":"outerShell:25","pieceIndex":1,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-616.2588,"z":341.653,"y":6.8663,"planeId":0},{"segmentId":"outerShell:25","pieceIndex":1,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-616.4538,"z":342.1145,"y":6.8647,"planeId":0},{"segmentId":"outerShell:25","pieceIndex":2,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-619.5743,"z":349.4989,"y":6.8391,"planeId":0},{"segmentId":"outerShell:25","pieceIndex":2,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-620.7445,"z":352.268,"y":6.8295,"planeId":0},{"segmentId":"outerShell:29","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-612.6784,"z":357.9426,"y":7.9292,"planeId":12},{"segmentId":"outerShell:29","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-615.0154,"z":363.4823,"y":10.7596,"planeId":10},{"segmentId":"outerShell:29","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-617.3525,"z":369.022,"y":8.0248,"planeId":10},{"segmentId":"outerShell:30","pieceIndex":0,"ringKind":"outerShell","classification":"sloped-or-irregular-profile","x":-618.9151,"z":369.5129,"y":7.5407,"planeId":10},{"segmentId":"outerShell:30","pieceIndex":0,"ringKind":"outerShell","classification":"sloped-or-irregular-profile","x":-629.0359,"z":365.2279,"y":7.5283,"planeId":10},{"segmentId":"outerShell:30","pieceIndex":0,"ringKind":"outerShell","classification":"sloped-or-irregular-profile","x":-629.4959,"z":365.0331,"y":8.0854,"planeId":0},{"segmentId":"outerShell:30","pieceIndex":0,"ringKind":"outerShell","classification":"sloped-or-irregular-profile","x":-629.956,"z":364.8383,"y":7.5272,"planeId":10},{"segmentId":"outerShell:30","pieceIndex":0,"ringKind":"outerShell","classification":"sloped-or-irregular-profile","x":-635.9364,"z":362.3063,"y":7.5199,"planeId":10},{"segmentId":"outerShell:30","pieceIndex":0,"ringKind":"outerShell","classification":"sloped-or-irregular-profile","x":-636.3965,"z":362.1115,"y":8.0371,"planeId":8},{"segmentId":"outerShell:30","pieceIndex":0,"ringKind":"outerShell","classification":"sloped-or-irregular-profile","x":-636.8565,"z":361.9167,"y":7.5188,"planeId":10},{"segmentId":"outerShell:30","pieceIndex":0,"ringKind":"outerShell","classification":"sloped-or-irregular-profile","x":-640.9968,"z":360.1637,"y":7.5137,"planeId":10},{"segmentId":"outerShell:31","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-642.2516,"z":358.757,"y":7.8785,"planeId":10},{"segmentId":"outerShell:31","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-639.9146,"z":353.2173,"y":10.6132,"planeId":10},{"segmentId":"outerShell:31","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-639.7198,"z":352.7557,"y":10.6073,"planeId":12},{"segmentId":"outerShell:31","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-637.5775,"z":347.6776,"y":8.0736,"planeId":12},{"segmentId":"outerShell:33","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-633.0761,"z":347.0466,"y":6.9235,"planeId":25},{"segmentId":"outerShell:33","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-621.1466,"z":318.9076,"y":6.9303,"planeId":25},{"segmentId":"outerShell:35","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-623.863,"z":314.9892,"y":7.2703,"planeId":15},{"segmentId":"outerShell:35","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-621.5113,"z":309.4558,"y":9.9222,"planeId":4},{"segmentId":"outerShell:35","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-619.5515,"z":304.8446,"y":7.7276,"planeId":4},{"segmentId":"outerShell:36","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-618.1466,"z":304.0934,"y":7.183,"planeId":4},{"segmentId":"outerShell:36","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-614.9323,"z":305.471,"y":7.1837,"planeId":4},{"segmentId":"outerShell:37","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-613.6769,"z":304.6462,"y":6.9365,"planeId":6},{"segmentId":"outerShell:37","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-600.4016,"z":273.2682,"y":6.9148,"planeId":6},{"segmentId":"outerShell:39","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-604.0461,"z":269.3576,"y":7.2023,"planeId":28},{"segmentId":"outerShell:39","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-601.8703,"z":264.294,"y":9.6563,"planeId":28},{"segmentId":"outerShell:39","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-601.6725,"z":263.8336,"y":9.9661,"planeId":20},{"segmentId":"outerShell:39","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-599.2989,"z":258.3097,"y":7.3144,"planeId":20},{"segmentId":"outerShell:40","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-598.0992,"z":257.6256,"y":6.8281,"planeId":20},{"segmentId":"outerShell:40","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-593.9618,"z":259.3855,"y":6.8194,"planeId":20},{"segmentId":"outerShell:40","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-593.5021,"z":259.5811,"y":7.3683,"planeId":6},{"segmentId":"outerShell:40","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-593.0423,"z":259.7766,"y":7.5949,"planeId":6},{"segmentId":"outerShell:40","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-592.5826,"z":259.9722,"y":6.8165,"planeId":20},{"segmentId":"outerShell:40","pieceIndex":0,"ringKind":"outerShell","classification":"symmetric-gable-rake-profile","x":-586.6064,"z":262.5143,"y":6.8039,"planeId":20},{"segmentId":"outerShell:49","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-578.9711,"z":250.7733,"y":12.2611,"planeId":7},{"segmentId":"outerShell:49","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-576.8141,"z":245.7015,"y":12.2618,"planeId":7},{"segmentId":"outerShell:49","pieceIndex":1,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-576.2258,"z":244.3183,"y":12.262,"planeId":7},{"segmentId":"outerShell:49","pieceIndex":1,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-572.5002,"z":235.5579,"y":12.2633,"planeId":7},{"segmentId":"outerShell:51","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-570.008,"z":232.6943,"y":12.92,"planeId":7},{"segmentId":"outerShell:51","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-569.5486,"z":232.8906,"y":13.1996,"planeId":7},{"segmentId":"outerShell:51","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-569.0892,"z":233.0869,"y":12.3252,"planeId":40},{"segmentId":"outerShell:51","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-560.8202,"z":236.6207,"y":12.345,"planeId":40},{"segmentId":"outerShell:51","pieceIndex":0,"ringKind":"outerShell","classification":"piecewise-stepped-or-mixed-profile","x":-560.3608,"z":236.817,"y":12.8421,"planeId":37},{"segmentId":"outerShell:52","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-559.7664,"z":237.9147,"y":12.2869,"planeId":37},{"segmentId":"outerShell:52","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-564.2423,"z":248.5339,"y":12.2994,"planeId":37},{"segmentId":"outerShell:53","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-563.4154,"z":249.7877,"y":12.222,"planeId":17},{"segmentId":"outerShell:53","pieceIndex":0,"ringKind":"outerShell","classification":"flat-or-horizontal-eave","x":-539.0417,"z":260.1308,"y":12.2165,"planeId":17},{"segmentId":"courtyardRing:0","pieceIndex":0,"ringKind":"courtyardRing","classification":"flat-or-horizontal-eave","x":-555.5763,"z":324.1465,"y":4.827,"planeId":32},{"segmentId":"courtyardRing:0","pieceIndex":0,"ringKind":"courtyardRing","classification":"flat-or-horizontal-eave","x":-537.3926,"z":281.2444,"y":4.8569,"planeId":32},{"segmentId":"courtyardRing:1","pieceIndex":0,"ringKind":"courtyardRing","classification":"flat-or-horizontal-eave","x":-538.0142,"z":279.5105,"y":12.4509,"planeId":1},{"segmentId":"courtyardRing:1","pieceIndex":0,"ringKind":"courtyardRing","classification":"flat-or-horizontal-eave","x":-577.0834,"z":262.8733,"y":12.4631,"planeId":1},{"segmentId":"courtyardRing:3","pieceIndex":0,"ringKind":"courtyardRing","classification":"flat-or-horizontal-eave","x":-579.8538,"z":264.7531,"y":4.8851,"planeId":31},{"segmentId":"courtyardRing:3","pieceIndex":0,"ringKind":"courtyardRing","classification":"flat-or-horizontal-eave","x":-597.4455,"z":306.2736,"y":4.9295,"planeId":31},{"segmentId":"courtyardRing:4","pieceIndex":0,"ringKind":"courtyardRing","classification":"flat-or-horizontal-eave","x":-596.8155,"z":307.9881,"y":4.9746,"planeId":5},{"segmentId":"courtyardRing:4","pieceIndex":0,"ringKind":"courtyardRing","classification":"flat-or-horizontal-eave","x":-557.2725,"z":324.7869,"y":4.9343,"planeId":5}] as const);

export interface ThorntonWallTopProfile {
  readonly ringKind: "outerShell" | "courtyardRing";
  readonly totalLengthMeters: number;
  readonly measuredKnotCount: number;
  readonly maximumProjectionErrorMeters: number;
  readonly minimumY: number;
  readonly maximumY: number;
  heightAtEdge(edgeIndex: number, alongT: number): number;
  breakpointsForEdge(edgeIndex: number): readonly number[];
  heightAtRingDistance(ringDistanceMeters: number): number;
  projectPoint(point: readonly [number, number]): { ringDistanceMeters: number; lateralDistanceMeters: number; edgeIndex: number; edgeT: number };
}

interface RingLayout {
  readonly cumulative: readonly number[];
  readonly lengths: readonly number[];
  readonly totalLength: number;
}

interface TerminationSample {
  readonly y: number;
  readonly lateralDistanceMeters: number;
  readonly segmentId: string;
  readonly classification: string;
  readonly planeId: number;
}

/** [D] Conservative interpolation across the contract's one significant
 * unsupported run, outerShell:14. The run is a short recessed notch with no
 * usable near-boundary roof returns. The two endpoint heights are the adjacent
 * measured flat-eave terminations from outerShell:11/17; they differ by only
 * about 0.072m, so this linear connector neither creates an independent
 * walltop nor changes the measured surrounding profiles. */
const THORNTON_OUTER_SHELL14_CONSERVATIVE_INTERPOLATION = Object.freeze({
  ax: -598.965,
  az: 378.1998,
  ay: 7.467,
  bx: -593.565,
  bz: 365.2998,
  by: 7.5391,
});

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

function projectPointToRing(ring: readonly (readonly number[])[], layout: RingLayout, point: readonly [number, number]) {
  let best = { ringDistanceMeters: 0, lateralDistanceMeters: Infinity, edgeIndex: 0, edgeT: 0 };
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index]!;
    const b = ring[(index + 1) % ring.length]!;
    const dx = b[0]! - a[0]!;
    const dz = b[1]! - a[1]!;
    const lengthSquared = dx * dx + dz * dz;
    if (lengthSquared < 1e-9) continue;
    const edgeT = Math.max(0, Math.min(1, ((point[0] - a[0]!) * dx + (point[1] - a[1]!) * dz) / lengthSquared));
    const x = a[0]! + dx * edgeT;
    const z = a[1]! + dz * edgeT;
    const lateralDistanceMeters = Math.hypot(point[0] - x, point[1] - z);
    if (lateralDistanceMeters < best.lateralDistanceMeters) {
      best = {
        ringDistanceMeters: layout.cumulative[index]! + layout.lengths[index]! * edgeT,
        lateralDistanceMeters,
        edgeIndex: index,
        edgeT,
      };
    }
  }
  return best;
}

function pointAtRingDistance(ring: readonly (readonly number[])[], layout: RingLayout, inputDistance: number): [number, number] {
  const distance = ((inputDistance % layout.totalLength) + layout.totalLength) % layout.totalLength;
  for (let index = 0; index < ring.length; index += 1) {
    const start = layout.cumulative[index]!;
    const length = layout.lengths[index]!;
    if (distance <= start + length || index === ring.length - 1) {
      const a = ring[index]!;
      const b = ring[(index + 1) % ring.length]!;
      const t = length < 1e-9 ? 0 : Math.max(0, Math.min(1, (distance - start) / length));
      return [a[0]! + (b[0]! - a[0]!) * t, a[1]! + (b[1]! - a[1]!) * t];
    }
  }
  return [ring[0]![0]!, ring[0]![1]!];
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

function sampleMeasuredTermination(ringKind: "outerShell" | "courtyardRing", x: number, z: number, capY = Infinity, verticalOffsetMeters = 0): TerminationSample {
  let best: TerminationSample | undefined;
  const consider = (y: number, lateralDistanceMeters: number, knot: ThorntonTerminationKnot) => {
    const sample = {
      y: Math.min(capY, y + verticalOffsetMeters),
      lateralDistanceMeters,
      segmentId: knot.segmentId,
      classification: knot.classification,
      planeId: knot.planeId,
    };
    if (!best || sample.lateralDistanceMeters < best.lateralDistanceMeters - 1e-9) best = sample;
  };
  for (let index = 0; index < THORNTON_WALLTOP_TERMINATION_KNOTS.length; index += 1) {
    const a = THORNTON_WALLTOP_TERMINATION_KNOTS[index]!;
    if (a.ringKind !== ringKind) continue;
    consider(a.y, Math.hypot(x - a.x, z - a.z), a);
    const b = THORNTON_WALLTOP_TERMINATION_KNOTS[index + 1];
    if (!b || b.ringKind !== ringKind || b.segmentId !== a.segmentId || b.pieceIndex !== a.pieceIndex) continue;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lengthSquared = dx * dx + dz * dz;
    if (lengthSquared < 1e-9) continue;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lengthSquared));
    const px = a.x + dx * t;
    const pz = a.z + dz * t;
    consider(a.y + (b.y - a.y) * t, Math.hypot(x - px, z - pz), a);
  }
  if (ringKind === "outerShell") {
    const gap = THORNTON_OUTER_SHELL14_CONSERVATIVE_INTERPOLATION;
    const dx = gap.bx - gap.ax;
    const dz = gap.bz - gap.az;
    const lengthSquared = dx * dx + dz * dz;
    const t = Math.max(0, Math.min(1, ((x - gap.ax) * dx + (z - gap.az) * dz) / lengthSquared));
    const px = gap.ax + dx * t;
    const pz = gap.az + dz * t;
    consider(gap.ay + (gap.by - gap.ay) * t, Math.hypot(x - px, z - pz), {
      segmentId: "outerShell:14",
      pieceIndex: 0,
      ringKind: "outerShell",
      classification: "conservative-interpolated-unsupported-notch",
      x: px,
      z: pz,
      y: gap.ay + (gap.by - gap.ay) * t,
      planeId: -1,
    });
  }
  if (!best) throw new Error(`Thornton ${ringKind} termination evidence is incomplete`);
  return best;
}

/** Build a measured spatial termination sampler for one unchanged Thornton
 * boundary ring. The input production ring is never redrawn; it only supplies
 * edge parameterization and chainage diagnostics. Heights come from the nearest
 * measured piecewise termination polyline in plan, preserving horizontal eaves
 * and gable/rake slopes instead of flattening or blending them into the old
 * uniform wallplate. Short unsupported gaps conservatively continue the nearest
 * measured endpoint; the only significant unsupported run is disclosed. */
export function createThorntonTerminationProfile(
  ring: readonly (readonly number[])[],
  ringKind: "outerShell" | "courtyardRing",
  capY = Infinity,
  verticalOffsetMeters = 0,
): ThorntonWallTopProfile {
  const layout = ringLayout(ring);
  const knots = THORNTON_WALLTOP_TERMINATION_KNOTS.filter((knot) => knot.ringKind === ringKind);
  if (knots.length < 2) throw new Error(`Thornton ${ringKind} termination evidence is incomplete`);
  const projections = knots.map((knot) => projectPointToRing(ring, layout, [knot.x, knot.z]));
  const edgeBreakpoints: number[][] = Array.from({ length: ring.length }, () => []);
  for (const knot of knots) {
    for (let edgeIndex = 0; edgeIndex < ring.length; edgeIndex += 1) {
      const a = ring[edgeIndex]!;
      const b = ring[(edgeIndex + 1) % ring.length]!;
      const projected = projectPointToEdge([knot.x, knot.z], a, b);
      if (projected.rawT > 1e-6 && projected.rawT < 1 - 1e-6 && projected.lateralDistanceMeters <= 0.25) {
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
  const heights = knots.map((knot) => Math.min(capY, knot.y + verticalOffsetMeters));
  const heightAtEdge = (edgeIndex: number, alongT: number): number => {
    const a = ring[edgeIndex]!;
    const b = ring[(edgeIndex + 1) % ring.length]!;
    const t = Math.max(0, Math.min(1, alongT));
    const x = a[0]! + (b[0]! - a[0]!) * t;
    const z = a[1]! + (b[1]! - a[1]!) * t;
    return sampleMeasuredTermination(ringKind, x, z, capY, verticalOffsetMeters).y;
  };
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
    heightAtRingDistance(ringDistanceMeters) {
      const [x, z] = pointAtRingDistance(ring, layout, ringDistanceMeters);
      return sampleMeasuredTermination(ringKind, x, z, capY, verticalOffsetMeters).y;
    },
    projectPoint(point) {
      return projectPointToRing(ring, layout, point);
    },
  };
}

/** [M]/[D] Lowest measured lower-contact continuation at the nested high/lower
 * wall-backed transitions. The contract's corrected nested-wall lower-contact
 * values span approximately 172.265–174.701m NAVD88 by edge/plane; using the
 * minimum measured continuation keeps the unchanged nested wall XY visually
 * continuous behind the lower roof without inventing a wall-face offset. */
export const THORNTON_NESTED_TRANSITION_MEASURED_LOWER_BOTTOM_LOCAL_Y = 172.2653 - 167.2746159667969;

function edgePoint(a: readonly number[], b: readonly number[], t: number): [number, number] {
  return [a[0]! + (b[0]! - a[0]!) * t, a[1]! + (b[1]! - a[1]!) * t];
}

/** [D] Nested upper-wall top ownership. Boundary-sharing edges sample the same
 * measured outer/courtyard termination profile; short interior connector edges
 * miter linearly between their two measured outer-boundary endpoint heights;
 * the measured east/west high/lower transition edges retain the evidence-backed
 * nested upper plate because direct-contact high-roof measurements reach it. */
export function createThorntonNestedUpperWallTopProfile(
  nestedRing: readonly (readonly number[])[],
  parentOuterRing: readonly (readonly number[])[],
  parentCourtyardRing: readonly (readonly number[])[],
  upperWallplateY: number,
  verticalOffsetMeters = 0,
): ThorntonWallTopProfile {
  const outer = createThorntonTerminationProfile(parentOuterRing, "outerShell", Infinity, verticalOffsetMeters);
  const courtyard = createThorntonTerminationProfile(parentCourtyardRing, "courtyardRing", Infinity, verticalOffsetMeters);
  const boundaryKindByEdge = new Map<number, "outerShell" | "courtyardRing">([
    [2, "courtyardRing"],
    [5, "outerShell"],
    [7, "outerShell"],
    [8, "outerShell"],
    [10, "outerShell"],
    [12, "outerShell"],
  ]);
  const miteredOuterConnectorEdges = new Set([6, 9, 11]);
  const sampleOuterAtPoint = (point: readonly [number, number]) => sampleMeasuredTermination("outerShell", point[0], point[1], Infinity, verticalOffsetMeters).y;
  const sampleProfileAtPoint = (kind: "outerShell" | "courtyardRing", point: readonly [number, number]) =>
    sampleMeasuredTermination(kind, point[0], point[1], Infinity, verticalOffsetMeters).y;
  const breakpoints = new Map<number, number[]>();
  for (let edgeIndex = 0; edgeIndex < nestedRing.length; edgeIndex += 1) {
    const kind = boundaryKindByEdge.get(edgeIndex);
    if (!kind) continue;
    const a = nestedRing[edgeIndex]!;
    const b = nestedRing[(edgeIndex + 1) % nestedRing.length]!;
    const stops: number[] = [];
    for (const knot of THORNTON_WALLTOP_TERMINATION_KNOTS) {
      if (knot.ringKind !== kind) continue;
      const projected = projectPointToEdge([knot.x, knot.z], a, b);
      if (projected.rawT > 1e-6 && projected.rawT < 1 - 1e-6 && projected.lateralDistanceMeters <= 0.2) stops.push(projected.t);
    }
    stops.sort((x, y) => x - y);
    breakpoints.set(edgeIndex, stops.filter((stop, index) => index === 0 || stop - stops[index - 1]! > 1e-5));
  }
  const heightAtEdge = (edgeIndex: number, alongT: number): number => {
    const a = nestedRing[edgeIndex]!;
    const b = nestedRing[(edgeIndex + 1) % nestedRing.length]!;
    const t = Math.max(0, Math.min(1, alongT));
    const kind = boundaryKindByEdge.get(edgeIndex);
    if (kind) return sampleProfileAtPoint(kind, edgePoint(a, b, t));
    if (miteredOuterConnectorEdges.has(edgeIndex)) {
      const ya = sampleOuterAtPoint([a[0]!, a[1]!]);
      const yb = sampleOuterAtPoint([b[0]!, b[1]!]);
      return ya + (yb - ya) * t;
    }
    return upperWallplateY;
  };
  const sampleHeights: number[] = [];
  for (let edgeIndex = 0; edgeIndex < nestedRing.length; edgeIndex += 1) {
    for (const t of [0, 0.5, 1]) sampleHeights.push(heightAtEdge(edgeIndex, t));
  }
  return {
    ringKind: "outerShell",
    totalLengthMeters: nestedRing.reduce((sum, a, index) => {
      const b = nestedRing[(index + 1) % nestedRing.length]!;
      return sum + Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!);
    }, 0),
    measuredKnotCount: THORNTON_WALLTOP_TERMINATION_KNOTS.length,
    maximumProjectionErrorMeters: Math.max(outer.maximumProjectionErrorMeters, courtyard.maximumProjectionErrorMeters),
    minimumY: Math.min(...sampleHeights),
    maximumY: Math.max(...sampleHeights),
    heightAtEdge,
    breakpointsForEdge(edgeIndex) {
      return breakpoints.get(edgeIndex) ?? [];
    },
    heightAtRingDistance() {
      throw new Error("nested Thornton wall profile is edge-local; use heightAtEdge");
    },
    projectPoint() {
      throw new Error("nested Thornton wall profile is edge-local; use heightAtEdge");
    },
  };
}
