# UVA Simulator performance report

- Status: ok
- Mode: compare
- Generated: 2026-12-01T20:29:28.401Z
- Target: http://127.0.0.1:4173
- Git: d1ad7c2055eb0a5d3e9b7aad398e659bf614800d
- Browser: chromium 159.0.8154.6

## Headline metrics

| Metric | Value |
| --- | ---: |
| Median FPS | 12 fps |
| Median frame time | 83.3 ms |
| P95 frame time | 100.1 ms |
| Frame samples | 205 |
| Long tasks | 287 |
| Long-task total | 23,845 ms |
| Used JS heap | 19.23 MiB |
| Startup time | 336.6 ms |
| Startup measurements | 5 |
| World parse time | 13.2 ms |
| First contentful paint | 396 ms |
| Encoded network bytes | 813.78 KiB |
| Network requests | 8 |
| Console errors | 0 |

## Viewpoint probes

| Probe | Camera hook | Median frame | P95 frame | Samples | Long tasks |
| --- | --- | ---: | ---: | ---: | ---: |
| Rotunda overview | setViewpoint | 83.4 ms | 100 ms | 46 | 115 |
| Lawn center | setViewpoint | 99.9 ms | 116.6 ms | 42 | 51 |
| West Grounds | setViewpoint | 100 ms | 116.6 ms | 40 | 48 |
| South Grounds | setViewpoint | 50 ms | 66.7 ms | 77 | 71 |

## Renderer and hooks

- Renderer info: available (renderer info hook invalid; using WebGL instrumentation)
- Renderer source: webgl-instrumentation
- Draw calls: 129
- Triangles: 30,927
- Camera control: available
- Perf hook: available
- World info: available

## Validation

- Required fields: complete
