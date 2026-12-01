# UVA Simulator performance comparison

- Status: regressed
- Generated: 2026-12-01T19:16:52.198Z
- Baseline: .artifacts/perf/baseline.json
- Candidate: .artifacts/perf/2026-12-01T19-15-54-175Z-compare.json

| Metric | Baseline | Candidate | Delta | Noise floor | Verdict |
| --- | ---: | ---: | ---: | ---: | --- |
| Median frame time | 33.3 ms | 200 ms | 500.6% | 1 ms | regression |
| P95 frame time | 50 ms | 216.7 ms | 333.4% | 2 ms | regression |
| Median FPS | 30.03 fps | 5 fps | -83.35% | 1 fps | regression |
| Long tasks | 2 | 144 | 7,100% | 1 | regression |
| Used JS heap | 4.36 MiB | 16.13 MiB | 269.94% | 512 KiB | regression |
| Startup time | 384.9 ms | 307.5 ms | -20.11% | 150 ms | unchanged |
| Encoded network bytes | 202.72 KiB | 912.34 KiB | 350.05% | 1 KiB | regression |
| Console errors | 0 | 1 | 1 | 0 | regression |

## Regressions

- Median frame time
- P95 frame time
- Median FPS
- Long tasks
- Used JS heap
- Encoded network bytes
- Console errors
