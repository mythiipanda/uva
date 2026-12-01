# UVA Simulator performance report

- Status: ok
- Mode: compare
- Generated: 2026-12-01T19:37:04.517Z
- Target: http://127.0.0.1:4173
- Git: 4bf44abf0a5038f0417523ad7517911b50aa6d73 (dirty)
- Browser: chromium 159.0.8154.6

## Headline metrics

| Metric | Value |
| --- | ---: |
| Median FPS | 8.57 fps |
| Median frame time | 116.7 ms |
| P95 frame time | 133.4 ms |
| Frame samples | 138 |
| Long tasks | 208 |
| Long-task total | 25,850 ms |
| Used JS heap | 15.82 MiB |
| Startup time | 426.1 ms |
| Startup measurements | 5 |
| World parse time | 38 ms |
| First contentful paint | 392 ms |
| Encoded network bytes | 912.88 KiB |
| Network requests | 4 |
| Console errors | 0 |

## Viewpoint probes

| Probe | Camera hook | Median frame | P95 frame | Samples | Long tasks |
| --- | --- | ---: | ---: | ---: | ---: |
| Rotunda overview | setViewpoint | 116.7 ms | 133.4 ms | 33 | 79 |
| Lawn center | setViewpoint | 116.7 ms | 133.4 ms | 34 | 41 |
| West Grounds | setViewpoint | 133.4 ms | 150 ms | 30 | 37 |
| South Grounds | setViewpoint | 100 ms | 100.1 ms | 41 | 49 |

## Renderer and hooks

- Renderer info: available (renderer info hook invalid; using WebGL instrumentation)
- Renderer source: webgl-instrumentation
- Draw calls: 106
- Triangles: 256,949
- Camera control: available
- Perf hook: available
- World info: available

## Validation

- Required fields: complete
