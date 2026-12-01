# UVA Simulator performance report

- Status: ok
- Mode: compare
- Generated: 2026-12-01T19:51:37.176Z
- Target: http://127.0.0.1:4174/
- Git: fa038a08f15bf982b6358ee822e056c23cdef2d4 (dirty)
- Browser: chromium 159.0.8154.6

## Headline metrics

| Metric | Value |
| --- | ---: |
| Median FPS | 7.5 fps |
| Median frame time | 133.3 ms |
| P95 frame time | 150.1 ms |
| Frame samples | 131 |
| Long tasks | 202 |
| Long-task total | 26,085 ms |
| Used JS heap | 23.29 MiB |
| Startup time | 259.1 ms |
| Startup measurements | 5 |
| World parse time | 27.6 ms |
| First contentful paint | 492 ms |
| Encoded network bytes | 1.14 MiB |
| Network requests | 8 |
| Console errors | 6 |

## Viewpoint probes

| Probe | Camera hook | Median frame | P95 frame | Samples | Long tasks |
| --- | --- | ---: | ---: | ---: | ---: |
| Rotunda overview | setViewpoint | 133.3 ms | 150 ms | 30 | 77 |
| Lawn center | setViewpoint | 133.3 ms | 150.1 ms | 29 | 36 |
| West Grounds | setViewpoint | 150 ms | 166.7 ms | 27 | 33 |
| South Grounds | setViewpoint | 83.4 ms | 100 ms | 45 | 54 |

## Renderer and hooks

- Renderer info: available (renderer info hook invalid; using WebGL instrumentation)
- Renderer source: webgl-instrumentation
- Draw calls: 268
- Triangles: 170,846
- Camera control: available
- Perf hook: available
- World info: available

## Validation

- Required fields: complete

## Console errors

- WebSocket connection to 'ws://127.0.0.1:4174/api/realtime' failed: Error during WebSocket handshake: Unexpected response code: 200
- WebSocket connection to 'ws://127.0.0.1:4174/api/realtime' failed: Error during WebSocket handshake: Unexpected response code: 200
- WebSocket connection to 'ws://127.0.0.1:4174/api/realtime' failed: Error during WebSocket handshake: Unexpected response code: 200
- WebSocket connection to 'ws://127.0.0.1:4174/api/realtime' failed: Error during WebSocket handshake: Unexpected response code: 200
- WebSocket connection to 'ws://127.0.0.1:4174/api/realtime' failed: Error during WebSocket handshake: Unexpected response code: 200
- WebSocket connection to 'ws://127.0.0.1:4174/api/realtime' failed: Error during WebSocket handshake: Unexpected response code: 200
