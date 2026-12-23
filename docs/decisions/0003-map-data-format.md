# 0003: Map data format

Decided: 2026-12-17 · Changed: 2026-12-23

## Question

Do PMTiles (built with manby, MapLibre Tiles) make the maps or the GitHub Action faster than GeoJSON?

## Options

All sizes are gzip transfer sizes for Nordrhein-Westfalen, the largest Land, from the live data of
2026-12-17. The trial archives were built with manby 0.2.10 and `--tile-format=mlt`.

### A: PMTiles for the points of the Land overview

About 115 to 130 KB of tiles, compared with 353 KB for `schools_matches_map.json`. The page still
needs every row in the browser for counts, the bbox filter and the search, so the tiles would come on
top.

### B: PMTiles for the OSM outlines

About 10 to 20 KB (estimate) instead of 892 KB. But tiles cut outlines at tile edges and round
coordinates, while the detail page needs one complete outline, also for the map bounds. It would also
need the `pmtiles` package plus a patch for MLT.

### C: Outlines as GeoJSON, split into 64 files per Land by OSM id

14 KB median, 18 KB at most, with unchanged geometry and no new dependency. All 31,205 outlines are
identical to the single file (local data, 2026-12-23).

### D: One outline file per Land (dropped 2026-12-23)

892 KB to show a single outline.

## Decision

C for the outlines, GeoJSON as before for everything else. No PMTiles.

## Reason

C saves nearly as much as B with a few lines of code. A visitor would have to open about 60 schools of
one Land before the small files add up to the old download. The map now waits for the outline (one small
request), so it always frames the whole campus. PMTiles would not speed up the Action:
its time goes into the Overpass download and the matching.

## Revisit if

The overview stops needing all rows in the browser, or a map has to show the outlines of many schools
at once.

## Affects

`src/lib/osmAreaShards.ts`, `scripts/lib/writeOsmAreaShards.ts`, `src/lib/stateDatasetQueries.ts`.

## History

- 2026-12-23: Split the outlines (C) and dropped the single file (D).
