export {};

const runningUnderVitest = process.env.VITEST === "true";

if (runningUnderVitest) {
  const [{ describe, expect, it }, { spawn }, { existsSync }, pathModule] = await Promise.all([
    import("vitest"),
    import("node:child_process"),
    import("node:fs"),
    import("node:path"),
  ]);

  function runCli(args: string[]): Promise<{ code: number | null; stderr: string; stdout: string }> {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, args, { cwd: process.cwd() });
      let stderr = "";
      let stdout = "";
      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString();
      });
      child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString();
      });
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, stderr, stdout }));
    });
  }

  function tsxCliPath(): string {
    const candidate = pathModule.join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs");
    if (!existsSync(candidate)) throw new Error("tsx cli is unavailable; run npm ci");
    return candidate;
  }

  describe("performance harness CLI scaffold", () => {
    it("fails clearly when compare mode is incomplete", async () => {
      const result = await runCli(["scripts/perf-report.mjs", "compare"]);

      expect(result.code).not.toBe(0);
      expect(result.stderr).toContain("compare requires --baseline, --candidate, --output, and --json");
    });

    it("rejects an invalid --quality value before building", async () => {
      const result = await runCli([tsxCliPath(), "scripts/perf-harness.ts", "--quality=ultra"]);

      expect(result.code).not.toBe(0);
      expect(result.stderr).toContain("quality must be auto or high");
    }, 30000);

    it("rejects an invalid --headless value before building", async () => {
      const result = await runCli([tsxCliPath(), "scripts/perf-harness.ts", "--headless=maybe"]);

      expect(result.code).not.toBe(0);
      expect(result.stderr).toContain("headless must be true or false");
    }, 30000);

    it("rejects an invalid --gpu-backend value before building", async () => {
      const result = await runCli([tsxCliPath(), "scripts/perf-harness.ts", "--gpu-backend=vulkan"]);

      expect(result.code).not.toBe(0);
      expect(result.stderr).toContain("gpu-backend must be default, d3d11, nvidia-egl, or nvidia-vulkan");
    }, 30000);

    it("propagates the GPU backend into the browser probe invocation", async () => {
      const { browserProbeArguments } = await import("../../scripts/perf-harness");
      const args = browserProbeArguments(process.cwd(), "http://127.0.0.1:4173", ".artifacts/perf/.probe-test.tmp", {
        warmupMs: 2500,
        sampleMs: 1800,
        settleMs: 350,
        movementMs: 6000,
        quality: "auto",
        headless: true,
        gpuBackend: "d3d11",
      });

      expect(args).toContain("--gpu-backend=d3d11");
      expect(args).toContain("--headless=true");
    });

    it("rejects a nonpositive --movement-ms value before building", async () => {
      const result = await runCli([tsxCliPath(), "scripts/perf-harness.ts", "--movement-ms=0"]);

      expect(result.code).not.toBe(0);
      expect(result.stderr).toContain("movement-ms");
    }, 30000);

    it("browser probe rejects an invalid --quality value", async () => {
      const result = await runCli(["scripts/browser-perf-probe.mjs", "--url=http://127.0.0.1:1", "--out=.artifacts/perf/unused.json", "--quality=ultra"]);

      expect(result.code).not.toBe(0);
      expect(result.stderr).toContain("quality");
    }, 30000);

    it("browser probe rejects an invalid --gpu-backend value", async () => {
      const result = await runCli(["scripts/browser-perf-probe.mjs", "--url=http://127.0.0.1:1", "--out=.artifacts/perf/unused.json", "--gpu-backend=opengl"]);

      expect(result.code).not.toBe(0);
      expect(result.stderr).toContain("gpu-backend must be default, d3d11, nvidia-egl, or nvidia-vulkan");
    }, 30000);
  });
} else {
  const { expect, test } = await import("@playwright/test");

  test.describe("performance smoke scaffold", () => {
    test("captures real frame timings from the running app", async ({ page }) => {
      const consoleErrors: string[] = [];
      page.on("console", (message) => {
        if (message.type() === "error") consoleErrors.push(message.text());
      });
      page.on("pageerror", (error) => consoleErrors.push(error.message));

      await page.goto("/");
      await expect(page.locator("canvas").first()).toBeAttached();

      const sample = await page.evaluate(async (durationMs) => {
        return await new Promise<{ samples: number[]; elapsedMs: number }>((resolve) => {
          const samples: number[] = [];
          const startedAt = performance.now();
          let previous = 0;
          let finished = false;
          const finish = (): void => {
            if (finished) return;
            finished = true;
            resolve({ samples, elapsedMs: performance.now() - startedAt });
          };
          const tick = (now: number): void => {
            if (finished) return;
            if (previous > 0) samples.push(now - previous);
            previous = now;
            if (now - startedAt >= durationMs) finish();
            else requestAnimationFrame(tick);
          };
          setTimeout(finish, durationMs + 1000);
          requestAnimationFrame(tick);
        });
      }, 500);

      expect(sample.samples.length).toBeGreaterThan(5);
      expect(Math.min(...sample.samples)).toBeGreaterThan(0);
      expect(sample.elapsedMs).toBeGreaterThanOrEqual(500);
      expect(consoleErrors).toEqual([]);
    });
  });
}
