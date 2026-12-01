# UVA Simulator performance report

- Status: ok
- Mode: compare
- Generated: 2026-12-01T22:47:25.488Z
- Target: http://127.0.0.1:4321
- Git: a589478b55bc0b472b8db3d3f800295482daa40d
- Browser: chromium 159.0.8154.6

## Headline metrics

| Metric | Value |
| --- | ---: |
| Median FPS | 10.01 fps |
| Median frame time | 99.9 ms |
| P95 frame time | 116.7 ms |
| Frame samples | 187 |
| Long tasks | 255 |
| Long-task total | 24,526 ms |
| Used JS heap | 19.19 MiB |
| Startup time | 477.9 ms |
| Startup measurements | 5 |
| World parse time | 20.1 ms |
| First contentful paint | 116 ms |
| Encoded network bytes | 841.73 KiB |
| Network requests | 25 |
| Console errors | 0 |

## Viewpoint probes

| Probe | Camera hook | Median frame | P95 frame | Samples | Long tasks |
| --- | --- | ---: | ---: | ---: | ---: |
| Rotunda overview | setViewpoint | 100 ms | 116.7 ms | 41 | 83 |
| Lawn center | setViewpoint | 100 ms | 116.7 ms | 41 | 47 |
| West Grounds | setViewpoint | 116.6 ms | 116.8 ms | 37 | 46 |
| South Grounds | setViewpoint | 66.6 ms | 66.7 ms | 68 | 78 |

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
