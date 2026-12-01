# UVA Simulator performance comparison

- Status: mixed
- Generated: 2026-12-01T20:16:31.097Z
- Baseline: .artifacts/perf/baseline.json
- Candidate: .artifacts/perf/2026-12-01T20-15-44-199Z-compare.json

| Metric | Baseline | Candidate | Delta | Noise floor | Verdict |
| --- | ---: | ---: | ---: | ---: | --- |
| Median frame time | 200 ms | 83.3 ms | -58.35% | 1 ms | improvement |
| P95 frame time | 216.7 ms | 100.1 ms | -53.81% | 2 ms | improvement |
| Median FPS | 5 fps | 12 fps | 140.1% | 1 fps | improvement |
| Long tasks | 143 | 290 | 102.8% | 1 | regression |
| Used JS heap | 16.14 MiB | 19.41 MiB | 20.24% | 512 KiB | regression |
| Startup time | 281.5 ms | 371 ms | 31.79% | 150 ms | unchanged |
| Encoded network bytes | 912.34 KiB | 817.98 KiB | -10.34% | 1 KiB | improvement |
| Console errors | 1 | 6 | 500% | 0 | regression |

## Regressions

- Long tasks
- Used JS heap
- Console errors
