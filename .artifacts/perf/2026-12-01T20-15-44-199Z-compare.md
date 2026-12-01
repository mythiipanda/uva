# UVA Simulator performance report

- Status: ok
- Mode: compare
- Generated: 2026-12-01T20:15:44.199Z
- Target: http://127.0.0.1:4173
- Git: ceb99418936149e3fecb16aa7671e69e8469ab7a (dirty)
- Browser: chromium 159.0.8154.6

## Headline metrics

| Metric | Value |
| --- | ---: |
| Median FPS | 12 fps |
| Median frame time | 83.3 ms |
| P95 frame time | 100.1 ms |
| Frame samples | 198 |
| Long tasks | 290 |
| Long-task total | 25,042 ms |
| Used JS heap | 19.41 MiB |
| Startup time | 371 ms |
| Startup measurements | 5 |
| World parse time | 15.6 ms |
| First contentful paint | 392 ms |
| Encoded network bytes | 817.98 KiB |
| Network requests | 8 |
| Console errors | 6 |

## Viewpoint probes

| Probe | Camera hook | Median frame | P95 frame | Samples | Long tasks |
| --- | --- | ---: | ---: | ---: | ---: |
| Rotunda overview | setViewpoint | 100 ms | 100 ms | 44 | 105 |
| Lawn center | setViewpoint | 100 ms | 100.1 ms | 43 | 53 |
| West Grounds | setViewpoint | 100 ms | 116.7 ms | 41 | 49 |
| South Grounds | setViewpoint | 50.1 ms | 66.7 ms | 70 | 81 |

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

## Console errors

- WebSocket connection to 'ws://127.0.0.1:4173/api/realtime' failed: Error during WebSocket handshake: Unexpected response code: 200
- WebSocket connection to 'ws://127.0.0.1:4173/api/realtime' failed: Error during WebSocket handshake: Unexpected response code: 200
- WebSocket connection to 'ws://127.0.0.1:4173/api/realtime' failed: Error during WebSocket handshake: Unexpected response code: 200
- WebSocket connection to 'ws://127.0.0.1:4173/api/realtime' failed: Error during WebSocket handshake: Unexpected response code: 200
- WebSocket connection to 'ws://127.0.0.1:4173/api/realtime' failed: Error during WebSocket handshake: Unexpected response code: 200
- WebSocket connection to 'ws://127.0.0.1:4173/api/realtime' failed: Error during WebSocket handshake: Unexpected response code: 200
