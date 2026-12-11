import { describe, expect, it, vi } from 'vitest'
import { schoolsMatchesDetailEnvelopeSchema } from '../../src/lib/schemas'
import {
  fetchHostedTaskCount,
  hostedMaprouletteMetaSchema,
  hostedMetaUrl,
} from './hostedMaprouletteMeta'

describe('schoolsMatchesDetailEnvelopeSchema', () => {
  it('accepts an object map and rejects arrays', () => {
    expect(schoolsMatchesDetailEnvelopeSchema.safeParse({ 'match-1': { key: 'x' } }).success).toBe(
      true,
    )
    expect(schoolsMatchesDetailEnvelopeSchema.safeParse([{ key: 'x' }]).success).toBe(false)
    expect(schoolsMatchesDetailEnvelopeSchema.safeParse(null).success).toBe(false)
  })
})

describe('hostedMaprouletteMetaSchema', () => {
  it('requires taskCount and generatedAt', () => {
    expect(
      hostedMaprouletteMetaSchema.safeParse({
        taskCount: 12,
        generatedAt: '2026-09-04T09:29:02.234Z',
      }).success,
    ).toBe(true)
    expect(hostedMaprouletteMetaSchema.safeParse({ generatedAt: 'x' }).success).toBe(false)
    expect(
      hostedMaprouletteMetaSchema.safeParse({ taskCount: '12', generatedAt: 'x' }).success,
    ).toBe(false)
  })
})

describe('hostedMetaUrl', () => {
  it('points at the sibling meta file', () => {
    expect(hostedMetaUrl('https://example.org/maproulette/school-creates.json')).toBe(
      'https://example.org/maproulette/school-creates.meta.json',
    )
  })
})

describe('fetchHostedTaskCount', () => {
  const feedUrl = 'https://example.org/maproulette/school-creates.json'

  it('reads taskCount from the sibling meta file', async () => {
    const fetchImpl = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () =>
      Response.json({ taskCount: 112, generatedAt: 'x' }),
    )
    await expect(
      fetchHostedTaskCount(feedUrl, { fetch: fetchImpl as unknown as typeof fetch }),
    ).resolves.toBe(112)
    expect(fetchImpl.mock.calls[0]![0]).toBe(
      'https://example.org/maproulette/school-creates.meta.json',
    )
    expect(fetchImpl.mock.calls[0]![1]?.signal).toBeInstanceOf(AbortSignal)
  })

  it('throws when the meta file is missing', async () => {
    const fetchImpl = vi.fn<() => Promise<Response>>(async () => new Response('', { status: 404 }))
    await expect(
      fetchHostedTaskCount(feedUrl, { fetch: fetchImpl as unknown as typeof fetch }),
    ).rejects.toThrow('HTTP 404')
  })

  it('throws when the meta file is not feed meta (SPA 404 page, wrong shape)', async () => {
    const html = vi.fn<() => Promise<Response>>(async () => new Response('<html>', { status: 200 }))
    await expect(
      fetchHostedTaskCount(feedUrl, { fetch: html as unknown as typeof fetch }),
    ).rejects.toThrow('not JSON')
    const wrong = vi.fn<() => Promise<Response>>(async () => Response.json({ generatedAt: 'x' }))
    await expect(
      fetchHostedTaskCount(feedUrl, { fetch: wrong as unknown as typeof fetch }),
    ).rejects.toThrow('not MapRoulette feed meta')
  })
})
