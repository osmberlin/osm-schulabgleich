import { gunzipSync } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import {
  classifyUploadHttp,
  describeProblem,
  parseRetryAfterMs,
  parseUploadSummary,
  retryWaitMs,
  uploadChallengeTasks,
  type UploadDeps,
} from './maprouletteUpload'

const SUMMARY = { created: 3, updated: 2, unchanged: 10, reopened: 1, closed: 4, open_tasks: 16 }

function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

function problem(
  status: number,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
) {
  return new Response(JSON.stringify({ type: 'about:blank', status, ...body }), {
    status,
    headers: { 'content-type': 'application/problem+json', ...headers },
  })
}

function html502(): Response {
  return new Response('<title>maproulette.org | 502: Bad gateway</title>', { status: 502 })
}

function silentDeps(fetchImpl: UploadDeps['fetch'] | ReturnType<typeof vi.fn>): UploadDeps {
  return {
    fetch: fetchImpl as UploadDeps['fetch'],
    sleep: vi.fn<(ms: number) => Promise<void>>(async () => undefined),
    log: {
      info: vi.fn<(...args: unknown[]) => void>(),
      error: vi.fn<(...args: unknown[]) => void>(),
    },
  }
}

const NDJSON = '{"type":"Feature","id":"a","geometry":null,"properties":{}}\n'

describe('classifyUploadHttp', () => {
  it('accepts 2xx', () => {
    expect(classifyUploadHttp(200)).toBe('accepted')
  })

  it('treats 409 as an archived challenge', () => {
    expect(classifyUploadHttp(409)).toBe('archived')
  })

  it('retries timeouts, gateway errors and busy', () => {
    expect(classifyUploadHttp(408)).toBe('retryable')
    expect(classifyUploadHttp(502)).toBe('retryable')
    expect(classifyUploadHttp(503)).toBe('retryable')
    expect(classifyUploadHttp(504)).toBe('retryable')
  })

  it('fails everything else', () => {
    for (const status of [400, 401, 403, 404, 413, 415, 422, 429]) {
      expect(classifyUploadHttp(status)).toBe('failed')
    }
  })
})

describe('parseUploadSummary', () => {
  it('reads the 200 summary', () => {
    expect(parseUploadSummary(JSON.stringify(SUMMARY))).toEqual(SUMMARY)
  })

  it('returns null for anything else', () => {
    expect(parseUploadSummary('{"created":1}')).toBeNull()
    expect(parseUploadSummary('<html>')).toBeNull()
  })
})

describe('retry timing', () => {
  it('reads Retry-After seconds, capped', () => {
    expect(parseRetryAfterMs('7')).toBe(7000)
    expect(parseRetryAfterMs('100000')).toBe(300_000)
    expect(parseRetryAfterMs('300')).toBe(300_000)
    expect(parseRetryAfterMs('301')).toBe(300_000)
    expect(parseRetryAfterMs(null)).toBeNull()
    expect(parseRetryAfterMs('Wed, 21 Oct 2026 07:28:00 GMT')).toBeNull()
  })

  it('falls back to 10s, 20s', () => {
    expect(retryWaitMs(1)).toBe(10_000)
    expect(retryWaitMs(2)).toBe(20_000)
    expect(retryWaitMs(1, '3')).toBe(3000)
  })
})

describe('describeProblem', () => {
  it('lists per-line 422 errors', () => {
    const text = describeProblem(
      JSON.stringify({
        title: 'Unprocessable Content',
        errors: [{ line: 2, key: 'x', message: 'missing geometry' }],
      }),
    )
    expect(text).toContain('Unprocessable Content')
    expect(text).toContain('line 2, id x: missing geometry')
  })

  it('falls back to the raw body', () => {
    expect(describeProblem('<html>oops</html>')).toBe('<html>oops</html>')
  })
})

describe('uploadChallengeTasks', () => {
  it('PUTs gzipped NDJSON with bearer auth and logs the summary counts', async () => {
    const fetchImpl = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () =>
      jsonResponse(200, SUMMARY),
    )
    const deps = silentDeps(fetchImpl)
    await expect(uploadChallengeTasks(56332, 'creates', 'mrt_x', NDJSON, deps)).resolves.toBe(true)

    expect(fetchImpl).toHaveBeenCalledOnce()
    const [url, init] = fetchImpl.mock.calls[0]!
    expect(url).toBe('https://maproulette.org/api/v3/challenges/56332/tasks')
    expect(init.method).toBe('PUT')
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer mrt_x',
      'Content-Type': 'application/x-ndjson',
      'Content-Encoding': 'gzip',
    })
    expect(gunzipSync(init.body as Buffer).toString()).toBe(NDJSON)
    const logged = vi.mocked(deps.log.info).mock.calls[0]!.join(' ')
    expect(logged).toContain('created=3 updated=2 unchanged=10 reopened=1 closed=4 open_tasks=16')
    expect(deps.sleep).not.toHaveBeenCalled()
  })

  it('still succeeds on a 200 with an unexpected body', async () => {
    const deps = silentDeps(vi.fn<() => Promise<Response>>(async () => new Response('ok')))
    await expect(uploadChallengeTasks(1, 'creates', 't', NDJSON, deps)).resolves.toBe(true)
  })

  it('waits Retry-After on 503 busy, then succeeds', async () => {
    const fetchImpl = vi
      .fn<() => Promise<Response>>()
      .mockResolvedValueOnce(problem(503, { title: 'Service Unavailable' }, { 'retry-after': '4' }))
      .mockResolvedValueOnce(jsonResponse(200, SUMMARY))
    const deps = silentDeps(fetchImpl)
    await expect(uploadChallengeTasks(1, 'creates', 't', NDJSON, deps)).resolves.toBe(true)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(deps.sleep).toHaveBeenCalledExactlyOnceWith(4000)
  })

  it('backs off after a gateway 502 without Retry-After', async () => {
    const fetchImpl = vi
      .fn<() => Promise<Response>>()
      .mockResolvedValueOnce(html502())
      .mockResolvedValueOnce(jsonResponse(200, SUMMARY))
    const deps = silentDeps(fetchImpl)
    await expect(uploadChallengeTasks(1, 'creates', 't', NDJSON, deps)).resolves.toBe(true)
    expect(deps.sleep).toHaveBeenCalledExactlyOnceWith(10_000)
  })

  it('gives up after three gateway failures', async () => {
    const fetchImpl = vi.fn<() => Promise<Response>>(async () => html502())
    const deps = silentDeps(fetchImpl)
    await expect(uploadChallengeTasks(1, 'creates', 't', NDJSON, deps)).resolves.toBe(false)
    expect(fetchImpl).toHaveBeenCalledTimes(3)
    expect(deps.sleep).toHaveBeenNthCalledWith(1, 10_000)
    expect(deps.sleep).toHaveBeenNthCalledWith(2, 20_000)
  })

  it('retries a 408 request timeout', async () => {
    const fetchImpl = vi
      .fn<() => Promise<Response>>()
      .mockResolvedValueOnce(new Response('', { status: 408 }))
      .mockResolvedValueOnce(jsonResponse(200, SUMMARY))
    const deps = silentDeps(fetchImpl)
    await expect(uploadChallengeTasks(1, 'creates', 't', NDJSON, deps)).resolves.toBe(true)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(deps.sleep).toHaveBeenCalledExactlyOnceWith(10_000)
  })

  it('caps a huge Retry-After at 300 s', async () => {
    const fetchImpl = vi
      .fn<() => Promise<Response>>()
      .mockResolvedValueOnce(problem(503, { title: 'Busy' }, { 'retry-after': '86400' }))
      .mockResolvedValueOnce(jsonResponse(200, SUMMARY))
    const deps = silentDeps(fetchImpl)
    await expect(uploadChallengeTasks(1, 'creates', 't', NDJSON, deps)).resolves.toBe(true)
    expect(deps.sleep).toHaveBeenCalledExactlyOnceWith(300_000)
  })

  it('sends an abort signal with the PUT', async () => {
    const fetchImpl = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () =>
      jsonResponse(200, SUMMARY),
    )
    await uploadChallengeTasks(1, 'creates', 't', NDJSON, silentDeps(fetchImpl))
    expect(fetchImpl.mock.calls[0]![1].signal).toBeInstanceOf(AbortSignal)
  })

  it('retries after a timeout abort like a network error', async () => {
    const fetchImpl = vi
      .fn<() => Promise<Response>>()
      .mockRejectedValueOnce(new DOMException('The operation timed out.', 'TimeoutError'))
      .mockResolvedValueOnce(jsonResponse(200, SUMMARY))
    const deps = silentDeps(fetchImpl)
    await expect(uploadChallengeTasks(1, 'creates', 't', NDJSON, deps)).resolves.toBe(true)
    expect(deps.sleep).toHaveBeenCalledExactlyOnceWith(10_000)
  })

  it('retries after a network error', async () => {
    const fetchImpl = vi
      .fn<() => Promise<Response>>()
      .mockRejectedValueOnce(new Error('socket hang up'))
      .mockResolvedValueOnce(jsonResponse(200, SUMMARY))
    const deps = silentDeps(fetchImpl)
    await expect(uploadChallengeTasks(1, 'creates', 't', NDJSON, deps)).resolves.toBe(true)
    expect(deps.sleep).toHaveBeenCalledExactlyOnceWith(10_000)
  })

  it('does not retry 401 and points at the token', async () => {
    const fetchImpl = vi.fn<() => Promise<Response>>(async () =>
      problem(401, { title: 'Unauthorized' }),
    )
    const deps = silentDeps(fetchImpl)
    await expect(uploadChallengeTasks(1, 'creates', 't', NDJSON, deps)).resolves.toBe(false)
    expect(fetchImpl).toHaveBeenCalledOnce()
    expect(deps.sleep).not.toHaveBeenCalled()
    expect(vi.mocked(deps.log.error).mock.calls.flat().join('\n')).toContain('MAPROULETTE_TOKEN')
  })

  it('does not retry 422 and logs the per-line errors', async () => {
    const fetchImpl = vi.fn<() => Promise<Response>>(async () =>
      problem(422, {
        title: 'Unprocessable Content',
        errors: [{ line: 5, message: 'id too long' }],
      }),
    )
    const deps = silentDeps(fetchImpl)
    await expect(uploadChallengeTasks(1, 'creates', 't', NDJSON, deps)).resolves.toBe(false)
    expect(fetchImpl).toHaveBeenCalledOnce()
    expect(vi.mocked(deps.log.error).mock.calls.flat().join('\n')).toContain('line 5: id too long')
  })

  it('does not retry 409 (archived challenge)', async () => {
    const fetchImpl = vi.fn<() => Promise<Response>>(async () =>
      problem(409, { title: 'Conflict', detail: 'the challenge is archived' }),
    )
    const deps = silentDeps(fetchImpl)
    await expect(uploadChallengeTasks(56330, 'tag-fix', 't', NDJSON, deps)).resolves.toBe(false)
    expect(fetchImpl).toHaveBeenCalledOnce()
    expect(deps.sleep).not.toHaveBeenCalled()
  })
})
