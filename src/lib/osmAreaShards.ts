/** Files per Land under `schools_osm_areas/`; NW (largest) stays at about 15 KB gzip per file. */
export const OSM_AREA_SHARD_COUNT = 64

/** File number for one OSM object. Pipeline (write) and app (read) must agree on it. */
export function osmAreaShard(osmId: string): number {
  return Number(osmId) % OSM_AREA_SHARD_COUNT
}
