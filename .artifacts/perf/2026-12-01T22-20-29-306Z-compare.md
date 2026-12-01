# UVA Simulator performance report

- Status: ok
- Mode: compare
- Generated: 2026-12-01T22:20:29.306Z
- Target: http://127.0.0.1:4173
- Git: a9f1c7a4e0dc0e1a121b6bd0cf1323c9f373ca69 (dirty)
- Browser: chromium 159.0.8154.6

## Headline metrics

| Metric | Value |
| --- | ---: |
| Median FPS | 11.99 fps |
| Median frame time | 83.4 ms |
| P95 frame time | 116.6 ms |
| Frame samples | 193 |
| Long tasks | 265 |
| Long-task total | 23,492 ms |
| Used JS heap | 19.12 MiB |
| Startup time | 1,391.6 ms |
| Startup measurements | 5 |
| World parse time | 12.1 ms |
| First contentful paint | 104 ms |
| Encoded network bytes | 839.66 KiB |
| Network requests | 25 |
| Console errors | 0 |

## Viewpoint probes

| Probe | Camera hook | Median frame | P95 frame | Samples | Long tasks |
| --- | --- | ---: | ---: | ---: | ---: |
| Rotunda overview | setViewpoint | 99.9 ms | 116.7 ms | 43 | 89 |
| Lawn center | setViewpoint | 100 ms | 116.6 ms | 43 | 50 |
| West Grounds | setViewpoint | 100 ms | 116.7 ms | 39 | 47 |
| South Grounds | setViewpoint | 66.6 ms | 66.7 ms | 68 | 77 |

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
