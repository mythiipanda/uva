# UVA Simulator performance report

- Status: ok
- Mode: baseline
- Generated: 2026-12-01T22:40:31.831Z
- Target: http://127.0.0.1:4318
- Git: b4dcdba206076977b3f580775692979e30849300 (dirty)
- Browser: chromium 159.0.8154.6

## Headline metrics

| Metric | Value |
| --- | ---: |
| Median FPS | 10.01 fps |
| Median frame time | 99.9 ms |
| P95 frame time | 116.7 ms |
| Frame samples | 185 |
| Long tasks | 262 |
| Long-task total | 24,075 ms |
| Used JS heap | 19.27 MiB |
| Startup time | 1,265.7 ms |
| Startup measurements | 5 |
| World parse time | 12.5 ms |
| First contentful paint | 76 ms |
| Encoded network bytes | 839.66 KiB |
| Network requests | 25 |
| Console errors | 0 |

## Viewpoint probes

| Probe | Camera hook | Median frame | P95 frame | Samples | Long tasks |
| --- | --- | ---: | ---: | ---: | ---: |
| Rotunda overview | setViewpoint | 100 ms | 116.7 ms | 40 | 85 |
| Lawn center | setViewpoint | 100 ms | 116.7 ms | 41 | 48 |
| West Grounds | setViewpoint | 116.6 ms | 116.7 ms | 37 | 44 |
| South Grounds | setViewpoint | 66.6 ms | 66.8 ms | 67 | 81 |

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
