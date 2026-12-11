import { describe, expect, it } from 'vitest'
import {
  buildUploadFromFeed,
  parseFeedFeatures,
  toUploadFeature,
  validateUploadFeatures,
} from './maprouletteTasksNdjson'

const RS = String.fromCharCode(0x1e)

function feature(id: string, extra: Record<string, unknown> = {}) {
  return {
    type: 'Feature',
    id,
    properties: { id, task_markdown: `## ${id}` },
    geometry: { type: 'Point', coordinates: [13.4, 52.5] },
    ...extra,
  }
}

function fc(...features: unknown[]) {
  return { type: 'FeatureCollection', features }
}

function work(type = 1) {
  return { meta: { version: 2, type }, operations: [{ operationType: 'modifyElement', data: {} }] }
}

describe('parseFeedFeatures', () => {
  it('reads RS-delimited FeatureCollections (the published feed format)', () => {
    const text = `${RS}${JSON.stringify(fc(feature('a')))}\n${RS}${JSON.stringify(fc(feature('b')))}\n`
    expect(parseFeedFeatures(text).map((f) => (f as { id: string }).id)).toEqual(['a', 'b'])
  })

  it('reads one pretty-printed FeatureCollection', () => {
    const text = JSON.stringify(fc(feature('a'), feature('b')), null, 2)
    expect(parseFeedFeatures(text)).toHaveLength(2)
  })

  it('reads newline-delimited Features', () => {
    const text = `${JSON.stringify(feature('a'))}\n${JSON.stringify(feature('b'))}\n`
    expect(parseFeedFeatures(text)).toHaveLength(2)
  })

  it('moves the FeatureCollection cooperativeWork onto its feature', () => {
    const text = `${RS}${JSON.stringify({ ...fc(feature('a')), cooperativeWork: work() })}\n`
    const [parsed] = parseFeedFeatures(text) as { id: string; cooperativeWork: unknown }[]
    expect(parsed!.id).toBe('a')
    expect(parsed!.cooperativeWork).toEqual(work())
  })

  it('keeps a work that is already on the feature', () => {
    const own = work(2)
    const text = JSON.stringify({
      ...fc(feature('a', { cooperativeWork: own })),
      cooperativeWork: work(),
    })
    expect((parseFeedFeatures(text)[0] as { cooperativeWork: unknown }).cooperativeWork).toEqual(
      own,
    )
  })

  it('throws when one cooperativeWork sits on a FeatureCollection with several features', () => {
    const text = JSON.stringify({ ...fc(feature('a'), feature('b')), cooperativeWork: work() })
    expect(() => parseFeedFeatures(text)).toThrow(/cooperativeWork/)
  })

  it('throws on broken JSON', () => {
    expect(() => parseFeedFeatures(`${RS}{"type":`)).toThrow(/invalid JSON/)
  })

  it('returns nothing for an empty feed', () => {
    expect(parseFeedFeatures('')).toEqual([])
  })
})

describe('toUploadFeature', () => {
  it('keeps only type, id, geometry, properties', () => {
    const out = toUploadFeature(feature('a', { bbox: [1, 2, 3, 4], extra: true }))
    expect(Object.keys(out!).sort()).toEqual(['geometry', 'id', 'properties', 'type'])
  })

  it('takes the id from properties when the top level has none', () => {
    expect(toUploadFeature({ type: 'Feature', properties: { id: 'p' }, geometry: {} })?.id).toBe(
      'p',
    )
  })

  it('keeps cooperativeWork as a top-level member', () => {
    const out = toUploadFeature(feature('a', { cooperativeWork: work() }))
    expect(Object.keys(out!).sort()).toEqual([
      'cooperativeWork',
      'geometry',
      'id',
      'properties',
      'type',
    ])
  })

  it('returns null without any id', () => {
    expect(toUploadFeature({ type: 'Feature', properties: {}, geometry: {} })).toBeNull()
  })
})

describe('validateUploadFeatures', () => {
  it('accepts valid features', () => {
    expect(validateUploadFeatures([feature('a'), feature('b')])).toEqual([])
  })

  it('reports duplicate ids with the first line', () => {
    const issues = validateUploadFeatures([feature('a'), feature('a')])
    expect(issues).toEqual([{ line: 2, id: 'a', message: 'duplicate id (first on line 1)' }])
  })

  it('reports missing id, geometry and non-object properties', () => {
    const messages = validateUploadFeatures([
      { type: 'Feature', properties: {}, geometry: {} },
      { type: 'Feature', id: 'x', properties: {} },
      { type: 'Feature', id: 'y', geometry: {}, properties: 'no' },
    ]).map((i) => i.message)
    expect(messages).toEqual([
      'missing top-level id (string or integer)',
      'missing geometry',
      'properties must be an object',
    ])
  })

  it('reports too long ids and oversized properties', () => {
    const issues = validateUploadFeatures([
      feature('x'.repeat(256)),
      { ...feature('big'), properties: { blob: 'x'.repeat(65 * 1024) } },
    ])
    expect(issues.map((i) => i.message)).toEqual([
      'id must be 1-255 characters',
      expect.stringContaining('properties are'),
    ])
  })

  it('rejects a maproulette property and a mismatching @id', () => {
    const issues = validateUploadFeatures([
      { ...feature('a'), properties: { maproulette: {} } },
      { ...feature('way/1'), properties: { '@id': 'way/2' } },
    ])
    expect(issues.map((i) => i.message)).toEqual([
      'properties must not contain key "maproulette"',
      'properties.@id must match id way/1',
    ])
  })
})

describe('validateUploadFeatures: cooperativeWork and mr: keys', () => {
  it('accepts features that all have the same type of work', () => {
    expect(
      validateUploadFeatures([
        feature('a', { cooperativeWork: work(1) }),
        feature('b', { cooperativeWork: work(1) }),
      ]),
    ).toEqual([])
  })

  it('rejects a mix of features with and without work', () => {
    const issues = validateUploadFeatures([feature('a', { cooperativeWork: work() }), feature('b')])
    expect(issues).toEqual([
      { line: 2, id: 'b', message: 'missing cooperativeWork (other features have it)' },
    ])
  })

  it('rejects different types of work', () => {
    const issues = validateUploadFeatures([
      feature('a', { cooperativeWork: work(1) }),
      feature('b', { cooperativeWork: work(2) }),
    ])
    expect(issues.map((i) => i.message)).toEqual([
      'cooperativeWork type 2 differs from type 1 of other features',
    ])
  })

  it('rejects work without an integer meta.type or that is not an object', () => {
    const issues = validateUploadFeatures([
      feature('a', { cooperativeWork: { operations: [] } }),
      feature('b', { cooperativeWork: 'no' }),
    ])
    expect(issues.map((i) => i.message)).toEqual([
      'cooperativeWork.meta.type must be an integer',
      'cooperativeWork must be an object',
    ])
  })

  it('rejects unknown mr: property keys but accepts the known ones', () => {
    const issues = validateUploadFeatures([
      { ...feature('a'), properties: { 'mr:priority': 'high', 'mr:state': 'open' } },
      { ...feature('b'), properties: { 'mr:bogus': 1 } },
      { ...feature('c'), properties: { 'mr:priority': 'urgent' } },
    ])
    expect(issues.map((i) => i.message)).toEqual([
      'properties key "mr:bogus" is reserved by MapRoulette (unknown mr: key)',
      'properties.mr:priority must be "high", "medium" or "low"',
    ])
  })
})

describe('buildUploadFromFeed', () => {
  it('builds one Feature per line with a trailing newline', () => {
    const text = `${RS}${JSON.stringify(fc(feature('a')))}\n${RS}${JSON.stringify(fc(feature('b', { bbox: [0] })))}\n`
    const built = buildUploadFromFeed(text)
    expect(built.issues).toEqual([])
    expect(built.features).toHaveLength(2)
    const lines = built.ndjson.trimEnd().split('\n')
    expect(lines).toHaveLength(2)
    expect(built.ndjson.endsWith('\n')).toBe(true)
    const second = JSON.parse(lines[1]!)
    expect(Object.keys(second).sort()).toEqual(['geometry', 'id', 'properties', 'type'])
    expect(second.id).toBe('b')
  })

  it('uploads the Tag Fix feed with cooperativeWork on each Feature', () => {
    const record = (id: string) =>
      `${RS}${JSON.stringify({ ...fc(feature(id)), cooperativeWork: work() })}\n`
    const built = buildUploadFromFeed(record('node/1') + record('node/2'))
    expect(built.issues).toEqual([])
    for (const line of built.ndjson.trimEnd().split('\n')) {
      const parsed = JSON.parse(line)
      expect(Object.keys(parsed).sort()).toEqual([
        'cooperativeWork',
        'geometry',
        'id',
        'properties',
        'type',
      ])
      expect(parsed.cooperativeWork).toEqual(work())
    }
  })

  it('reports a feed where only some records have cooperativeWork', () => {
    const text =
      `${RS}${JSON.stringify({ ...fc(feature('a')), cooperativeWork: work() })}\n` +
      `${RS}${JSON.stringify(fc(feature('b')))}\n`
    const built = buildUploadFromFeed(text)
    expect(built.issues.map((i) => i.message)).toEqual([
      'missing cooperativeWork (other features have it)',
    ])
  })

  it('returns an empty body for an empty feed', () => {
    const built = buildUploadFromFeed('')
    expect(built.ndjson).toBe('')
    expect(built.features).toEqual([])
  })

  it('surfaces issues without dropping the features that were fine', () => {
    const built = buildUploadFromFeed(JSON.stringify(fc(feature('a'), feature('a'))))
    expect(built.issues).toHaveLength(1)
  })
})
