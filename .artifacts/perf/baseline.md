# UVA Simulator performance report

- Status: ok
- Mode: baseline
- Generated: 2026-12-01T21:26:59.372Z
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
| Long tasks | 304 |
| Long-task total | 26,445 ms |
| Used JS heap | 19.42 MiB |
| Startup time | 480.7 ms |
| Startup measurements | 5 |
| World parse time | 15.7 ms |
| First contentful paint | 2,828 ms |
| Encoded network bytes | 813.79 KiB |
| Network requests | 8 |
| Console errors | 1 |

## Viewpoint probes

| Probe | Camera hook | Median frame | P95 frame | Samples | Long tasks |
| --- | --- | ---: | ---: | ---: | ---: |
| Rotunda overview | setViewpoint | 83.4 ms | 100 ms | 45 | 120 |
| Lawn center | setViewpoint | 99.9 ms | 116.7 ms | 43 | 50 |
| West Grounds | setViewpoint | 100 ms | 116.6 ms | 41 | 50 |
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

