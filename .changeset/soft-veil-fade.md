---
"@shiftbloom-studio/webgl-voronoi3d": patch
---

The canopy no longer jumps in colour when it starts to fade. Moving the depth dial off 0, or opening and closing the lens, used to turn the crowns translucent in a single frame: their undersides and back walls showed through the tops and covered the leaves, so the whole canopy went grey at once. A depth-only pass now draws first, so only the nearest surface blends, and the fade starts exactly at the solid look. Opening and closing the lens also fades the shadows of the other regions and the dimming of their leaves, and the closed lens's crown fades out with the veil instead of going at once. Layout and guarantees are unchanged.
