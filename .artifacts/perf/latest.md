# UVA Simulator performance report

- Status: ok
- Mode: compare
- Generated: 2026-12-01T20:03:42.073Z
- Target: http://127.0.0.1:4173
- Git: d69b2260e0c4c809ef6f9ccf5b0e6842d6d03bf0 (dirty)
- Browser: chromium 159.0.8154.6

## Headline metrics

| Metric | Value |
| --- | ---: |
| Median FPS | 12 fps |
| Median frame time | 83.3 ms |
| P95 frame time | 100.1 ms |
| Frame samples | 204 |
| Long tasks | 292 |
| Long-task total | 25,013 ms |
| Used JS heap | 21.55 MiB |
| Startup time | 466.6 ms |
| Startup measurements | 5 |
| World parse time | 28.6 ms |
| First contentful paint | 608 ms |
| Encoded network bytes | 1.14 MiB |
| Network requests | 8 |
| Console errors | 6 |

## Viewpoint probes

| Probe | Camera hook | Median frame | P95 frame | Samples | Long tasks |
| --- | --- | ---: | ---: | ---: | ---: |
| Rotunda overview | setViewpoint | 99.9 ms | 100.1 ms | 44 | 104 |
| Lawn center | setViewpoint | 83.4 ms | 100 ms | 46 | 54 |
| West Grounds | setViewpoint | 100 ms | 100.1 ms | 42 | 50 |
| South Grounds | setViewpoint | 50 ms | 66.7 ms | 72 | 82 |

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
