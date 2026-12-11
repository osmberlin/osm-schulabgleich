/**
 * Replace a MapRoulette challenge's tasks via API v3:
 * `PUT https://maproulette.org/api/v3/challenges/{id}/tasks` (NDJSON, one Feature per line).
 * https://maproulette.org/api/v3/openapi.json (marked unstable by MapRoulette)
 *
 * Matching is by feature id: new ids create tasks, changed ones are updated (status kept),
 * open tasks missing from the upload are closed, closed ones that reappear are reopened.
 * The upload is atomic and synchronous, so a retry after a gateway error is safe.
 * Side effect: the upload clears the challenge's `remoteGeoJson` URL.
 */
import { gzipSync } from 'node:zlib'
import { z } from 'zod'

const MAPROULETTE_UPLOAD_MAX_ATTEMPTS = 3
const MAPROULETTE_RETRYABLE_STATUSES = new Set([408, 502, 503, 504])
const MAX_RETRY_AFTER_MS = 300_000
/** The PUT is synchronous and atomic, so a big feed can take a while; a hang must not last forever. */
const UPLOAD_TIMEOUT_MS = 10 * 60_000
const MAX_LOGGED_FIELD_ERRORS = 10

export type UploadResponseKind = 'accepted' | 'retryable' | 'archived' | 'failed'

export type UploadDeps = {
  fetch: typeof fetch
  sleep: (ms: number) => Promise<void>
  log: Pick<Console, 'info' | 'error'>
}

const defaultDeps: UploadDeps = {
  fetch: globalThis.fetch,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  log: console,
}

export const uploadSummarySchema = z.object({
  created: z.number(),
  updated: z.number(),
  unchanged: z.number(),
  reopened: z.number(),
  closed: z.number(),
  open_tasks: z.number(),
})
export type UploadSummary = z.infer<typeof uploadSummarySchema>

export function parseUploadSummary(body: string): UploadSummary | null {
  try {
    const parsed = uploadSummarySchema.safeParse(JSON.parse(body))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export function classifyUploadHttp(status: number): UploadResponseKind {
  if (status >= 200 && status < 300) return 'accepted'
  if (status === 409) return 'archived'
  if (MAPROULETTE_RETRYABLE_STATUSES.has(status)) return 'retryable'
  return 'failed'
}

/** Seconds from a `Retry-After` header (delay form only), as milliseconds, capped. */
export function parseRetryAfterMs(header: string | null): number | null {
  if (!header) return null
  const seconds = Number(header.trim())
  if (!Number.isFinite(seconds) || seconds < 0) return null
  return Math.min(Math.ceil(seconds * 1000), MAX_RETRY_AFTER_MS)
}

/** Wait before the next PUT: honour `Retry-After`, else back off 10s, 20s, … */
export function retryWaitMs(attempt: number, retryAfterHeader: string | null = null): number {
  return parseRetryAfterMs(retryAfterHeader) ?? 10_000 * attempt
}

type ProblemBody = {
  title?: string
  detail?: string
  errors?: { line?: number; key?: string; message?: string; pointer?: string }[]
}

/** Readable text for an `application/problem+json` body (falls back to the raw text). */
export function describeProblem(body: string): string {
  let problem: ProblemBody
  try {
    const parsed: unknown = JSON.parse(body)
    if (typeof parsed !== 'object' || parsed === null) return body.slice(0, 500)
    problem = parsed as ProblemBody
  } catch {
    return body.slice(0, 500)
  }
  const lines = [[problem.title, problem.detail].filter(Boolean).join(': ')]
  const errors = problem.errors ?? []
  for (const error of errors.slice(0, MAX_LOGGED_FIELD_ERRORS)) {
    const where = [
      error.line !== undefined ? `line ${error.line}` : null,
      error.key ? `id ${error.key}` : null,
      error.pointer ?? null,
    ]
      .filter(Boolean)
      .join(', ')
    lines.push(`  - ${where ? `${where}: ` : ''}${error.message ?? '?'}`)
  }
  if (errors.length > MAX_LOGGED_FIELD_ERRORS) {
    lines.push(`  … and ${errors.length - MAX_LOGGED_FIELD_ERRORS} more`)
  }
  return lines.join('\n')
}

function logMaprouletteNotCritical(log: UploadDeps['log'], label: string, id: number): void {
  log.error(
    [
      `Not critical for the published site: hosted MapRoulette GeoJSON/meta feeds were already probed and are fine.`,
      `Only maproulette.org failed to accept the task upload for "${label}" (challenge ${id}).`,
      `Re-run this workflow later, or update the challenge manually in MapRoulette.`,
    ].join('\n'),
  )
}

export async function uploadChallengeTasks(
  id: number,
  label: string,
  token: string,
  ndjson: string,
  deps: UploadDeps = defaultDeps,
): Promise<boolean> {
  const apiUrl = `https://maproulette.org/api/v3/challenges/${id}/tasks`
  const body = gzipSync(ndjson)

  for (let attempt = 1; attempt <= MAPROULETTE_UPLOAD_MAX_ATTEMPTS; attempt++) {
    try {
      const response = await deps.fetch(apiUrl, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/x-ndjson',
          'Content-Encoding': 'gzip',
          Accept: 'application/json, application/problem+json',
        },
        body,
        signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
      })
      const text = await response.text()
      const kind = classifyUploadHttp(response.status)

      if (kind === 'accepted') {
        const summary = parseUploadSummary(text)
        if (summary) {
          deps.log.info(
            `Uploaded tasks for ${label} challenge ${id}: ` +
              `created=${summary.created} updated=${summary.updated} unchanged=${summary.unchanged} ` +
              `reopened=${summary.reopened} closed=${summary.closed} open_tasks=${summary.open_tasks}`,
          )
        } else {
          deps.log.info(
            `Uploaded tasks for ${label} challenge ${id} (HTTP ${response.status}, unexpected summary): ${text.slice(0, 300)}`,
          )
        }
        return true
      }

      if (kind === 'archived') {
        deps.log.error(
          `MapRoulette refused the task upload for ${label} challenge ${id} (HTTP 409, the challenge is archived).\n${describeProblem(text)}`,
        )
        break
      }

      const willRetry = kind === 'retryable' && attempt < MAPROULETTE_UPLOAD_MAX_ATTEMPTS
      deps.log.error(
        `MapRoulette task upload failed for ${label} challenge ${id} ` +
          `(HTTP ${response.status}, attempt ${attempt}/${MAPROULETTE_UPLOAD_MAX_ATTEMPTS})` +
          (willRetry ? ' — waiting before retry…' : ''),
      )
      if (response.status === 401 || response.status === 403) {
        deps.log.error(
          'Check the MAPROULETTE_TOKEN (personal access token with challenges:write) and the challenge owner.',
        )
      }
      deps.log.error(describeProblem(text))

      if (willRetry) {
        await deps.sleep(retryWaitMs(attempt, response.headers.get('retry-after')))
        continue
      }
      break
    } catch (error) {
      const willRetry = attempt < MAPROULETTE_UPLOAD_MAX_ATTEMPTS
      deps.log.error(
        `MapRoulette task upload request error for ${label} challenge ${id} ` +
          `(attempt ${attempt}/${MAPROULETTE_UPLOAD_MAX_ATTEMPTS})` +
          (willRetry ? ' — waiting before retry…' : ''),
        error,
      )
      if (willRetry) {
        await deps.sleep(retryWaitMs(attempt))
        continue
      }
      break
    }
  }

  logMaprouletteNotCritical(deps.log, label, id)
  return false
}
