import path from "node:path";

export function routeProofUsage() {
  return [
    "Usage: npx tsx scripts/proof-route-sequence.mjs [options] <url> <out-dir>",
    "",
    "Options:",
    "  --mode=<focused|integration|release>       Capture tier; default integration.",
    "  --gpu-backend=<default|d3d11>              Chromium GPU backend; default d3d11.",
    "  --sequences=<id,id>                        Focused diagnostic sequence subset.",
    "  --frames=<all|key>                         Capture all frames or registered key frames; default all.",
    "  --with-control                             Include the normal control capture in focused mode.",
    "  --artifact-retention=<canonical|canonical-plus-review|all>",
    "                                             Canonical key/failure frames, review package, or all frames; default canonical.",
    "  --raw-out-dir=<dir>                        Optional raw full-size lossless frame output directory.",
    "  --parallelism=1                            Serial capture only in this implementation.",
    "  --help                                     Show this help.",
    "",
    "Examples:",
    "  npx tsx scripts/proof-route-sequence.mjs --mode=integration --gpu-backend=d3d11 --artifact-retention=canonical http://localhost:4444 .artifacts/verify-uva/route-proof-integration",
    "  npx tsx scripts/proof-route-sequence.mjs --mode=focused --gpu-backend=d3d11 --sequences=central-to-mccormick-residential-edge-v1 --frames=key http://localhost:4444 .artifacts/verify-uva/route-proof-focused",
    "  npx tsx scripts/proof-route-sequence.mjs http://localhost:4444 .artifacts/verify-uva/route-proof-legacy-compatible",
  ].join("\n");
}

function optionValue(argv, index, inlineValue, name) {
  if (inlineValue !== undefined) return { value: inlineValue, consumed: 0 };
  const next = argv[index + 1];
  if (next === undefined || next.startsWith("--")) throw new Error(`missing value for --${name}\n${routeProofUsage()}`);
  return { value: next, consumed: 1 };
}

export function parseRouteProofArgs(argv, cwd = process.cwd()) {
  const options = {
    mode: "integration",
    gpuBackend: "d3d11",
    sequences: null,
    frames: "all",
    withControl: false,
    artifactRetention: "canonical",
    rawOutDir: null,
    parallelism: 1,
    help: false,
    url: null,
    outDir: null,
  };
  const positional = [];
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (!argument.startsWith("--")) {
      positional.push(argument);
      continue;
    }
    const withoutPrefix = argument.slice(2);
    const equals = withoutPrefix.indexOf("=");
    const name = equals === -1 ? withoutPrefix : withoutPrefix.slice(0, equals);
    const inlineValue = equals === -1 ? undefined : withoutPrefix.slice(equals + 1);
    if (name === "help") {
      options.help = true;
      continue;
    }
    if (name === "with-control") {
      if (inlineValue === undefined || inlineValue === "true" || inlineValue === "1") options.withControl = true;
      else if (inlineValue === "false" || inlineValue === "0") options.withControl = false;
      else throw new Error(`with-control must be true or false, got ${inlineValue}`);
      continue;
    }
    const { value, consumed } = optionValue(argv, index, inlineValue, name);
    index += consumed;
    if (name === "mode") {
      if (!["focused", "integration", "release"].includes(value)) throw new Error(`mode must be focused, integration, or release, got ${value}`);
      options.mode = value;
    } else if (name === "gpu-backend") {
      if (!["default", "d3d11"].includes(value)) throw new Error(`gpu-backend must be default or d3d11, got ${value}`);
      options.gpuBackend = value;
    } else if (name === "sequences") {
      const sequences = value.split(",").map((item) => item.trim()).filter(Boolean);
      if (sequences.length === 0) throw new Error("sequences must name at least one sequence id");
      options.sequences = sequences;
    } else if (name === "frames") {
      if (!["all", "key"].includes(value)) throw new Error(`frames must be all or key, got ${value}`);
      options.frames = value;
    } else if (name === "artifact-retention") {
      if (!["canonical", "canonical-plus-review", "all"].includes(value)) throw new Error(`artifact-retention must be canonical, canonical-plus-review, or all, got ${value}`);
      options.artifactRetention = value;
    } else if (name === "raw-out-dir") {
      options.rawOutDir = path.resolve(cwd, value);
    } else if (name === "parallelism") {
      const parallelism = Number(value);
      if (!Number.isInteger(parallelism) || parallelism < 1) throw new Error(`parallelism must be a positive integer, got ${value}`);
      if (parallelism !== 1) throw new Error("parallelism greater than 1 is intentionally not enabled in this implementation; use --parallelism=1");
      options.parallelism = parallelism;
    } else {
      throw new Error(`unknown option --${name}\n${routeProofUsage()}`);
    }
  }
  if (!options.help) {
    if (positional.length !== 2) throw new Error(`expected <url> and <out-dir> positional arguments\n${routeProofUsage()}`);
    options.url = positional[0];
    options.outDir = path.resolve(cwd, positional[1]);
  }
  return options;
}
