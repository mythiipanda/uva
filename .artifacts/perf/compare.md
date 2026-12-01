# UVA Simulator performance comparison

- Status: mixed
- Generated: 2026-12-01T19:35:29.227Z
- Baseline: .artifacts/perf/baseline.json
- Candidate: .artifacts/perf/2026-12-01T19-33-57-233Z-compare.json

| Metric | Baseline | Candidate | Delta | Noise floor | Verdict |
| --- | ---: | ---: | ---: | ---: | --- |
| Median frame time | 200 ms | 116.7 ms | -41.65% | 1 ms | improvement |
| P95 frame time | 216.7 ms | 149.9 ms | -30.83% | 2 ms | improvement |
| Median FPS | 5 fps | 8.57 fps | 71.38% | 1 fps | improvement |
| Long tasks | 143 | 211 | 47.55% | 1 | regression |
| Used JS heap | 16.14 MiB | 15.83 MiB | -1.91% | 512 KiB | unchanged |
| Startup time | 281.5 ms | 412 ms | 46.36% | 150 ms | unchanged |
| Encoded network bytes | 912.34 KiB | 912.88 KiB | 0.06% | 1 KiB | unchanged |
| Console errors | 1 | 0 | -100% | 0 | improvement |

## Regressions

- Long tasks
