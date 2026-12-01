# UVA Simulator performance comparison

- Status: improved
- Generated: 2026-12-01T22:45:00.965Z
- Baseline: .artifacts/perf/before.json
- Candidate: .artifacts/perf/2026-12-01T22-44-19-323Z-compare.json

| Metric | Baseline | Candidate | Delta | Noise floor | Verdict |
| --- | ---: | ---: | ---: | ---: | --- |
| Median frame time | 99.9 ms | 83.4 ms | -16.52% | 1 ms | improvement |
| P95 frame time | 116.7 ms | 116.6 ms | -0.09% | 2 ms | unchanged |
| Median FPS | 10.01 fps | 11.99 fps | 19.78% | 1 fps | improvement |
| Long tasks | 262 | 266 | 1.53% | 1 | unchanged |
| Used JS heap | 19.27 MiB | 19.14 MiB | -0.7% | 512 KiB | unchanged |
| Startup time | 1,265.7 ms | 318.5 ms | -74.84% | 150 ms | improvement |
| Encoded network bytes | 839.66 KiB | 839.77 KiB | 0.01% | 1 KiB | unchanged |
| Console errors | 0 | 0 | 0% | 0 | unchanged |
