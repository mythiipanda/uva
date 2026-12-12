import { configDefaults, defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config.ts";

const heavySceneTestFiles = [
  "test/architecture-performance.test.ts",
  "test/hardscape-scene-cost.test.ts",
  "test/ohill-district.test.ts",
  "test/ohill-observatory.test.ts",
  "test/vegetation-scene-cost.test.ts",
];

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      // Many suites intentionally construct the full measured world rather
      // than a mocked fragment. Five seconds is Vitest's unit-test default,
      // not a correct budget for those integration scans when files run in
      // parallel on shared CI/development hardware; correctness assertions
      // and the heavy-scene serial split remain unchanged.
      testTimeout: 15000,
      projects: [
        {
          test: {
            name: "heavy-scene-serial",
            include: heavySceneTestFiles,
            fileParallelism: false,
            sequence: { groupOrder: 1 },
          },
        },
        {
          test: {
            name: "parallel",
            // Ignored proof/audit archives may carry copied source-test files
            // as evidence; they are not executable repository tests.
            exclude: [...configDefaults.exclude, "**/.artifacts/**", ...heavySceneTestFiles],
            sequence: { groupOrder: 2 },
          },
        },
      ],
    },
  }),
);
