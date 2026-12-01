# UVA Simulator performance report

- Status: ok
- Mode: compare
- Generated: 2026-12-01T21:34:59.031Z
- Target: http://127.0.0.1:4173
- Git: c80627fb0b0c3bdb8a38f5802bc8f47717b65418 (dirty)
- Browser: chromium 159.0.8154.6

## Headline metrics

| Metric | Value |
| --- | ---: |
| Median FPS | 12 fps |
| Median frame time | 83.3 ms |
| P95 frame time | 100.1 ms |
| Frame samples | 201 |
| Long tasks | 312 |
| Long-task total | 31,339 ms |
| Used JS heap | 19.61 MiB |
| Startup time | 464.4 ms |
| Startup measurements | 5 |
| World parse time | 18.2 ms |
| First contentful paint | 196 ms |
| Encoded network bytes | 829.04 KiB |
| Network requests | 23 |
| Console errors | 1 |

## Viewpoint probes

| Probe | Camera hook | Median frame | P95 frame | Samples | Long tasks |
| --- | --- | ---: | ---: | ---: | ---: |
| Rotunda overview | setViewpoint | 83.4 ms | 100 ms | 45 | 127 |
| Lawn center | setViewpoint | 83.4 ms | 100.1 ms | 44 | 51 |
| West Grounds | setViewpoint | 100 ms | 100.1 ms | 41 | 51 |
| South Grounds | setViewpoint | 50 ms | 66.7 ms | 71 | 81 |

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

- Enter Grounds click failed: locator.click: Timeout 2000ms exceeded.
Call log:
[2m  - waiting for getByRole('button', { name: /enter grounds/i }).first()[22m
[2m    - locator resolved to <button tabindex="0" type="button" class="inline-flex items-center justify-center select-none transition-colors disabled:pointer-events-none disabled:opacity-50 gap-2 h-13 rounded-full bg-uva-orange px-9 text-sm font-black uppercase tracking-[0.2em] text-uva-navy shadow-[0_18px_50px_-14px_rgb(229_114_0/0.55)] hover:bg-uva-flame focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-parchment">Enter Grounds</button>[22m
[2m  - attempting click action[22m
[2m    - waiting for element to be visible, enabled and stable[22m
[2m    - element is visible, enabled and stable[22m
[2m    - scrolling into view if needed[22m
[2m    - done scrolling[22m
[2m    - performing click action[22m

