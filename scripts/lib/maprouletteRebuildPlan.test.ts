import { describe, expect, it } from 'vitest'
import { checkExpectedWork, checkTaskCount, parseRebuildArgs } from './maprouletteRebuildPlan'
import type { UploadFeature } from './maprouletteTasksNdjson'

function feature(id: string, withWork: boolean): UploadFeature {
  return {
    type: 'Feature',
    id,
    geometry: { type: 'Point', coordinates: [0, 0] },
    properties: {},
    ...(withWork ? { cooperativeWork: { meta: { type: 1 } } } : {}),
  }
}

describe('parseRebuildArgs', () => {
  it('runs both hosted feeds without arguments', () => {
    expect(parseRebuildArgs([])).toEqual({
      ok: true,
      args: { dryRun: false, file: null, challenge: null },
    })
    expect(parseRebuildArgs(['--dry-run'])).toEqual({
      ok: true,
      args: { dryRun: true, file: null, challenge: null },
    })
  })

  it('refuses --file without --challenge', () => {
    for (const argv of [
      ['--file', 'a.json'],
      ['--file=a.json'],
      ['--dry-run', '--file', 'a.json'],
    ]) {
      expect(parseRebuildArgs(argv)).toMatchObject({
        ok: false,
        error: expect.stringContaining('--challenge'),
      })
    }
  })

  it('takes --file together with --challenge, in both spellings', () => {
    expect(parseRebuildArgs(['--file', 'a.json', '--challenge', 'creates'])).toEqual({
      ok: true,
      args: { dryRun: false, file: 'a.json', challenge: 'creates' },
    })
    expect(parseRebuildArgs(['--dry-run', '--challenge=tag-fix', '--file=b.json'])).toEqual({
      ok: true,
      args: { dryRun: true, file: 'b.json', challenge: 'tag-fix' },
    })
  })

  it('refuses --challenge without --file', () => {
    expect(parseRebuildArgs(['--challenge', 'creates']).ok).toBe(false)
  })

  it('refuses an unknown or missing challenge name', () => {
    expect(parseRebuildArgs(['--file', 'a.json', '--challenge', 'both']).ok).toBe(false)
    expect(parseRebuildArgs(['--file', 'a.json', '--challenge']).ok).toBe(false)
  })

  it('refuses a missing file path and unknown flags', () => {
    expect(parseRebuildArgs(['--file']).ok).toBe(false)
    expect(parseRebuildArgs(['--file=', '--challenge', 'creates']).ok).toBe(false)
    expect(parseRebuildArgs(['--nope']).ok).toBe(false)
  })
})

describe('checkExpectedWork', () => {
  it('lets Tag Fix features all carry work', () => {
    expect(checkExpectedWork('tag-fix', [feature('a', true), feature('b', true)])).toBeNull()
  })

  it('stops a Tag Fix upload where a feature has no work (a creates feed)', () => {
    expect(checkExpectedWork('tag-fix', [feature('a', false), feature('b', false)])).toContain(
      '2 of 2 have none',
    )
    expect(checkExpectedWork('tag-fix', [feature('a', true), feature('b', false)])).toContain(
      '1 of 2 have none',
    )
  })

  it('lets Creates features carry no work', () => {
    expect(checkExpectedWork('creates', [feature('a', false), feature('b', false)])).toBeNull()
  })

  it('stops a Creates upload where a feature has work (a tag-fix feed)', () => {
    expect(checkExpectedWork('creates', [feature('a', true), feature('b', false)])).toContain(
      '1 of 2 features have it',
    )
  })
})

describe('checkTaskCount', () => {
  it('accepts a feed as long as its meta taskCount', () => {
    expect(checkTaskCount(112, 112)).toBeNull()
  })

  it('rejects a shorter or longer feed', () => {
    expect(checkTaskCount(100, 112)).toContain('100 features')
    expect(checkTaskCount(100, 112)).toContain('taskCount=112')
    expect(checkTaskCount(113, 112)).not.toBeNull()
  })
})
