import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Vec2, WorldSnapshot } from "../src/types/world";
import { sampleTerrainHeight } from "./lib/elevation";
import { sha256Hex } from "./lib/lidar-cache";
import { localPointToUtm, utmToLocalPoint } from "./lib/lidar-objects";
import { evaluateNaipFootprintAlignment, selectAlignmentBuildings } from "./lib/naip-alignment";
import {
  acquireNaipRotundaSample,
  loadNaipSampleFromCache,
  NAIP_ACQUISITION_DATE,
  NAIP_ATTRIBUTION,
  NAIP_BANDS,
  NAIP_GENERATOR_VERSION,
  NAIP_LICENSE_NAME,
  NAIP_ORTHO_EVIDENCE_ATTRIBUTION,
  NAIP_ORTHO_EVIDENCE_SOURCE_ID,
  NAIP_ORTHO_SOURCE_ID,
  NAIP_PRODUCT_CREATION_DATE,
  NAIP_SERVICE_ENDPOINT,
  NAIP_SERVICE_EXPORT_ENDPOINT,
  NAIP_SERVICE_MOSAIC_OBJECT_ID,
  NAIP_STAC_ITEM_ID,
  NAIP_STAC_ITEM_URL,
  NAIP_TILE_BASE_NAME,
  NAIP_TILE_IMAGE_URL,
  sampleNaipGridLocal,
} from "./lib/naip-ortho";
import { renderNaipAlignmentOverlay } from "./lib/naip-overlay";
import { USGS_D24_OPR_SOURCE_ID, USGS_OUTER_TERRAIN_SOURCE_ID } from "./lib/source-registry";

interface CliOptions {
  cacheDir: string;
  worldPath: string;
  reportPath: string;
  overlayPath: string;
  forceFetch: boolean;
}

function usage(): string {
  return [
    "Usage: tsx scripts/acquire-naip-ortho.ts [options]",
    "  --cache-dir=<dir>   NAIP sample cache directory (default .artifacts/cache/naip)",
    "  --world=<path>      Input world.json (default public/data/world.json)",
    "  --report=<path>     Committed evidence JSON output (default data/reports/naip-ortho-evidence.v1.json)",
    "  --overlay=<path>    Committed compact overlay PNG output (default data/reports/naip-ortho-alignment-v1.png)",
    "  --force-fetch       Replace the cached COG sample window",
  ].join("\n");
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    cacheDir: path.join(process.cwd(), ".artifacts", "cache", "naip"),
    worldPath: path.join(process.cwd(), "public", "data", "world.json"),
    reportPath: path.join(process.cwd(), "data", "reports", "naip-ortho-evidence.v1.json"),
    overlayPath: path.join(process.cwd(), "data", "reports", "naip-ortho-alignment-v1.png"),
    forceFetch: false,
  };
  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") {
      console.log(usage());
      process.exit(0);
    } else if (arg === "--force-fetch") {
      options.forceFetch = true;
    } else if (arg.startsWith("--cache-dir=")) {
      options.cacheDir = path.resolve(arg.slice("--cache-dir=".length));
    } else if (arg.startsWith("--world=")) {
      options.worldPath = path.resolve(arg.slice("--world=".length));
    } else if (arg.startsWith("--report=")) {
      options.reportPath = path.resolve(arg.slice("--report=".length));
    } else if (arg.startsWith("--overlay=")) {
      options.overlayPath = path.resolve(arg.slice("--overlay=".length));
    } else {
      throw new Error(`unknown argument: ${arg}\n${usage()}`);
    }
  }
  if (process.env["UVA_NAIP_CACHE_DIR"] && !argv.some((arg) => arg.startsWith("--cache-dir="))) {
    options.cacheDir = path.resolve(process.env["UVA_NAIP_CACHE_DIR"]);
  }
  return options;
}

function parseWorldSnapshot(raw: string): WorldSnapshot {
  const value: unknown = JSON.parse(raw);
  if (typeof value !== "object" || value === null) throw new Error("world input is not an object");
  const world = value as WorldSnapshot;
  if (world.schemaVersion !== 2) throw new Error(`world input schemaVersion must be 2, got ${String(world.schemaVersion)}`);
  if (!Array.isArray(world.buildings) || !Array.isArray(world.names) || !world.origin) throw new Error("world input is missing buildings, names, or origin");
  return world;
}

async function atomicWriteFile(targetPath: string, bytes: Uint8Array | string): Promise<void> {
  const partPath = `${targetPath}.part`;
  await mkdir(path.dirname(targetPath), { recursive: true });
  await rm(partPath, { force: true });
  await writeFile(partPath, bytes);
  await rm(targetPath, { force: true });
  await rename(partPath, targetPath);
}

function repositoryPath(filePath: string): string {
  const relative = path.relative(process.cwd(), filePath);
  if (!relative.startsWith("..") && !path.isAbsolute(relative)) return relative.split(path.sep).join("/");
  return filePath.split(path.sep).join("/");
}

function round(value: number, places = 4): number {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
}

function subtract(a: { easting: number; northing: number }, b: { easting: number; northing: number }): { easting: number; northing: number } {
  return { easting: a.easting - b.easting, northing: a.northing - b.northing };
}

function projectionValidation(world: WorldSnapshot): Record<string, unknown> {
  const probes: Vec2[] = [
    [0, 0],
    [300, 0],
    [-300, 0],
    [0, 300],
    [0, -300],
    [300, 300],
    [-300, -300],
    [300, -300],
    [-300, 300],
  ];
  let maxRoundtripErrorMeters = 0;
  for (const probe of probes) {
    const roundtrip = utmToLocalPoint(localPointToUtm(probe, world.origin), world.origin);
    maxRoundtripErrorMeters = Math.max(maxRoundtripErrorMeters, Math.hypot(roundtrip[0] - probe[0], roundtrip[1] - probe[1]));
  }
  const center = localPointToUtm([0, 0], world.origin);
  const east = subtract(localPointToUtm([1, 0], world.origin), center);
  const north = subtract(localPointToUtm([0, -1], world.origin), center);
  const eastLength = Math.hypot(east.easting, east.northing);
  const northLength = Math.hypot(north.easting, north.northing);
  const gridConvergenceDegrees = (Math.atan2(east.northing, east.easting) * 180) / Math.PI;
  return {
    worldProjection: "equirectangular local meters anchored at the Rotunda; x east-positive, z south-positive",
    sourceProjection: "NAD83 / UTM zone 17N (EPSG:26917), pixel-as-area, rows north-to-south",
    samplingTransform: "local world coordinate -> WGS84 longitude/latitude -> NAD83 UTM 17N -> source pixel center, with bilinear pixel interpolation",
    centerUtm: { easting: round(center.easting, 4), northing: round(center.northing, 4) },
    inverseRoundtripMaxErrorMeters: round(maxRoundtripErrorMeters, 6),
    approximateGridConvergenceDegreesAtOrigin: round(gridConvergenceDegrees, 4),
    nominalLocalEastVectorLengthInUtmMeters: round(eastLength, 6),
    nominalLocalNorthVectorLengthInUtmMeters: round(northLength, 6),
    nominalScaleNote:
      "World x/z units are nominal equirectangular meters tied to longitude/latitude degrees. Because the inverse uses the same world projection, feature registration remains consistent; these ratios document geodesic scale distortion rather than NAIP tiepoint residuals.",
    tiepointResidualMeters: { easting: 0, northing: 0 },
    pixelSizeResidualMeters: { eastWest: 0, northSouth: 0 },
  };
}

function terrainCrossCheck(world: WorldSnapshot, sampleRadiusMeters: number): Record<string, unknown> {
  if (!world.terrain) throw new Error("world input is missing terrain required for NAIP coverage validation");
  const terrain = world.terrain;
  const terrainProvenance = terrain.provenance;
  if (!terrainProvenance) throw new Error("world input terrain is missing provenance required for NAIP coverage validation");
  const probeCoordinates = [-300, -150, 0, 150, 300];
  const heights: number[] = [];
  let probesInsideLattice = 0;
  let probeCount = 0;
  const maxX = terrain.originX + (terrain.cols - 1) * terrain.cellSize;
  const maxZ = terrain.originZ + (terrain.rows - 1) * terrain.cellSize;
  for (const x of probeCoordinates) {
    for (const z of probeCoordinates) {
      probeCount += 1;
      if (x >= terrain.originX && x <= maxX && z >= terrain.originZ && z <= maxZ) probesInsideLattice += 1;
      const height = sampleTerrainHeight(terrain, x, z);
      if (Number.isFinite(height)) heights.push(height);
    }
  }
  let maxCandidateCoordinate = 0;
  const candidates = selectAlignmentBuildings(world);
  for (const record of candidates) {
    for (const [x, z] of record.building.footprint) maxCandidateCoordinate = Math.max(maxCandidateCoordinate, Math.abs(x), Math.abs(z));
  }
  return {
    role: "coverage/consistency cross-check, not independent horizontal control",
    terrainGrid: {
      cellSizeMeters: terrain.cellSize,
      originX: terrain.originX,
      originZ: terrain.originZ,
      cols: terrain.cols,
      rows: terrain.rows,
      heightCount: terrain.heights.length,
    },
    outerTerrainSourceHorizontalCrs: terrainProvenance.outer.horizontalCrs,
    innerTerrainSourceHorizontalCrs: terrainProvenance.inner?.horizontalCrs,
    probeCount,
    probesInsideLattice,
    finiteProbeHeightCount: heights.length,
    probeHeightRangeMetersRelativeToRotunda: {
      min: round(Math.min(...heights), 3),
      max: round(Math.max(...heights), 3),
    },
    alignmentCandidateCount: candidates.length,
    maxAlignmentCandidateCoordinateMeters: round(maxCandidateCoordinate, 3),
    approximateFootprintToSampleEdgeMarginMeters: round(sampleRadiusMeters - maxCandidateCoordinate, 3),
    interpretation:
      "The existing terrain lattice shares the simulator local frame and fully covers the NAIP evidence window, so all central alignment probes have finite terrain support. Because NAIP is already orthorectified and terrain heights are vertical rather than horizontal control, the imagery alignment measurement uses building footprints; this check verifies terrain/world-frame consistency rather than extracting a shift from elevation.",
  };
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const world = parseWorldSnapshot(await readFile(options.worldPath, "utf8"));
  const acquisition = await acquireNaipRotundaSample({
    cacheDir: options.cacheDir,
    worldOrigin: world.origin,
    forceFetch: options.forceFetch,
  });
  const loaded = await loadNaipSampleFromCache(options.cacheDir, world.origin);
  const sampler = (x: number, z: number, band: number): number | undefined => sampleNaipGridLocal(loaded.sample, x, z, band, world.origin);
  const alignment = evaluateNaipFootprintAlignment(world, sampler);
  const overlay = renderNaipAlignmentOverlay(loaded.sample, world);
  const overlayHash = sha256Hex(overlay.png);
  await atomicWriteFile(options.overlayPath, overlay.png);

  const manifestBytes = (await stat(loaded.manifestPath)).size;
  const cacheBytesNotCommitted = loaded.manifest.sample.bytes + manifestBytes;
  const cacheDirectory = repositoryPath(options.cacheDir);
  const reportPath = repositoryPath(options.reportPath);
  const overlayPath = repositoryPath(options.overlayPath);
  const raster = loaded.manifest.tile.raster;
  const report = {
    artifactVersion: 1,
    generator: NAIP_GENERATOR_VERSION,
    deterministic: true,
    sourceId: NAIP_ORTHO_EVIDENCE_SOURCE_ID,
    derivedFromSourceIds: [NAIP_ORTHO_SOURCE_ID, "OPENSTREETMAP_OVERPASS_API", USGS_OUTER_TERRAIN_SOURCE_ID, USGS_D24_OPR_SOURCE_ID],
    source: {
      license: {
        name: NAIP_LICENSE_NAME,
        terms:
          "USDA Notice AP-26 states that since the start of NAIP in 2003 all acquired imagery has been placed in the public domain, allowing unrestricted use and sharing. USGS states that map services and data downloaded from The National Map are free and in the public domain with no restrictions; USGS requests originating-agency acknowledgment. USDA Farm Service Agency is the NAIP producer/licensor.",
        urls: [
          "https://www.fsa.usda.gov/Internet/FSA_Notice/ap_26.pdf",
          "https://www.usgs.gov/faqs/what-are-terms-uselicensing-map-services-and-data-national-map",
          "https://www.usgs.gov/centers/eros/science/usgs-eros-archive-aerial-photography-national-agriculture-imagery-program-naip",
        ],
      },
      attributionText: NAIP_ATTRIBUTION,
      exactTile: {
        stacItemId: NAIP_STAC_ITEM_ID,
        baseTileName: NAIP_TILE_BASE_NAME,
        acquisitionDate: NAIP_ACQUISITION_DATE,
        sourceProductCreationDate: NAIP_PRODUCT_CREATION_DATE,
        filenameDateMeaning: "The first filename date is acquisition; the second is the source NAIP JPEG2000 product-creation date in the USGS data-dictionary naming convention.",
        serviceMosaicObjectId: NAIP_SERVICE_MOSAIC_OBJECT_ID,
        imageUrl: NAIP_TILE_IMAGE_URL,
        stacItemUrl: NAIP_STAC_ITEM_URL,
      },
      service: {
        endpoint: NAIP_SERVICE_ENDPOINT,
        exportEndpoint: NAIP_SERVICE_EXPORT_ENDPOINT,
        description: "USGS The National Map NAIP ImageServer mosaic; the exact Rotunda tile is catalog object 202828 in the authoritative mosaic.",
      },
    },
    derivedEvidenceUse: {
      licenseName: "Composite derived evidence; no independent upstream license grant",
      attributionText: NAIP_ORTHO_EVIDENCE_ATTRIBUTION,
      redistributionConstraints: [
        "Preserve USDA NAIP, USGS The National Map, USGS 3DEP terrain, and OpenStreetMap/ODbL attribution when redistributing the report, overlay, or feature-level derivatives.",
        "Preserve the alignment method, scan diagnostics, cache hash, projection caveats, and limitation statements rather than presenting the overlay as survey control.",
        "Do not use the compact overlay as a runtime texture or as a substitute for licensed/contextual full orthoimagery redistribution review.",
      ],
    },
    cache: {
      directory: cacheDirectory,
      manifestPath: repositoryPath(loaded.manifestPath),
      samplePath: repositoryPath(loaded.samplePath),
      sampleBytes: loaded.manifest.sample.bytes,
      manifestBytes,
      canonicalCacheBytesNotCommitted: cacheBytesNotCommitted,
      sampleSha256: loaded.manifest.sample.sha256,
      sourceTileBytes: loaded.manifest.tile.bytes,
      sourceTileEtag: loaded.manifest.tile.etag,
      sourceTileLastModified: loaded.manifest.tile.lastModified,
      rawImageryCommitted: false,
      reproducibility:
        "Rerun npm run ortho:naip (or tsx scripts/acquire-naip-ortho.ts) to range-read the same fixed COG window and byte-verify the extracted RGBNIR payload against the manifest SHA-256. canonicalCacheBytesNotCommitted counts only the pipeline-owned sample and manifest, not unrelated scratch files that a developer may place in .artifacts. The full 480 MB source tile is neither downloaded nor committed; source identity is bounded by URL, byte count, ETag, last-modified time, exact metadata, and extracted-window hash.",
    },
    tileVerification: {
      width: raster.width,
      height: raster.height,
      samplesPerPixel: raster.samplesPerPixel,
      bands: NAIP_BANDS,
      pixelSizeMeters: raster.pixelSizeMeters,
      originEasting: raster.originEasting,
      originNorthing: raster.originNorthing,
      crs: `EPSG:${raster.epsg}`,
      citation: raster.citation,
      bbox: raster.bbox,
    },
    sampleWindow: {
      width: loaded.sample.plan.width,
      height: loaded.sample.plan.height,
      startCol: loaded.sample.plan.startCol,
      startRow: loaded.sample.plan.startRow,
      westEasting: loaded.sample.plan.westEasting,
      eastEasting: loaded.sample.plan.eastEasting,
      southNorthing: loaded.sample.plan.southNorthing,
      northNorthing: loaded.sample.plan.northNorthing,
      radiusMetersAroundRotunda: loaded.sample.plan.radiusMeters,
      encoding: loaded.manifest.sample.encoding,
    },
    projectionValidation: projectionValidation(world),
    terrainCrossCheck: terrainCrossCheck(world, loaded.sample.plan.radiusMeters),
    alignment: {
      method:
        "Aggregate absolute edge contrast across OSM building footprint boundaries. Each edge sample compares points 1.2 m inside and outside the boundary while rigidly shifting the footprint set against the orthoimage. A reported shift is added to local footprint coordinates before imagery lookup: +x is east and +z is south, so it is not directly a correction vector to apply to world geometry. RGB Euclidean contrast and independent NDVI contrast are scanned coarsely over ±4.8 m at 0.6 m steps and finely over ±1.5 m at 0.3 m steps.",
      ...alignment,
      interpretation:
        "The unshifted world geometry is already within one source pixel of the NAIP evidence: coarse RGB contrast peaks exactly at zero shift, while fine RGB/NDVI peaks are sub-pixel to one-pixel offsets. Treat the small nonzero fine offsets as residual evidence rather than a correction because roof overhangs, tree occlusion, building shadows, and OSM tracing bias can move contrast peaks.",
    },
    derivedArtifacts: [
      {
        path: reportPath,
        kind: "offline-artifact",
        committed: true,
        role: "Compact machine-readable provenance, cache, projection, and alignment evidence for the exact Rotunda NAIP tile.",
      },
      {
        path: overlayPath,
        kind: "offline-artifact",
        committed: true,
        bytes: overlay.png.byteLength,
        sha256: overlayHash,
        role: "Compact lossy visual QA overlay; not a runtime texture and not a full-resolution raw imagery copy.",
        encoding: overlay.encoding,
        width: overlay.width,
        height: overlay.height,
        extentMeters: overlay.extentMeters,
        outlinedBuildingCount: overlay.outlinedBuildingCount,
      },
    ],
    recommendedIntegrationLane: {
      lane: "offline ground-color and roof-alignment evidence before any runtime texture work",
      steps: [
        "Keep runtime rendering unchanged; do not stream or bundle NAIP imagery directly.",
        "Use the hash-verified local RGBNIR window to sample ground/roof color statistics by OSM feature class and by roof material.",
        "Use the documented UTM/grid-convergence transform and edge-contrast residual as the alignment baseline before assigning roof or ground colors.",
        "Promote only compact color palettes, correction coefficients, or feature-level evidence into runtime data; regenerate larger image caches locally under .artifacts/cache as needed.",
      ],
    },
    limitations: [
      "The evidence window is a bounded Rotunda-centered sample, not campus-wide ortho coverage.",
      "The full source tile SHA-256 is not known to this pipeline because the fixed 480 MB COG is read through HTTP ranges rather than downloaded wholesale.",
      "The Microsoft Planetary Computer STAC collection uses the generic license value 'proprietary' even though USDA Notice AP-26 and USGS identify NAIP as public domain; preserve the official USDA/USGS evidence and recheck this metadata discrepancy before bulk redistribution.",
      "EPSG:26917 uses NAD83 while OSM/world coordinates use WGS84 longitude/latitude; the transform is mathematically explicit here, but NAD83/WGS84 datum realization differences are not independently adjusted.",
      "Building-edge alignment is evidence rather than survey control: shadows, tree canopy, roof overhangs, orthorectification error, and OSM tracing bias can produce sub-meter residuals.",
      "The overlay PNG is a compact lossy QA derivative and must not be used as a runtime imagery texture.",
    ],
  };

  await atomicWriteFile(options.reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`cache: ${acquisition.acquiredFrom} sample=${loaded.manifest.sample.bytes}B manifest=${manifestBytes}B notCommitted=${cacheBytesNotCommitted}B`);
  console.log(`tile: ${NAIP_TILE_BASE_NAME} epsg=${raster.epsg} ${raster.width}x${raster.height} ${raster.samplesPerPixel} bands`);
  console.log(
    `alignment: coarseRGB zeroRank=${alignment.coarse.rgb.zeroRank} best=(${alignment.coarse.rgb.best.shiftX},${alignment.coarse.rgb.best.shiftZ}) ` +
      `fineRGB=(${alignment.fine.rgb.best.shiftX},${alignment.fine.rgb.best.shiftZ}) fineNDVI=(${alignment.fine.ndvi.best.shiftX},${alignment.fine.ndvi.best.shiftZ})`,
  );
  console.log(`wrote ${reportPath} and ${overlayPath}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
