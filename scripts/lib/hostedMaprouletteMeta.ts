import { z } from 'zod'

/** Hosted `*.meta.json` written by the pipeline (taskCount + generatedAt). */
export const hostedMaprouletteMetaSchema = z.object({
  taskCount: z.number(),
  generatedAt: z.string(),
})

/** URL of the `*.meta.json` that sits next to a hosted `*.json` feed. */
export function hostedMetaUrl(feedUrl: string): string {
  return feedUrl.replace(/\.json$/, '.meta.json')
}

/** `taskCount` from the meta file next to a hosted feed. Throws when it is missing or invalid. */
export async function fetchHostedTaskCount(
  feedUrl: string,
  options: { fetch?: typeof fetch; timeoutMs?: number } = {},
): Promise<number> {
  const url = hostedMetaUrl(feedUrl)
  const response = await (options.fetch ?? fetch)(url, {
    signal: AbortSignal.timeout(options.timeoutMs ?? 2 * 60_000),
  })
  if (!response.ok) throw new Error(`meta ${url} HTTP ${response.status}`)
  let body: unknown
  try {
    body = await response.json()
  } catch {
    throw new Error(`meta ${url} is not JSON`)
  }
  const parsed = hostedMaprouletteMetaSchema.safeParse(body)
  if (!parsed.success) throw new Error(`meta ${url} is not MapRoulette feed meta JSON`)
  return parsed.data.taskCount
}
