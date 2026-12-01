# UVA Simulator performance report

- Status: ok
- Mode: compare
- Generated: 2026-12-01T19:33:57.233Z
- Target: http://127.0.0.1:4173
- Git: ef562acb843b90e0c7d91a641fbb2e1e1661a103 (dirty)
- Browser: chromium 159.0.8154.6

## Headline metrics

| Metric | Value |
| --- | ---: |
| Median FPS | 8.57 fps |
| Median frame time | 116.7 ms |
| P95 frame time | 149.9 ms |
| Frame samples | 136 |
| Long tasks | 211 |
| Long-task total | 26,376 ms |
| Used JS heap | 15.83 MiB |
| Startup time | 412 ms |
| Startup measurements | 5 |
| World parse time | 31.2 ms |
| First contentful paint | 480 ms |
| Encoded network bytes | 912.88 KiB |
| Network requests | 4 |
| Console errors | 0 |

## Viewpoint probes

| Probe | Camera hook | Median frame | P95 frame | Samples | Long tasks |
| --- | --- | ---: | ---: | ---: | ---: |
| Rotunda overview | setViewpoint | 116.7 ms | 133.4 ms | 33 | 80 |
| Lawn center | setViewpoint | 116.7 ms | 133.4 ms | 33 | 42 |
| West Grounds | setViewpoint | 133.3 ms | 150 ms | 30 | 38 |
| South Grounds | setViewpoint | 100 ms | 116.7 ms | 40 | 49 |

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
