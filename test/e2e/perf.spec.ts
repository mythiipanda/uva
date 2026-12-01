export {};

const runningUnderVitest = process.env.VITEST === "true";

if (runningUnderVitest) {
  const [{ describe, expect, it }, { spawn }] = await Promise.all([import("vitest"), import("node:child_process")]);

  describe("performance harness CLI scaffold", () => {
    it("fails clearly when compare mode is incomplete", async () => {
      const result = await new Promise<{ code: number | null; stderr: string }>((resolve, reject) => {
        const child = spawn(process.execPath, ["scripts/perf-report.mjs", "compare"], { cwd: process.cwd() });
        let stderr = "";
        child.stderr.on("data", (chunk: Buffer) => {
          stderr += chunk.toString();
        });
        child.on("error", reject);
        child.on("close", (code) => resolve({ code, stderr }));
      });

      expect(result.code).not.toBe(0);
      expect(result.stderr).toContain("compare requires --baseline, --candidate, --output, and --json");
    });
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
