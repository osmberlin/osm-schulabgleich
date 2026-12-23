import { mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import type { Feature } from 'geojson'
import { osmAreaShard } from '../../src/lib/osmAreaShards'
import { writeJson } from './pipelineCommon'

/**
 * Write `schools_osm_areas/{shard}.json` for one Land. The detail page shows one outline,
 * so it loads one small file instead of all outlines of the Land.
 */
export async function writeOsmAreaShards(
  landDir: string,
  osmAreasByKey: Readonly<Record<string, Feature>>,
) {
  const shards = new Map<number, Record<string, Feature>>()
  for (const [key, area] of Object.entries(osmAreasByKey)) {
    const shard = osmAreaShard(key.slice(key.indexOf('/') + 1))
    const areas = shards.get(shard) ?? {}
    areas[key] = area
    shards.set(shard, areas)
  }

  const dir = path.join(landDir, 'schools_osm_areas')
  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true })
  for (const [shard, areas] of shards) {
    await writeJson(path.join(dir, `${shard}.json`), areas)
  }
}
