# UVA Simulator performance report

- Status: ok
- Mode: compare
- Generated: 2026-12-01T22:44:19.323Z
- Target: http://127.0.0.1:4318
- Git: b4dcdba206076977b3f580775692979e30849300 (dirty)
- Browser: chromium 159.0.8154.6

## Headline metrics

| Metric | Value |
| --- | ---: |
| Median FPS | 11.99 fps |
| Median frame time | 83.4 ms |
| P95 frame time | 116.6 ms |
| Frame samples | 194 |
| Long tasks | 266 |
| Long-task total | 22,905 ms |
| Used JS heap | 19.14 MiB |
| Startup time | 318.5 ms |
| Startup measurements | 5 |
| World parse time | 12.8 ms |
| First contentful paint | 56 ms |
| Encoded network bytes | 839.77 KiB |
| Network requests | 25 |
| Console errors | 0 |

## Viewpoint probes

| Probe | Camera hook | Median frame | P95 frame | Samples | Long tasks |
| --- | --- | ---: | ---: | ---: | ---: |
| Rotunda overview | setViewpoint | 99.9 ms | 116.6 ms | 42 | 87 |
| Lawn center | setViewpoint | 100 ms | 116.6 ms | 42 | 48 |
| West Grounds | setViewpoint | 100 ms | 116.7 ms | 39 | 48 |
| South Grounds | setViewpoint | 50.1 ms | 66.7 ms | 71 | 81 |

## Renderer and hooks

- Renderer info: available (renderer info hook invalid; using WebGL instrumentation)
- Renderer source: webgl-instrumentation
- Draw calls: 139
- Triangles: 33,087
- Camera control: available
- Perf hook: available
- World info: available

## Validation

- Required fields: complete
