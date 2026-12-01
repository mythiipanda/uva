# UVA Simulator performance comparison

- Status: mixed
- Generated: 2026-12-01T20:04:30.022Z
- Baseline: .artifacts/perf/baseline.json
- Candidate: .artifacts/perf/2026-12-01T20-03-42-073Z-compare.json

| Metric | Baseline | Candidate | Delta | Noise floor | Verdict |
| --- | ---: | ---: | ---: | ---: | --- |
| Median frame time | 200 ms | 83.3 ms | -58.35% | 1 ms | improvement |
| P95 frame time | 216.7 ms | 100.1 ms | -53.81% | 2 ms | improvement |
| Median FPS | 5 fps | 12 fps | 140.1% | 1 fps | improvement |
| Long tasks | 143 | 292 | 104.2% | 1 | regression |
| Used JS heap | 16.14 MiB | 21.55 MiB | 33.47% | 512 KiB | regression |
| Startup time | 281.5 ms | 466.6 ms | 65.75% | 150 ms | regression |
| Encoded network bytes | 912.34 KiB | 1.14 MiB | 27.82% | 1 KiB | regression |
| Console errors | 1 | 6 | 500% | 0 | regression |

## Regressions

- Long tasks
- Used JS heap
- Startup time
- Encoded network bytes
- Console errors
