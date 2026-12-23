import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { Feature } from 'geojson'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { osmAreaShard } from '../../src/lib/osmAreaShards'

vi.mock('./pipelineCommon', async () => {
  const { writeFile } = await import('node:fs/promises')
  return { writeJson: (p: string, data: unknown) => writeFile(p, JSON.stringify(data)) }
})

const { writeOsmAreaShards } = await import('./writeOsmAreaShards')

const area = (id: string): Feature => ({
  type: 'Feature',
  id,
  properties: {},
  geometry: { type: 'Polygon', coordinates: [] },
})

describe('writeOsmAreaShards', () => {
  let dir = ''
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'osm-areas-'))
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('puts each outline into the file the app asks for', async () => {
    const areas = Object.fromEntries(
      ['way/4400330', 'relation/153764', 'way/64', 'relation/64', 'way/12345678901'].map((id) => [
        id,
        area(id),
      ]),
    )
    await writeOsmAreaShards(dir, areas)

    for (const [key, expected] of Object.entries(areas)) {
      const shard = osmAreaShard(key.split('/')[1] ?? '')
      const file = path.join(dir, 'schools_osm_areas', `${shard}.json`)
      expect(JSON.parse(await readFile(file, 'utf8'))[key]).toEqual(expected)
    }
  })

  it('removes files of an earlier run', async () => {
    await writeOsmAreaShards(dir, { 'way/1': area('way/1') })
    await writeOsmAreaShards(dir, { 'way/2': area('way/2') })
    expect(await readdir(path.join(dir, 'schools_osm_areas'))).toEqual(['2.json'])
  })
})
