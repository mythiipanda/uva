# UVA Simulator performance report

- Status: ok
- Mode: compare
- Generated: 2026-12-01T22:16:47.242Z
- Target: http://127.0.0.1:4173
- Git: c80627fb0b0c3bdb8a38f5802bc8f47717b65418 (dirty)
- Browser: chromium 159.0.8154.6

## Headline metrics

| Metric | Value |
| --- | ---: |
| Median FPS | 12 fps |
| Median frame time | 83.3 ms |
| P95 frame time | 100.1 ms |
| Frame samples | 203 |
| Long tasks | 291 |
| Long-task total | 24,382 ms |
| Used JS heap | 19.41 MiB |
| Startup time | 379.2 ms |
| Startup measurements | 5 |
| World parse time | 17.4 ms |
| First contentful paint | 444 ms |
| Encoded network bytes | 816.25 KiB |
| Network requests | 8 |
| Console errors | 0 |

## Viewpoint probes

| Probe | Camera hook | Median frame | P95 frame | Samples | Long tasks |
| --- | --- | ---: | ---: | ---: | ---: |
| Rotunda overview | setViewpoint | 83.4 ms | 100.1 ms | 44 | 110 |
| Lawn center | setViewpoint | 99.9 ms | 100.1 ms | 44 | 51 |
| West Grounds | setViewpoint | 100 ms | 116.6 ms | 40 | 48 |
| South Grounds | setViewpoint | 50 ms | 66.7 ms | 75 | 81 |

## Renderer and hooks

- Renderer info: available (renderer info hook invalid; using WebGL instrumentation)
- Renderer source: webgl-instrumentation
- Draw calls: 129
- Triangles: 31,095
- Camera control: available
- Perf hook: available
- World info: available

## Validation

- Required fields: complete
