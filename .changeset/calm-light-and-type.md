---
"@shiftbloom-studio/webgl-voronoi3d": minor
---

A clearer default look. The sun is stronger and the sky light weaker, and crowns, tufts and buildings cast soft shadows onto the ground. The theme gets `light` (sky and sun colours and strengths, and `shadow`, the darkness of the shadow on the ground; 0 turns cast shadows off), plus optional `roof` and `wall` colours for buildings; `ThemeInput` takes every key partially. A long title breaks once onto two lines, at the hyphen or space nearest its middle, so its heart can be smaller and the room goes to the leaves; titles default to 16 px and captions to 11 px. A caption may hold a second line (`\n`), and `RegionInput.captionColors` colours its `●` marks in order, for counts by state. A leaf with a `rank` grows with it, from about two thirds of the size for the least important to full size for the top third; leaves without a rank keep their size.
