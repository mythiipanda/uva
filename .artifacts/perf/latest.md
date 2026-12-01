# UVA Simulator performance report

- Status: ok
- Mode: baseline
- Generated: 2026-12-01T19:17:05.378Z
- Target: http://127.0.0.1:4173
- Git: 0ae5fe987aa3e8cdb044d5083ae3508b191f9090 (dirty)
- Browser: chromium 159.0.8154.6

## Headline metrics

| Metric | Value |
| --- | ---: |
| Median FPS | 5 fps |
| Median frame time | 200 ms |
| P95 frame time | 216.7 ms |
| Frame samples | 86 |
| Long tasks | 143 |
| Long-task total | 28,816 ms |
| Used JS heap | 16.14 MiB |
| Startup time | 281.5 ms |
| Startup measurements | 5 |
| World parse time | 31.2 ms |
| First contentful paint | 320 ms |
| Encoded network bytes | 912.34 KiB |
| Network requests | 4 |
| Console errors | 1 |

## Viewpoint probes

| Probe | Camera hook | Median frame | P95 frame | Samples | Long tasks |
| --- | --- | ---: | ---: | ---: | ---: |
| Rotunda overview | setViewpoint | 200 ms | 200 ms | 20 | 56 |
| Lawn center | setViewpoint | 200 ms | 200.1 ms | 21 | 28 |
| West Grounds | setViewpoint | 216.6 ms | 233.4 ms | 19 | 25 |
| South Grounds | setViewpoint | 166.6 ms | 166.7 ms | 26 | 32 |

## Renderer and hooks

- Renderer info: available (renderer info hook invalid; using WebGL instrumentation)
- Renderer source: webgl-instrumentation
- Draw calls: 228
- Triangles: 520,951
- Camera control: available
- Perf hook: available
- World info: available

## Validation

- Required fields: complete

## Console errors

- Enter Grounds click failed: locator.click: Timeout 2000ms exceeded.
Call log:
[2m  - waiting for getByRole('button', { name: /enter grounds/i }).first()[22m
[2m    - locator resolved to <button type="button" class="rounded-full bg-uva-orange px-7 py-4 text-sm font-black uppercase tracking-[0.18em] text-uva-blue shadow-lg shadow-uva-orange/25 transition hover:-translate-y-0.5 hover:bg-[#ff8a12] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">Enter Grounds</button>[22m
[2m  - attempting click action[22m
[2m    - waiting for element to be visible, enabled and stable[22m
[2m    - element is visible, enabled and stable[22m
[2m    - scrolling into view if needed[22m
[2m    - done scrolling[22m
[2m    - performing click action[22m
[2m    - click action done[22m
[2m    - waiting for scheduled navigations to finish[22m

