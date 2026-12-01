import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

interface PerfReport {
  schemaVersion: 1;
  status: "harness-placeholder";
  generatedAt: string;
  metrics: Record<string, number>;
}

async function main(): Promise<void> {
  const report: PerfReport = {
    schemaVersion: 1,
    status: "harness-placeholder",
    generatedAt: new Date().toISOString(),
    metrics: {},
  };
  const out = path.join(process.cwd(), ".artifacts", "perf", "latest.json");
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`perf harness placeholder written to ${out}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
