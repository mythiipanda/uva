import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json" with { type: "json" };
import type { Vec2, WorldBuilding, WorldSnapshot } from "../src/types/world";
import { BRICK, BRICK_DARK } from "../src/game/materials/palette";
import { colorRGB } from "../src/game/render/merge";
import { ChunkBuilder } from "../src/game/world/chunks";
import { pushBuilding } from "../src/game/world/buildings";
import { ensureCCW, pointInPolygon, polygonCentroid } from "../src/game/world/geo";
import { axisCoords, lawnAxis, type LawnAxis } from "../src/game/world/lawn";
import {
  LAWN_RANGE_CHIMNEY_AXIS_REGISTRATION,
  LAWN_RANGE_CHIMNEY_CAP_ACROSS_RANGE_METERS,
  LAWN_RANGE_CHIMNEY_CAP_ALONG_RANGE_METERS,
  LAWN_RANGE_CHIMNEY_CAP_HEIGHT_METERS,
  LAWN_RANGE_CHIMNEY_CAP_TOP_ABOVE_ROOF_UPPER_METERS,
  LAWN_RANGE_CHIMNEY_SHAFT_ACROSS_RANGE_METERS,
  LAWN_RANGE_CHIMNEY_SHAFT_ALONG_RANGE_METERS,
  LAWN_RANGE_CHIMNEY_SHAFT_EMBED_BELOW_PLATE_METERS,
  LAWN_RANGE_CHIMNEY_TOTAL_CENSUS,
  LAWN_RANGE_CHIMNEY_TOTAL_TRIANGLES,
  LAWN_RANGE_CHIMNEY_TRIANGLES_PER_CHIMNEY,
  LAWN_RANGE_MASSING_EVIDENCE_ENTRIES,
  LAWN_RANGE_MASSING_TARGET_IDS,
  lawnRangeChimneyPlacementsForRing,
  lawnRangeMassingEvidenceFor,
} from "../src/game/world/lawn-range-evidence";
import { resolveBuildingHeight } from "../src/game/world/massing";

const world = worldJson as unknown as WorldSnapshot;
const EXPECTED_TARGET_IDS = [
  "w339379991",
  "w339379993",
  "w339379992",
  "w339379990",
  "w339377833",
  "w339377834",
  "w339377828",
  "w339377830",
] as const;

const EXPECTED_CHIMNEY_POSITIONS = {
  w339379991: [38.35, 46.37],
  w339379993: [66.67, 70.92, 80.99, 85.49],
  w339379992: [109.22, 113.97, 122.97, 131.48],
  w339379990: [149.73, 156.28, 162.82, 169.78, 175.92],
  w339377833: [36.04, 45.85],
  w339377834: [66.04, 70.54, 81.21, 85.82],
  w339377828: [106.34, 115.34, 122.29, 130.87],
  w339377830: [150.9, 159.07, 169.54, 173.87],
} as const;

const PRE_CHIMNEY_TARGET_HASHES = {
  "w339379991": {
    "solidTriangles": 26,
    "windowTriangles": 2,
    "solidPositions": "7c1c18e3740262fbdf20fb217eaf9ee00de7778572760a7d66e4606f0b64c92c",
    "solidNormals": "a51c1cec03a360571fd4cc12a9ed2dc77dd3bce84a66a990c98ec521345c1101",
    "solidColors": "2f660c76ce2441c20949b8485110d1d46c72a1e541a5dabed28c12ef81d77f8a",
    "windowPositions": "13ad34ca12cae59d59f57780b65cbfb0658e5673762485905dcd630f48a00b47",
    "windowNormals": "5aa19d5ac90b69218e52feb92d7d4d524072d2eea350459dfde51e0653fa70f0",
    "windowColors": "914aa10a148b06fcb1e46eae80f73911dd98959bb82834dd0533c7febebb7334"
  },
  "w339379993": {
    "solidTriangles": 26,
    "windowTriangles": 2,
    "solidPositions": "dc2f1d8651e46227396a9d67ab91d7a64982483467aa62e0d03883588c33bdf6",
    "solidNormals": "678c71f0b9c427c14a038e87ea02b47e384f2103474bf3709321f858fbb5f457",
    "solidColors": "7e27d70838c1f1b695f8ad64451d3f7ff7b5e86238e4958ce43913f0d8e268ae",
    "windowPositions": "c2a8fc55a8b64b177f5f48ebc58a317900d235d80e7d6313ae18cc357b987674",
    "windowNormals": "3883dd087c2f5262bfea842bfe07c0a74efb4c300868d49c9bb6209e6c2ab286",
    "windowColors": "02160095d073b6c640b4337dd25b071f1613520b474d77dbf221cb130d4f6eee"
  },
  "w339379992": {
    "solidTriangles": 26,
    "windowTriangles": 2,
    "solidPositions": "a978ad44eb7e30e87be7bd77159a0e2fedcd142843a62a27cedc02cfa1300077",
    "solidNormals": "14c790086f21795b11bd2eafc280fe792e84653bd44bc8c15f735aa46552e1ea",
    "solidColors": "bcb19d11b82c89fbf1e492a090f23d14feeeea047207e44693963562e34eacae",
    "windowPositions": "a69205127b764d09e1839f593833fa8af48d7c15fd1651c6b8927f22d613efa0",
    "windowNormals": "5e47c7c77c26fae95825b2c8dcff4ce0b850a2b66941a7e54ce925feffd3d031",
    "windowColors": "e3b52a280c440bdd613a3bb1c9669627f7ce6cd321808d6aadc984c76766111b"
  },
  "w339379990": {
    "solidTriangles": 56,
    "windowTriangles": 2,
    "solidPositions": "9fab7c6f454e315de96dc0fd63e451e9ca716792734835890faa6e93ec18efd9",
    "solidNormals": "856bb53ea7718a0dd45a9651dea48f58f60b9dfb98ad32c75bb6f6fd2674a103",
    "solidColors": "a2a6a1764a71aae425ac4b4d8093271183bfa6cd560e24e703d921b9d2027548",
    "windowPositions": "edf3b053218f1669e04f3e550281c5c46a363108b157a03ef77d2b99a1512a45",
    "windowNormals": "f2f44dbf042f0db94a890a8e08d3538088b5725c84ecb87276581657c8e19876",
    "windowColors": "8ff6a1c4eb6f50bd0c205fef414f1c889322c92e8d45254c28fc5e74a7cb2f72"
  },
  "w339377833": {
    "solidTriangles": 26,
    "windowTriangles": 2,
    "solidPositions": "cb1eaab4a8a90dba66ab08e367d14a2d93b8b59d011a538469f371c799705679",
    "solidNormals": "148f4806a3da2b65992d18c864373d359366461fbbe71b06563c0f16d4323c0d",
    "solidColors": "5043d2cd5954d098767aabf78e352e17c1805edc4a93154784ba9a6096b567ee",
    "windowPositions": "b8b806ffab10d136c3bbf5df4a692c1b1b46a3e48fbafba0fd8b05cea143fece",
    "windowNormals": "81a875c509118756f7be91ddbfe3f80576e2fc177eba4d872efdd47588429cfd",
    "windowColors": "c2ce1785162fd7f6ef6becfcbacd424255be985a7f4d489d7c340050ac0c14f9"
  },
  "w339377834": {
    "solidTriangles": 26,
    "windowTriangles": 2,
    "solidPositions": "2e6ef7829abcfba3ea8189258e1ae31d360c0fc8b89ff9b028e181f20106c7da",
    "solidNormals": "132752d7f15037d903b2cc07ec7d48cb20fb64a989259525bc1ee118d4730f06",
    "solidColors": "f86665c88d8eb8002bef72508f4b085833be2465ff07d7469270d823c12676e2",
    "windowPositions": "d16b2f63f0ef84d1fce85bf75b1ac224c083aa6011a3a59d2b86ff10801e4432",
    "windowNormals": "3ca61f9c1cbe3ede804acfad6274e7db8621cc643044b8f0b74d2eabc0e89150",
    "windowColors": "d494d74ea25d6e108d3517abdceffd2209a435fb3c2f3fe4fd2dfec243d67e2c"
  },
  "w339377828": {
    "solidTriangles": 28,
    "windowTriangles": 4,
    "solidPositions": "a76263643847959817325c385ba40d8146be5d506db7ec4503f1b7431b5b33f6",
    "solidNormals": "f90791e07b1730d600ccb40abc79240af66599483ea5105f4210f7595f4bca9f",
    "solidColors": "c34e274e27b2985f20918ffa110f6026fc1e6678ff2383d7a0f0ddbf752e2530",
    "windowPositions": "0add5fafe142e980bd04fb467d9fa3fa1cbcc2f09a542ac887b051c63e28f8e3",
    "windowNormals": "95093d27177aa47e08dbc370ceae89b4cf170ff0efdfa61ecc7f246eeca77b30",
    "windowColors": "45cb129ef32b0859b2e5b21f250953d18f969e4a318088f17ab657dc0c9bc923"
  },
  "w339377830": {
    "solidTriangles": 28,
    "windowTriangles": 4,
    "solidPositions": "e76b0869626ceeffe1d76a01830621a3508e37187d8f4fd46ab909abfc25dab8",
    "solidNormals": "034540351793cb914baa814ccf0ea1146659ed183bd53eb692b3b8d62707691f",
    "solidColors": "8b17403a51d4839f9547ac8ac0826a68d16c7ffbf15c590dd8e4afee37baf4c9",
    "windowPositions": "bd8defab1c34961ffdf6076ee1c739fe24db36e17787bc8eeff02fa44083d5b0",
    "windowNormals": "965aa5ab1993270b7ef7891a5f67859b3b691b7f649caa2b39a66460ae686d87",
    "windowColors": "6a3d574805eb02172651eefce930f7e4f0cc84ad4edd7ecbd0b5969665e88745"
  }
} as const;
const PRE_CHANGE_CONTROL_HASHES = {
  "w339377826": {
    "solidTriangles": 30,
    "windowTriangles": 6,
    "solidPositions": "4702303776a97e6e6147ffb955d32dc8d8bef8a7dde11adbd1f32eef5f4175fc",
    "solidNormals": "a798936ae1ebd970c72c9ce0d33f6b4aae32ce6e5a9561ca2b734b69503fc530",
    "solidColors": "e332e7bf0cc126580b9b1ed57858c78a6735436f9981fa6be7db1576fc4b7a08",
    "windowPositions": "480bbeb8c9f17ab59423418edb43afb0d43408ff1ed50986670e6cc525203487",
    "windowNormals": "f57a6fad86e5733f58308aa72dda7c6470c87340052122162983674ceb1b3934",
    "windowColors": "2414707e11801d6a2b38c101b458d7d45f30883d27ebdcbcc7b658d6733670a0"
  },
  "w339379986": {
    "solidTriangles": 52,
    "windowTriangles": 8,
    "solidPositions": "b3189c25ea2bdf79b67d2ec21697eaea31a0725e2dd3dc6bcbf1c7a9800a200c",
    "solidNormals": "d910747f0c0380381dc3d0ba6ba795433865fddf6ceb4d83ca2ea7e36df259bc",
    "solidColors": "9edeb09b2cc4d4d6203a6019da7067265b20aee42de38569005ac4c0749ecc74",
    "windowPositions": "74ca7be5cb386538e7be4a816cc9d440cfe2770d3d7c0b5a7a2b3763326709f5",
    "windowNormals": "a3f0c8b12bca9ebd36fa46c22e566fe40efa442654c6e9a448b706f0f24d7ef1",
    "windowColors": "9ab0c53d2dcd2a980d1d3650821630fe3bbc9d50967f9c75147d45acd1d5f452"
  },
  "w44528089": {
    "solidTriangles": 236,
    "windowTriangles": 14,
    "solidPositions": "dee3a913129f565cca3d4ef7d0ddc0232e64852b94ec39288a4b370d64de4ca3",
    "solidNormals": "eb7f9ed7298ca5122e126c296b41cbc904fe7819b9250e12a6172bdf7a5fff68",
    "solidColors": "6b6c62eede37d0b2b50c2a59e56a5f51dd3f801b8880f8492792a78f7f9e4cff",
    "windowPositions": "007d1f5066ace18ad38d9a6ba52a5f78f0fd8f716bce0a1d161ff2c209b08937",
    "windowNormals": "fb918887fa03b5d92db2dae563e18af17fee77503621a1eca338678c8258a439",
    "windowColors": "b498e52418fc06d037eeeb22213c3a0ea484d5b73d72a9c1a8331dd3da99b18c"
  },
  "w44528648": {
    "solidTriangles": 240,
    "windowTriangles": 14,
    "solidPositions": "37982afe16d175385fbfb9734e6f157be46b78a6fef0417c39d11f1016658df7",
    "solidNormals": "97655751caee223789e1fa4389cccb0ccf1c108c71be0deba8e8f2d15c81168e",
    "solidColors": "6710f820ca0461449ffed0f13daaade532864be4956c9812eb2b40fa72de8bee",
    "windowPositions": "496ddb59f1b1db7a9672471128ab3f108f4a745f3e029a5ed651883691ed2641",
    "windowNormals": "1a0d29b7b3f5aed91ba10be47ef2e001ae4bf61157173d09846fc3074ad227c2",
    "windowColors": "be42bf109beb8c2bc972aad2ec1ed4269dc6de7310a3ed7bced9fd32b68e78f5"
  },
  "w673015937": {
    "solidTriangles": 208,
    "windowTriangles": 2,
    "solidPositions": "b3f168dbc697239313418ddf4204b19998dc26c111e7bfad823282c93afbf497",
    "solidNormals": "6a42142f992ce0040aaee812cce8b82016d2775ac34fd71c053ec179423a2fb2",
    "solidColors": "0bdfea65e16d07bae0858c6cc25505d86cea82486ce97c158bfacf3a61fc5028",
    "windowPositions": "683e31e341b46776a173149484f87103abbca1ceaabb812fcfed0eae40679a17",
    "windowNormals": "323f1dd7197b7de6e86251585671d69baa216893a61750fb55c4a356c2d2b7d8",
    "windowColors": "78cfd34d26e05a50bbcd87b836be7b5c6bd648c4f11795283cc8697566f20689"
  },
  "r4809573": {
    "solidTriangles": 894,
    "windowTriangles": 104,
    "solidPositions": "926c7000bc779f4d0f1411a5b0523961110264b99f5d4ddda1f91ab59ef0a039",
    "solidNormals": "83f1c66cc600fd9fb91a8fd69c4398fb037a27b29a1d458d415930f3955ddf9f",
    "solidColors": "ca3db2e021ea6dc4fb33d4b33500d660f3c8c9a8e708d8fb3a852b73fb317790",
    "windowPositions": "c6a87c104ab839ca9569a87e427d860b88aa3f05d8ae37f6863b588bd5182964",
    "windowNormals": "7ae058df4812d72f8b5515f1dac2a83105fecca8ec88f1baaadd0bef3f8a50e2",
    "windowColors": "87b752a111c00e213a052ebccad096fa778d2ee5ade40d0f80784ec9a843a35f"
  },
  "w339377819": {
    "solidTriangles": 302,
    "windowTriangles": 22,
    "solidPositions": "c7cde39a2b95f1d5c0e8302024365d820428c9d08d4f8c6ae2e432ed3d0ea35e",
    "solidNormals": "06a7b3641637ca32426996075659da7d30310459f9c91e02283bcd6d190780f0",
    "solidColors": "9397075a0b596683fa7c36d9d024027a34a9ea7e25d7a9fa0ee652269566c435",
    "windowPositions": "2ee66c589629321e9c6a28d608eccdf70fa2db1c2cba3addfdaa79c4b7f40665",
    "windowNormals": "a3765f8e427a7803d7cd39e7a91dec1072685b92d5bb5c6628dfbe03ef856d82",
    "windowColors": "063a1c848dfc5f9a3e9e6916aa73b2d1d81f47d63db06ce30f634fd18b0daf3e"
  },
  "w339377823": {
    "solidTriangles": 28,
    "windowTriangles": 4,
    "solidPositions": "94cc3cb6c0e79b1f486534cb18277226943d77f765f7e3e21b72f72b86580bbb",
    "solidNormals": "29979b000b405716e748a8f0acdc3fad4f61ff625b1c2a5dd4654afefefdff2c",
    "solidColors": "257c070ae4dcdbf6c543d724746fa4b12d720136dc37f3c7f5bb869559c1a0c1",
    "windowPositions": "7bb8c8620941bdc9e52cf157d69f32f7a240d1f33d4c7ea2afe96ff4ed2302fd",
    "windowNormals": "ef9fbce428df58896e86f392b68600348fd9684498ec8ba9fe0d6560384cf994",
    "windowColors": "50e10f7a6bfb3f78ac7048a3b5f2f474b8fa3bd0792d17dfd52daa6500414667"
  }
} as const;

function building(id: string): WorldBuilding {
  const found = world.buildings.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`missing production building ${id}`);
  return found;
}

function sourceFootprintRing(input: WorldBuilding): [number, number][] {
  return ensureCCW(input.footprint) as [number, number][];
}

function pushedBuildingSinks(id: string) {
  const input = building(id);
  const chunks = new ChunkBuilder();
  pushBuilding(chunks, input);
  const ring = ensureCCW(input.footprint);
  const centroid = polygonCentroid(ring);
  return {
    input,
    chunks,
    solid: chunks.sinkFor(centroid[0], centroid[1], "solid"),
    glazing: chunks.sinkFor(centroid[0], centroid[1], "window"),
  };
}

function hashNumbers(values: readonly number[]): string {
  return createHash("sha256").update(new Uint8Array(new Float32Array(values).buffer)).digest("hex");
}

function prefix(values: readonly number[], triangles: number): number[] {
  return values.slice(0, triangles * 9);
}

function sinkHashes(solid: { positions: number[]; normals: number[]; colors: number[] }, glazing: { positions: number[]; normals: number[]; colors: number[] }, solidPrefixTriangles?: number) {
  const usePrefix = solidPrefixTriangles !== undefined;
  return {
    solidPositions: hashNumbers(usePrefix ? prefix(solid.positions, solidPrefixTriangles) : solid.positions),
    solidNormals: hashNumbers(usePrefix ? prefix(solid.normals, solidPrefixTriangles) : solid.normals),
    solidColors: hashNumbers(usePrefix ? prefix(solid.colors, solidPrefixTriangles) : solid.colors),
    windowPositions: hashNumbers(glazing.positions),
    windowNormals: hashNumbers(glazing.normals),
    windowColors: hashNumbers(glazing.colors),
  };
}

function productionAxis(): LawnAxis {
  const axis = lawnAxis(world);
  if (!axis) throw new Error("missing production Lawn axis");
  return axis;
}

function axisScanlineMidpoint(ring: readonly Vec2[], axis: LawnAxis, tMeters: number): number {
  const axisRing = ring.map((point) => axisCoords(axis, point[0], point[1]));
  const [cx, cz] = polygonCentroid(ring);
  const centroid = axisCoords(axis, cx, cz);
  const intersections: number[] = [];
  for (let index = 0; index < axisRing.length; index += 1) {
    const a = axisRing[index]!;
    const b = axisRing[(index + 1) % axisRing.length]!;
    if ((a.t <= tMeters && b.t > tMeters) || (b.t <= tMeters && a.t > tMeters)) {
      const fraction = (tMeters - a.t) / (b.t - a.t);
      intersections.push(a.l + (b.l - a.l) * fraction);
    }
  }
  intersections.sort((a, b) => a - b);
  expect(intersections.length).toBeGreaterThanOrEqual(2);
  expect(intersections.length % 2).toBe(0);
  for (let index = 0; index + 1 < intersections.length; index += 2) {
    const low = intersections[index]!;
    const high = intersections[index + 1]!;
    if (centroid.l >= low - 1e-7 && centroid.l <= high + 1e-7) return (low + high) / 2;
  }
  throw new Error(`no scanline interval containing centroid at t=${tMeters}`);
}

function triangleVertices(sink: { positions: number[] }, startTriangle: number, triangleCount: number): [number, number, number][] {
  const vertices: [number, number, number][] = [];
  for (let triangle = startTriangle; triangle < startTriangle + triangleCount; triangle += 1) {
    const offset = triangle * 9;
    for (let vertex = 0; vertex < 3; vertex += 1) {
      const at = offset + vertex * 3;
      vertices.push([sink.positions[at]!, sink.positions[at + 1]!, sink.positions[at + 2]!]);
    }
  }
  return vertices;
}

function axisHorizontalExtents(vertices: readonly [number, number, number][], axis: LawnAxis) {
  const coords = vertices.map(([x, , z]) => axisCoords(axis, x, z));
  const ts = coords.map((coord) => coord.t);
  const ls = coords.map((coord) => coord.l);
  return {
    along: Math.max(...ts) - Math.min(...ts),
    across: Math.max(...ls) - Math.min(...ls),
    meanT: ts.reduce((sum, value) => sum + value, 0) / ts.length,
    meanL: ls.reduce((sum, value) => sum + value, 0) / ls.length,
  };
}

function yExtent(vertices: readonly [number, number, number][]) {
  const ys = vertices.map((vertex) => vertex[1]);
  return { min: Math.min(...ys), max: Math.max(...ys), height: Math.max(...ys) - Math.min(...ys) };
}

function expectTriangleColor(sink: { colors: number[] }, startTriangle: number, triangleCount: number, hex: number): void {
  const [r, g, b] = colorRGB(hex);
  for (let triangle = startTriangle; triangle < startTriangle + triangleCount; triangle += 1) {
    const offset = triangle * 9;
    for (let vertex = 0; vertex < 3; vertex += 1) {
      const at = offset + vertex * 3;
      expect(sink.colors[at]!).toBeCloseTo(r, 8);
      expect(sink.colors[at + 1]!).toBeCloseTo(g, 8);
      expect(sink.colors[at + 2]!).toBeCloseTo(b, 8);
    }
  }
}

function maxYInTriangles(sink: { positions: number[] }, triangleCount: number): number {
  let maxY = -Infinity;
  for (let triangle = 0; triangle < triangleCount; triangle += 1) {
    const offset = triangle * 9;
    maxY = Math.max(maxY, sink.positions[offset + 1]!, sink.positions[offset + 4]!, sink.positions[offset + 7]!);
  }
  return maxY;
}

describe("exact HABS Lawn connector chimney census", () => {
  it("contains exactly eight approved IDs, exact ordered chainages, exact counts, total 29, and explicit measured/inferred labels", () => {
    expect(LAWN_RANGE_MASSING_TARGET_IDS).toEqual([...EXPECTED_TARGET_IDS]);
    expect(LAWN_RANGE_MASSING_EVIDENCE_ENTRIES).toHaveLength(8);
    const westCounts: number[] = [];
    const eastCounts: number[] = [];
    const forbidden = new Set(["w339377826", "w339379986", "w44528089", "w44528648", "w673015937", "r4809573"]);
    let total = 0;
    for (const entry of LAWN_RANGE_MASSING_EVIDENCE_ENTRIES) {
      const id = entry.buildingId as keyof typeof EXPECTED_CHIMNEY_POSITIONS;
      expect(forbidden.has(entry.buildingId)).toBe(false);
      expect([...entry.chimneys.axisPositionsMeters]).toEqual([...EXPECTED_CHIMNEY_POSITIONS[id]]);
      expect(entry.chimneys.count).toBe(EXPECTED_CHIMNEY_POSITIONS[id].length);
      expect(new Set(entry.chimneys.axisPositionsMeters).size).toBe(entry.chimneys.count);
      expect([...entry.chimneys.axisPositionsMeters]).toEqual([...entry.chimneys.axisPositionsMeters].sort((a, b) => a - b));
      expect(entry.chimneys.censusLabel).toContain("census transcription");
      expect(entry.chimneys.censusLabel).toContain("+/-0.5m");
      expect(entry.chimneys.inferenceLabel).toContain("cross-range depth");
      expect(entry.chimneys.inferenceLabel).toContain("flue count");
      expect(entry.chimneys.inferenceLabel).toContain("cap construction");
      expect(entry.chimneys.inferenceLabel).toContain("brick bond");
      expect(entry.chimneys.inferenceLabel).toContain("unresolved/inferred");
      total += entry.chimneys.count;
      if (entry.buildingId.startsWith("w339379")) westCounts.push(entry.chimneys.count);
      else eastCounts.push(entry.chimneys.count);
    }
    expect(westCounts).toEqual([2, 4, 4, 5]);
    expect(eastCounts).toEqual([2, 4, 4, 4]);
    expect(total).toBe(29);
    expect(LAWN_RANGE_CHIMNEY_TOTAL_CENSUS).toBe(29);
    expect(LAWN_RANGE_CHIMNEY_TRIANGLES_PER_CHIMNEY).toBe(18);
    expect(LAWN_RANGE_CHIMNEY_TOTAL_TRIANGLES).toBe(522);
    expect(LAWN_RANGE_CHIMNEY_TOTAL_TRIANGLES).toBeLessThanOrEqual(580);
  });

  it("uses frozen registration only for the production Lawn axis and derives every chimney center from footprint chainages", () => {
    const axis = productionAxis();
    expect(LAWN_RANGE_CHIMNEY_AXIS_REGISTRATION.ox).toBeCloseTo(axis.ox, 10);
    expect(LAWN_RANGE_CHIMNEY_AXIS_REGISTRATION.oz).toBeCloseTo(axis.oz, 10);
    expect(LAWN_RANGE_CHIMNEY_AXIS_REGISTRATION.dx).toBeCloseTo(axis.dx, 10);
    expect(LAWN_RANGE_CHIMNEY_AXIS_REGISTRATION.dz).toBeCloseTo(axis.dz, 10);
    expect(LAWN_RANGE_CHIMNEY_AXIS_REGISTRATION.length).toBeCloseTo(axis.length, 10);
    for (const id of EXPECTED_TARGET_IDS) {
      const ring = sourceFootprintRing(building(id));
      const frozen = lawnRangeChimneyPlacementsForRing(id, ring);
      const production = lawnRangeChimneyPlacementsForRing(id, ring, axis);
      expect(frozen).toHaveLength(production.length);
      for (let index = 0; index < frozen.length; index += 1) {
        expect(Math.abs(frozen[index]!.x - production[index]!.x)).toBeLessThan(1e-8);
        expect(Math.abs(frozen[index]!.z - production[index]!.z)).toBeLessThan(1e-8);
        expect(frozen[index]!.tMeters).toBe(EXPECTED_CHIMNEY_POSITIONS[id][index]!);
      }
    }
  });

  it("places every chimney inside its owning footprint at the fixed chainage and exactly at the lateral cross-section midpoint", () => {
    const axis = productionAxis();
    for (const id of EXPECTED_TARGET_IDS) {
      const ring = sourceFootprintRing(building(id));
      const placements = lawnRangeChimneyPlacementsForRing(id, ring);
      const axisRing = ring.map((point) => axisCoords(axis, point[0], point[1]));
      const minT = Math.min(...axisRing.map((point) => point.t));
      const maxT = Math.max(...axisRing.map((point) => point.t));
      expect(placements).toHaveLength(EXPECTED_CHIMNEY_POSITIONS[id].length);
      for (const [index, placement] of placements.entries()) {
        const coords = axisCoords(axis, placement.x, placement.z);
        const expectedT = EXPECTED_CHIMNEY_POSITIONS[id][index]!;
        expect(placement.tMeters).toBe(expectedT);
        expect(coords.t).toBeCloseTo(expectedT, 8);
        expect(Math.abs(coords.t - expectedT)).toBeLessThanOrEqual(0.5);
        expect(coords.t).toBeGreaterThan(minT - 1e-7);
        expect(coords.t).toBeLessThan(maxT + 1e-7);
        expect(pointInPolygon(placement.x, placement.z, ring)).toBe(true);
        const midpoint = axisScanlineMidpoint(ring, axis, expectedT);
        expect(placement.lateralMeters).toBeCloseTo(midpoint, 8);
        expect(coords.l).toBeCloseTo(midpoint, 8);
      }
    }
  });

  it("emits deterministic 18-triangle brick shafts and wider dark-brick caps with roof intersection and bounded exposure", () => {
    const axis = productionAxis();
    let addedTotal = 0;
    for (const id of EXPECTED_TARGET_IDS) {
      const { input, solid, glazing } = pushedBuildingSinks(id);
      const baseline = PRE_CHIMNEY_TARGET_HASHES[id];
      const evidence = lawnRangeMassingEvidenceFor(id)!;
      const ring = sourceFootprintRing(input);
      const placements = lawnRangeChimneyPlacementsForRing(id, ring);
      const chimneyTriangles = evidence.chimneys.count * LAWN_RANGE_CHIMNEY_TRIANGLES_PER_CHIMNEY;
      expect(chimneyTriangles).toBeLessThanOrEqual(evidence.chimneys.count * 20);
      expect(solid.triangleCount).toBe(baseline.solidTriangles + chimneyTriangles);
      expect(glazing.triangleCount).toBe(baseline.windowTriangles);
      addedTotal += chimneyTriangles;
      const height = resolveBuildingHeight(input);
      const roofUpperY = maxYInTriangles({ positions: solid.positions.slice(0, baseline.solidTriangles * 9) }, baseline.solidTriangles);
      for (const [index, placement] of placements.entries()) {
        const start = baseline.solidTriangles + index * LAWN_RANGE_CHIMNEY_TRIANGLES_PER_CHIMNEY;
        const shaft = triangleVertices(solid, start, 8);
        const cap = triangleVertices(solid, start + 8, 10);
        const shaftExtents = axisHorizontalExtents(shaft, axis);
        const capExtents = axisHorizontalExtents(cap, axis);
        expect(shaftExtents.along).toBeCloseTo(LAWN_RANGE_CHIMNEY_SHAFT_ALONG_RANGE_METERS, 6);
        expect(shaftExtents.across).toBeCloseTo(LAWN_RANGE_CHIMNEY_SHAFT_ACROSS_RANGE_METERS, 6);
        expect(capExtents.along).toBeCloseTo(LAWN_RANGE_CHIMNEY_CAP_ALONG_RANGE_METERS, 6);
        expect(capExtents.across).toBeCloseTo(LAWN_RANGE_CHIMNEY_CAP_ACROSS_RANGE_METERS, 6);
        expect(capExtents.along).toBeGreaterThan(shaftExtents.along);
        expect(capExtents.across).toBeGreaterThan(shaftExtents.across);
        const placementCoords = axisCoords(axis, placement.x, placement.z);
        expect(shaftExtents.meanT).toBeCloseTo(placementCoords.t, 6);
        expect(shaftExtents.meanL).toBeCloseTo(placementCoords.l, 6);
        expect(capExtents.meanT).toBeCloseTo(placementCoords.t, 6);
        expect(capExtents.meanL).toBeCloseTo(placementCoords.l, 6);
        const shaftY = yExtent(shaft);
        const capY = yExtent(cap);
        expect(shaftY.min).toBeCloseTo(height - LAWN_RANGE_CHIMNEY_SHAFT_EMBED_BELOW_PLATE_METERS, 7);
        expect(shaftY.max).toBeCloseTo(capY.min, 7);
        expect(capY.height).toBeCloseTo(LAWN_RANGE_CHIMNEY_CAP_HEIGHT_METERS, 7);
        expect(shaftY.min).toBeLessThan(height);
        expect(shaftY.min).toBeLessThan(roofUpperY - 0.75);
        expect(capY.max).toBeGreaterThan(roofUpperY);
        expect(capY.max - roofUpperY).toBeCloseTo(LAWN_RANGE_CHIMNEY_CAP_TOP_ABOVE_ROOF_UPPER_METERS, 7);
        expect(capY.max - roofUpperY).toBeGreaterThanOrEqual(0.9);
        expect(capY.max - roofUpperY).toBeLessThanOrEqual(1.2);
        expectTriangleColor(solid, start, 8, BRICK);
        expectTriangleColor(solid, start + 8, 10, BRICK_DARK);
      }
    }
    expect(addedTotal).toBe(522);
    expect(addedTotal).toBeLessThanOrEqual(580);
  });

  it("keeps target massing, roof, opening, normals, colors, and window bytes unchanged before the appended chimney triangles", () => {
    for (const id of EXPECTED_TARGET_IDS) {
      const { solid, glazing } = pushedBuildingSinks(id);
      const baseline = PRE_CHIMNEY_TARGET_HASHES[id];
      expect(sinkHashes(solid, glazing, baseline.solidTriangles)).toEqual({
        solidPositions: baseline.solidPositions,
        solidNormals: baseline.solidNormals,
        solidColors: baseline.solidColors,
        windowPositions: baseline.windowPositions,
        windowNormals: baseline.windowNormals,
        windowColors: baseline.windowColors,
      });
    }
  });

  it("emits no connector chimneys or byte changes for pavilion, hotel, Rotunda, south-end, and ordinary non-target controls", () => {
    for (const id of Object.keys(PRE_CHANGE_CONTROL_HASHES) as Array<keyof typeof PRE_CHANGE_CONTROL_HASHES>) {
      const input = building(id);
      expect(lawnRangeChimneyPlacementsForRing(id, sourceFootprintRing(input))).toEqual([]);
      const { solid, glazing } = pushedBuildingSinks(id);
      const baseline = PRE_CHANGE_CONTROL_HASHES[id];
      expect(solid.triangleCount).toBe(baseline.solidTriangles);
      expect(glazing.triangleCount).toBe(baseline.windowTriangles);
      expect(sinkHashes(solid, glazing)).toEqual({
        solidPositions: baseline.solidPositions,
        solidNormals: baseline.solidNormals,
        solidColors: baseline.solidColors,
        windowPositions: baseline.windowPositions,
        windowNormals: baseline.windowNormals,
        windowColors: baseline.windowColors,
      });
    }
  });

  it("produces byte-identical repeated generation summaries", () => {
    const generateDigest = () => {
      const hash = createHash("sha256");
      const layout: Array<Record<string, number>> = [];
      for (const id of EXPECTED_TARGET_IDS) {
        const { solid, glazing } = pushedBuildingSinks(id);
        for (const [kind, sink] of [[0, solid], [1, glazing]] as const) {
          hash.update(new Uint8Array(new Float32Array(sink.positions).buffer));
          hash.update(new Uint8Array(new Float32Array(sink.normals).buffer));
          hash.update(new Uint8Array(new Float32Array(sink.colors).buffer));
          layout.push({ id: Number(id.slice(1)), kind, triangles: sink.triangleCount, positions: sink.positions.length });
        }
      }
      hash.update(JSON.stringify(layout));
      return hash.digest("hex");
    };
    expect(generateDigest()).toBe(generateDigest());
  });
});
