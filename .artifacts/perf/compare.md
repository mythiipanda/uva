# UVA Simulator performance comparison

- Status: mixed
- Generated: 2026-12-01T22:21:12.988Z
- Baseline: .artifacts/perf/baseline.json
- Candidate: .artifacts/perf/2026-12-01T22-20-29-306Z-compare.json

| Metric | Baseline | Candidate | Delta | Noise floor | Verdict |
| --- | ---: | ---: | ---: | ---: | --- |
| Median frame time | 83.3 ms | 83.4 ms | 0.12% | 1 ms | unchanged |
| P95 frame time | 100.1 ms | 116.6 ms | 16.48% | 2 ms | regression |
| Median FPS | 12 fps | 11.99 fps | -0.12% | 1 fps | unchanged |
| Long tasks | 304 | 265 | -12.83% | 1 | improvement |
| Used JS heap | 19.42 MiB | 19.12 MiB | -1.51% | 512 KiB | unchanged |
| Startup time | 480.7 ms | 1,391.6 ms | 189.49% | 150 ms | regression |
| Encoded network bytes | 813.79 KiB | 839.66 KiB | 3.18% | 1 KiB | unchanged |
| Console errors | 1 | 0 | -100% | 0 | improvement |

## Regressions

- P95 frame time
- Startup time
