import process from "node:process";
import { parseArgs, runPreflight, USAGE } from "./lib/release-preflight-core.mjs";

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(USAGE);
    return;
  }
  const result = await runPreflight(process.cwd(), options);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.exitCode = result.ok ? 0 : 1;
}

main().catch((error) => {
  const result = {
    schemaVersion: 1,
    ok: false,
    failures: ["internal-error"],
    checks: {
      "internal-error": {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      },
    },
  };
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.exitCode = 1;
});
