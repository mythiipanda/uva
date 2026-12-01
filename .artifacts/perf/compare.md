# UVA Simulator performance comparison

- Status: mixed
- Generated: 2026-12-01T22:48:16.396Z
- Baseline: .artifacts/perf/baseline.json
- Candidate: .artifacts/perf/2026-12-01T22-47-25-488Z-compare.json

| Metric | Baseline | Candidate | Delta | Noise floor | Verdict |
| --- | ---: | ---: | ---: | ---: | --- |
| Median frame time | 83.3 ms | 99.9 ms | 19.93% | 1 ms | regression |
| P95 frame time | 100.1 ms | 116.7 ms | 16.58% | 2 ms | regression |
| Median FPS | 12 fps | 10.01 fps | -16.62% | 1 fps | regression |
| Long tasks | 304 | 255 | -16.12% | 1 | improvement |
| Used JS heap | 19.42 MiB | 19.19 MiB | -1.16% | 512 KiB | unchanged |
| Startup time | 480.7 ms | 477.9 ms | -0.58% | 150 ms | unchanged |
| Encoded network bytes | 813.79 KiB | 841.73 KiB | 3.43% | 1 KiB | unchanged |
| Console errors | 1 | 0 | -100% | 0 | improvement |

## Regressions

- Median frame time
- P95 frame time
- Median FPS
