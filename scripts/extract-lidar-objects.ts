import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { WorldSnapshot } from "../src/types/world";
import { sha256Hex, CENTRAL_LIDAR_TILES, ensureLidarCache, parseLidarTileId, type LidarTileId } from "./lib/lidar-cache";
import {
  attachOsmTreeMatches,
  buildNdsmMosaic,
  createBuildingMask,
  createNdsmTile,
  extractBuildingMeasurements,
  extractTreeCanopyCandidates,
  layoutForTiles,
  localPointToUtm,
  localPolygonToUtm,
  LIDAR_ATTRIBUTION,
  LIDAR_EXTRACTOR_VERSION,
  utmBoundsAroundLocalPoint,
  validateExtractionResults,
  type LocalBuildingInput,
} from "./lib/lidar-objects";
import { decodeGeoTiffRaster } from "./lib/lidar-raster";
import { parseLidarObjectMeasurementArtifact, type LidarObjectMeasurementArtifact } from "./lib/lidar-object-artifact";

interface CliOptions {
  cacheDir: string;
  worldPath: string;
  outPath: string;
  tiles: LidarTileId[];
  forceFetch: boolean;
  treeRadiusMeters: number;
}

function usage(): string {
  return [
    "Usage: tsx scripts/extract-lidar-objects.ts [options]",
    "  --cache-dir=<dir>       Raster cache directory (default data/cache/usgs-va-central-d24)",
    "  --world=<path>          Input world.json (default public/data/world.json)",
    "  --out=<path>            Measurement artifact output (default .artifacts/lidar-object-measurements.v1.json)",
    "  --tiles=central         Central 3x3 tile set (default)",
    "  --tiles=<id,id>         Explicit supported central tile ids",
    "  --tree-radius-m=<m>     Bounded tree extraction radius around the Rotunda (default 900)",
    "  --force-fetch           Replace cached raster products",
  ].join("\n");
}

function parseTiles(value: string): LidarTileId[] {
  if (value === "central") return [...CENTRAL_LIDAR_TILES];
  const tiles = value.split(",").map((part) => {
    const tile = parseLidarTileId(part.trim());
    if (!tile) throw new Error(`invalid tile id in --tiles: ${part}`);
    return tile;
  });
  if (tiles.length === 0) throw new Error("--tiles must name at least one tile");
  layoutForTiles(tiles);
  return tiles;
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    cacheDir: path.join(process.cwd(), "data", "cache", "usgs-va-central-d24"),
    worldPath: path.join(process.cwd(), "public", "data", "world.json"),
    outPath: path.join(process.cwd(), ".artifacts", "lidar-object-measurements.v1.json"),
    tiles: [...CENTRAL_LIDAR_TILES],
    forceFetch: false,
    treeRadiusMeters: 900,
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
    } else if (arg.startsWith("--out=")) {
      options.outPath = path.resolve(arg.slice("--out=".length));
    } else if (arg.startsWith("--tiles=")) {
      options.tiles = parseTiles(arg.slice("--tiles=".length));
    } else if (arg.startsWith("--tree-radius-m=")) {
      options.treeRadiusMeters = Number.parseFloat(arg.slice("--tree-radius-m=".length));
      if (!(options.treeRadiusMeters >= 100 && options.treeRadiusMeters <= 1500)) {
        throw new Error("--tree-radius-m must be between 100 and 1500");
      }
    } else {
      throw new Error(`unknown argument: ${arg}\n${usage()}`);
    }
  }
  if (process.env["UVA_LIDAR_CACHE_DIR"] && !argv.some((arg) => arg.startsWith("--cache-dir="))) {
    options.cacheDir = path.resolve(process.env["UVA_LIDAR_CACHE_DIR"]);
  }
  return options;
}

function parseWorldSnapshot(raw: string): WorldSnapshot {
  const value: unknown = JSON.parse(raw);
  if (typeof value !== "object" || value === null) throw new Error("world input is not an object");
  const world = value as WorldSnapshot;
  if (world.schemaVersion !== 2) throw new Error(`world input schemaVersion must be 2, got ${String(world.schemaVersion)}`);
  if (!Array.isArray(world.buildings) || !Array.isArray(world.points) || !Array.isArray(world.names)) {
    throw new Error("world input is missing buildings, points, or names arrays");
  }
  if (!world.origin || !Number.isFinite(world.origin.lat) || !Number.isFinite(world.origin.lon)) {
    throw new Error("world input is missing a finite Rotunda origin");
  }
  return world;
}

async function atomicWriteJson(outPath: string, value: unknown): Promise<void> {
  const partPath = `${outPath}.part`;
  await mkdir(path.dirname(outPath), { recursive: true });
  await rm(partPath, { force: true });
  await writeFile(partPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await rm(outPath, { force: true });
  await rename(partPath, outPath);
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const layouts = layoutForTiles(options.tiles);
  const worldBytes = await readFile(options.worldPath);
  const world = parseWorldSnapshot(worldBytes.toString("utf8"));
  const worldHash = sha256Hex(worldBytes);

  const acquisition = await ensureLidarCache({
    cacheDir: options.cacheDir,
    tiles: options.tiles,
    forceFetch: options.forceFetch,
  });
  const productByKey = new Map(acquisition.entries.map((entry) => [`${entry.provenance.tile}:${entry.provenance.kind}`, entry]));

  const tileResults = [];
  const tileDiagnostics = [];
  for (const layout of layouts) {
    const oprEntry = productByKey.get(`${layout.tile}:opr-dem`);
    const mshrEntry = productByKey.get(`${layout.tile}:mshr`);
    if (!oprEntry || !mshrEntry) throw new Error(`cache manifest is incomplete for tile ${layout.tile}`);
    const [oprBytes, mshrBytes] = await Promise.all([readFile(oprEntry.absolutePath), readFile(mshrEntry.absolutePath)]);
    const [opr, mshr] = await Promise.all([
      decodeGeoTiffRaster(oprBytes, `${layout.tile} OPR DEM`),
      decodeGeoTiffRaster(mshrBytes, `${layout.tile} MSHR`),
    ]);
    for (const [label, decoded] of [
      [`${layout.tile} OPR DEM`, opr],
      [`${layout.tile} MSHR`, mshr],
    ] as const) {
      if (decoded.geo.projectedCrs !== 6346) throw new Error(`${label}: expected EPSG:6346, got ${String(decoded.geo.projectedCrs)}`);
      if (decoded.geo.verticalCrs !== 5703) throw new Error(`${label}: expected vertical EPSG:5703, got ${String(decoded.geo.verticalCrs)}`);
    }
    if (opr.grid.originX !== layout.originX || opr.grid.originY !== layout.originY || mshr.grid.originX !== layout.originX || mshr.grid.originY !== layout.originY) {
      throw new Error(`${layout.tile}: decoded tiepoint does not match the deterministic central tile layout`);
    }
    const result = createNdsmTile(opr.grid, mshr.grid, layout.tile);
    tileResults.push({ tile: layout.tile, result });
    tileDiagnostics.push({
      tile: layout.tile,
      validCellCount: result.diagnostics.validCellCount,
      invalidCellCount: result.diagnostics.invalidCellCount,
      negativeCellCount: result.diagnostics.negativeCellCount,
      minHeightAboveGround: result.diagnostics.minHeightAboveGround,
      maxHeightAboveGround: result.diagnostics.maxHeightAboveGround,
      medianHeightAboveGround: result.diagnostics.medianHeightAboveGround,
    });
  }

  const mosaic = buildNdsmMosaic(tileResults);
  const buildingInputs: LocalBuildingInput[] = world.buildings.map((building) => ({
    id: building.id,
    footprint: building.footprint,
    ...(building.holes ? { holes: building.holes } : {}),
    height: building.height,
    ...(building.levels !== undefined ? { levels: building.levels } : {}),
    kind: building.kind,
    roof: building.roof,
    ...(building.landmarkId ? { landmarkId: building.landmarkId } : {}),
    ...(building.nameIndex !== undefined && world.names[building.nameIndex] ? { name: world.names[building.nameIndex] } : {}),
  }));
  const buildings = extractBuildingMeasurements(mosaic.grid, buildingInputs, world.origin, 0.8);
  const buildingPolygons = world.buildings.map((building) => localPolygonToUtm(building.footprint, building.holes ?? [], world.origin));
  const buildingMask = createBuildingMask(mosaic.grid, buildingPolygons, 1.0);
  const treeWindow = utmBoundsAroundLocalPoint([0, 0], options.treeRadiusMeters, world.origin);
  const treeCandidatesUnmatched = extractTreeCanopyCandidates(mosaic.grid, buildingMask.mask, world.origin, { window: treeWindow });
  const osmTrees = world.points
    .filter((point) => point.kind === "tree")
    .map((point) => ({ id: point.id, positionUtm: localPointToUtm(point.position, world.origin) }))
    .filter(
      (tree) =>
        tree.positionUtm.easting >= treeWindow.minEasting - 10 &&
        tree.positionUtm.easting <= treeWindow.maxEasting + 10 &&
        tree.positionUtm.northing >= treeWindow.minNorthing - 10 &&
        tree.positionUtm.northing <= treeWindow.maxNorthing + 10,
    );
  const treeMatch = attachOsmTreeMatches(treeCandidatesUnmatched, osmTrees, 8);

  const validation = validateExtractionResults({
    buildings,
    treeCandidates: treeMatch.candidates,
    products: acquisition.manifest.products,
    mosaic: {
      overlappingCellCount: mosaic.overlappingCellCount,
      unoccupiedCellCount: mosaic.unoccupiedCellCount,
    },
    expectedProductCount: options.tiles.length * 2,
  });

  const artifact: LidarObjectMeasurementArtifact = {
    artifactVersion: 1,
    generator: LIDAR_EXTRACTOR_VERSION,
    deterministic: true,
    sourceDataset: {
      dataset: "VA_Central_D24",
      workUnit: "VA_Central_1_D24",
      acquisitionStart: "2025-03-04",
      acquisitionEnd: "2025-05-11",
      horizontalCrs: "EPSG:6346",
      verticalCrs: "EPSG:5703",
    },
    inputWorld: {
      schemaVersion: world.schemaVersion,
      sha256: worldHash,
      buildingCount: world.buildings.length,
      osmTreeCount: world.points.filter((point) => point.kind === "tree").length,
      origin: world.origin,
    },
    extraction: {
      method: "mshr-minus-mean2x2-opr-dtm",
      buildingFootprintErosionMeters: 0.8,
      buildingMaskBufferMeters: 1.0,
      treeWindow: {
        centerLocal: [0, 0],
        radiusMeters: options.treeRadiusMeters,
        utmBounds: treeWindow,
      },
      treeCandidateSemantics: "unclassified canopy maxima outside masked OSM building footprints; candidates are not semantic tree classifications",
    },
    raster: {
      cellSizeMeters: mosaic.grid.pixelWidth,
      width: mosaic.grid.width,
      height: mosaic.grid.height,
      originEasting: mosaic.grid.originX,
      originNorthing: mosaic.grid.originY,
      rowOrder: mosaic.grid.rowOrder,
      tiles: tileDiagnostics,
      placements: mosaic.placements,
      overlappingCellCount: mosaic.overlappingCellCount,
      unoccupiedCellCount: mosaic.unoccupiedCellCount,
    },
    provenance: {
      products: acquisition.manifest.products,
      attribution: LIDAR_ATTRIBUTION,
      modifications: [
        "OPR bare-earth DEM values were aggregated by exact 2x2 block means to the 1m MSHR grid",
        "height above ground was computed as MSHR minus aggregated OPR DEM",
        "OSM building footprints were transformed from UVA local coordinates through WGS84 longitude/latitude to EPSG:6346",
        "building interiors were eroded where enough samples remained and quantile statistics were computed without semantic roof classification",
        "tree records are confidence-scored canopy maximum candidates, not confirmed vegetation classifications",
      ],
    },
    buildings,
    treeCanopyCandidates: treeMatch.candidates,
    osmMatching: {
      maximumDistanceMeters: 8,
      inputOsmTreesInExpandedWindow: osmTrees.length,
      matchedOsmTreeCount: treeMatch.matchedOsmTreeIds.length,
      matchedOsmTreeIds: treeMatch.matchedOsmTreeIds,
      meanMatchDistanceMeters: treeMatch.meanMatchDistanceMeters,
    },
    validation,
  };

  parseLidarObjectMeasurementArtifact(artifact);
  await atomicWriteJson(options.outPath, artifact);

  console.log(`cache: total=${acquisition.totalBytes}B downloaded=${acquisition.downloadedBytes}B reused=${acquisition.reusedBytes}B manifest=${acquisition.manifestPath}`);
  console.log(
    `raster: ${mosaic.grid.width}x${mosaic.grid.height}@${mosaic.grid.pixelWidth}m tiles=${options.tiles.length} ` +
      `validBuildings=${validation.buildingCounts.measured} insufficient=${validation.buildingCounts["insufficient-data"]} ` +
      `outOfCoverage=${validation.buildingCounts["out-of-coverage"]}`,
  );
  console.log(
    `buildings: high=${validation.confidenceCounts.high} medium=${validation.confidenceCounts.medium} low=${validation.confidenceCounts.low} ` +
      `complex=${validation.confidenceCounts.complex}; trees: candidates=${treeMatch.candidates.length} high=${validation.treeConfidenceCounts.high} ` +
      `medium=${validation.treeConfidenceCounts.medium} low=${validation.treeConfidenceCounts.low} matchedOsm=${validation.matchedOsmTreeCount}`,
  );
  console.log(
    `rotunda: ${validation.rotunda.status} peak=${validation.rotunda.peakHeightMeters ?? "none"}m expected=${validation.rotunda.expectedBandMeters[0]}..${validation.rotunda.expectedBandMeters[1]}m`,
  );
  console.log(`wrote ${options.outPath}`);
  for (const warning of validation.warnings) console.warn(`warning: ${warning}`);
  if (validation.errors.length > 0) {
    for (const error of validation.errors) console.error(`validation error: ${error}`);
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
