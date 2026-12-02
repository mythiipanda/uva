# UVA Simulator design contract

## Campus

University of Virginia, Charlottesville, Virginia. The walkable core is Central Grounds around the Lawn and Rotunda, extended to the Corner, Scott Stadium, John Paul Jones Arena, Observatory Hill, Davenport Field, the Memorial to Enslaved Laborers, Beta Bridge, Madison Bowl, Newcomb Hall, Shannon Library, the Fralin Museum, and McIntire Amphitheatre.

## User direction

The user's current bar, quoted verbatim:

- "doesnt feel real"
- "no random extra feature slop like wahoo stride on stride unless its real"
- "more detail should feel real"
- "make sure github is clean like the reference ones"
- "focus on quality taste design feel"

Reading: the game should feel like a believable, place-specific, 1:1 Grounds explorer rather than a feature checklist. Real geography, architecture, circulation, landscape, atmosphere and ambient student life come first. Invented progression systems and novelty mechanics are removed from the player-facing experience.

## Look and feel

Stylised realism at walking scale: clean low-poly forms, but grounded in measured footprints, real paths, real sightlines, Jeffersonian red brick, white trim, slate roofs, green lawns, mature trees, soft Blue Ridge atmosphere, warm daylight, and hue-preserving shade. It should feel calm, collegiate, walkable, and recognisably like UVA within the first seconds.

Palette starting points:

- brick: `#9c4a36` with darker base courses and subtle variation
- trim/columns: warm white `#efe8dc`
- slate roofs: `#4a5058`
- lawn: `#6f9a4a` with mowing bands and worn desire lines
- paths: warm concrete `#b9b2a4`
- asphalt: muted blue-grey `#4f555c`
- glass: desaturated deep blue-grey, never black
- accent: UVA orange `#e57200`, used sparingly

## Signature places requiring photo-informed landmark treatment

1. Rotunda
2. The Lawn, pavilions, colonnades, gardens and serpentine walls
3. Old Cabell Hall
4. Shannon Library
5. Beta Bridge / the Corner edge
6. Memorial to Enslaved Laborers
7. Scott Stadium
8. John Paul Jones Arena
9. Newcomb Hall and central student-life spine
10. Fralin Museum / arts precinct

## What the player does

Walk, run, jump, explore, use the map, discover real landmarks, repaint Beta Bridge, attend real recurring/environmental traditions, use chat/emotes in multiplayer when available, and experience time/season/weather as atmosphere. Movement must remain simple and believable. No invented grappling, gliding, secret-society progression, foam-saber combat, collectible hunts, timed medals, or branded filler mechanics.

## Realism priorities

1. Circulation: roads, sidewalks, paths, plazas, curbs and desire lines must be visible and hierarchical.
2. Architecture: buildings need solid exteriors, correct height/massing, front entrances, base courses, floor rhythms, windows with depth, cornices/eaves, rooflines, chimneys/vents where appropriate, and courtyard interiors.
3. Landscape: mature clustered trees, varied lawns, terrain/elevation where data supports it, gardens, walls, steps and-specific planting rather than evenly scattered decoration.
4. Atmosphere: one designed sun, hue-preserving shade, horizon-matched fog, aerial perspective, seasonal foliage, warm windows at night.
5. Detail density: model what reads at walking distance; do not paste noisy microdetail everywhere.

## Devices and performance

Desktop-first, playable on phones. Target roughly 60 fps on a modern laptop at high quality. Preserve chunked rendering, instancing and bounded draw calls. Visual changes must include before/after render statistics where practical.

## Data and attribution

OpenStreetMap data baked offline; visible credit to OpenStreetMap contributors. Photos are reference only and never shipped. Do not copy Stanford Simulator code, shaders, assets, data, logo, name or layout. Techniques may be adapted from the campus-simulator reference skill.

## Ship checklist additions

- Spawn view recognisable to a UVA student.
- Rotunda/Lawn view compared against real reference photos.
- No invisible blockers or noclippable ordinary building masses.
- Roads/sidewalks legible at player height and on the minimap.
- Zero console errors on production smoke.
- Repository free of tracked generated artifacts and worker scratch files.
