# UVA Simulator performance comparison

- Status: mixed
- Generated: 2026-12-01T19:52:15.011Z
- Baseline: .artifacts/perf/baseline.json
- Candidate: .artifacts/perf/2026-12-01T19-51-37-176Z-compare.json

| Metric | Baseline | Candidate | Delta | Noise floor | Verdict |
| --- | ---: | ---: | ---: | ---: | --- |
| Median frame time | 200 ms | 133.3 ms | -33.35% | 1 ms | improvement |
| P95 frame time | 216.7 ms | 150.1 ms | -30.73% | 2 ms | improvement |
| Median FPS | 5 fps | 7.5 fps | 50.04% | 1 fps | improvement |
| Long tasks | 143 | 202 | 41.26% | 1 | regression |
| Used JS heap | 16.14 MiB | 23.29 MiB | 44.28% | 512 KiB | regression |
| Startup time | 281.5 ms | 259.1 ms | -7.96% | 150 ms | unchanged |
| Encoded network bytes | 912.34 KiB | 1.14 MiB | 27.7% | 1 KiB | regression |
| Console errors | 1 | 6 | 500% | 0 | regression |

## Regressions

- Long tasks
- Used JS heap
- Encoded network bytes
- Console errors
