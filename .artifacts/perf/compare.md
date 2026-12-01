# UVA Simulator performance comparison

- Status: mixed
- Generated: 2026-12-01T20:30:13.698Z
- Baseline: .artifacts/perf/baseline.json
- Candidate: .artifacts/perf/2026-12-01T20-29-28-401Z-compare.json

| Metric | Baseline | Candidate | Delta | Noise floor | Verdict |
| --- | ---: | ---: | ---: | ---: | --- |
| Median frame time | 200 ms | 83.3 ms | -58.35% | 1 ms | improvement |
| P95 frame time | 216.7 ms | 100.1 ms | -53.81% | 2 ms | improvement |
| Median FPS | 5 fps | 12 fps | 140.1% | 1 fps | improvement |
| Long tasks | 143 | 287 | 100.7% | 1 | regression |
| Used JS heap | 16.14 MiB | 19.23 MiB | 19.13% | 512 KiB | regression |
| Startup time | 281.5 ms | 336.6 ms | 19.57% | 150 ms | unchanged |
| Encoded network bytes | 912.34 KiB | 813.78 KiB | -10.8% | 1 KiB | improvement |
| Console errors | 1 | 0 | -100% | 0 | improvement |

## Regressions

- Long tasks
- Used JS heap
