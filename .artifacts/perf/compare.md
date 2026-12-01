# UVA Simulator performance comparison

- Status: mixed
- Generated: 2026-12-01T19:37:53.972Z
- Baseline: .artifacts/perf/baseline.json
- Candidate: .artifacts/perf/2026-12-01T19-37-04-517Z-compare.json

| Metric | Baseline | Candidate | Delta | Noise floor | Verdict |
| --- | ---: | ---: | ---: | ---: | --- |
| Median frame time | 200 ms | 116.7 ms | -41.65% | 1 ms | improvement |
| P95 frame time | 216.7 ms | 133.4 ms | -38.44% | 2 ms | improvement |
| Median FPS | 5 fps | 8.57 fps | 71.38% | 1 fps | improvement |
| Long tasks | 143 | 208 | 45.45% | 1 | regression |
| Used JS heap | 16.14 MiB | 15.82 MiB | -2% | 512 KiB | unchanged |
| Startup time | 281.5 ms | 426.1 ms | 51.37% | 150 ms | unchanged |
| Encoded network bytes | 912.34 KiB | 912.88 KiB | 0.06% | 1 KiB | unchanged |
| Console errors | 1 | 0 | -100% | 0 | improvement |

## Regressions

- Long tasks
