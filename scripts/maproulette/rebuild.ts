#!/usr/bin/env bun
import {
  maprouletteSchoolCreatesPublicUrl,
  maprouletteTagFixesPublicUrl,
  schoolCreatesChallengeId,
  schoolTagFixesChallengeId,
} from '../../src/lib/maprouletteIds.const'
/**
 * Upload the Tag Fix and Creates challenges' tasks to MapRoulette (API v3, NDJSON).
 * Requires MAPROULETTE_TOKEN (personal access token), except with --dry-run.
 * Skips challenges whose id is still null.
 *
 * Usage:
 *   bun run maproulette:rebuild                      upload both hosted feeds
 *   bun run maproulette:rebuild --dry-run            fetch + validate, upload nothing, no token
 *   bun run maproulette:rebuild --file <path> --challenge tag-fix|creates
 *                                                    read a local feed for that one challenge only
 *
 * The Tag Fix challenge is cooperative: each feed record's `cooperativeWork` is moved onto its
 * Feature (API v3 wants it there). The Creates feed has no work. A challenge that already has
 * tasks only accepts uploads with the same type of work. Before an upload, every Tag Fix feature
 * must carry work and no Creates feature may, and a hosted feed must be as long as the
 * `taskCount` of its `*.meta.json` (a local --file skips that check).
 *
 * Transient MapRoulette/Cloudflare errors (408/502/503/504) and timeouts wait (Retry-After), then retry.
 * Failure here does not mean the published GeoJSON feeds are broken.
 *
 * Note: the upload clears the challenge's remoteGeoJson URL and closes open tasks that
 * are not in the feed, so the script refuses to upload an empty or invalid feed.
 */
import { fetchHostedTaskCount } from '../lib/hostedMaprouletteMeta'
import {
  checkExpectedWork,
  checkTaskCount,
  parseRebuildArgs,
  type RebuildJobLabel,
} from '../lib/maprouletteRebuildPlan'
import { buildUploadFromFeed, type BuiltUpload } from '../lib/maprouletteTasksNdjson'
import { uploadChallengeTasks } from '../lib/maprouletteUpload'

const FEED_FETCH_TIMEOUT_MS = 2 * 60_000

type Job = {
  id: number | null
  label: RebuildJobLabel
  feedUrl: string
}

const jobs: Job[] = [
  {
    id: schoolTagFixesChallengeId,
    label: 'tag-fix',
    feedUrl: maprouletteTagFixesPublicUrl,
  },
  {
    id: schoolCreatesChallengeId,
    label: 'creates',
    feedUrl: maprouletteSchoolCreatesPublicUrl,
  },
]

function requireToken(): string {
  const token = process.env.MAPROULETTE_TOKEN?.trim()
  if (!token) {
    console.error('MAPROULETTE_TOKEN is required')
    process.exit(1)
  }
  return token
}

async function readFeed(job: Job, file: string | null): Promise<string> {
  if (file) return await Bun.file(file).text()
  const response = await fetch(job.feedUrl, { signal: AbortSignal.timeout(FEED_FETCH_TIMEOUT_MS) })
  if (!response.ok) throw new Error(`feed ${job.feedUrl} HTTP ${response.status}`)
  return await response.text()
}

/** Build + validate. Returns null (after logging) when the upload must not happen. */
async function buildChecked(job: Job, file: string | null): Promise<BuiltUpload | null> {
  let built: BuiltUpload
  let taskCount: number | null = null
  try {
    built = buildUploadFromFeed(await readFeed(job, file))
    if (!file) taskCount = await fetchHostedTaskCount(job.feedUrl)
  } catch (error) {
    console.error(
      `${job.label}: could not read feed:`,
      error instanceof Error ? error.message : error,
    )
    return null
  }
  if (built.issues.length > 0) {
    console.error(`${job.label}: ${built.issues.length} validation issue(s), not uploading:`)
    for (const issue of built.issues.slice(0, 20)) {
      console.error(`  feature ${issue.line}${issue.id ? ` (${issue.id})` : ''}: ${issue.message}`)
    }
    if (built.issues.length > 20) console.error(`  … and ${built.issues.length - 20} more`)
    return null
  }
  if (built.features.length === 0) {
    // An empty upload would close every open task in the challenge.
    console.error(
      `${job.label}: feed has no features, not uploading (it would close all open tasks)`,
    )
    return null
  }
  const workProblem = checkExpectedWork(job.label, built.features)
  if (workProblem) {
    console.error(`${job.label}: ${workProblem}, not uploading (wrong feed for this challenge?)`)
    return null
  }
  if (taskCount !== null) {
    // A short but valid feed would close every task that is missing from it.
    const countProblem = checkTaskCount(built.features.length, taskCount)
    if (countProblem) {
      console.error(`${job.label}: ${countProblem}, not uploading (feed cut short?)`)
      return null
    }
  }
  return built
}

async function main() {
  const parsedArgs = parseRebuildArgs(process.argv.slice(2))
  if (!parsedArgs.ok) {
    console.error(parsedArgs.error)
    process.exit(1)
  }
  const { dryRun, file, challenge } = parsedArgs.args
  const token = dryRun ? '' : requireToken()
  const failed: string[] = []

  let any = false
  for (const job of jobs) {
    if (challenge && job.label !== challenge) continue
    if (job.id == null) {
      console.warn(
        `${job.label}: challenge id is null — skip (set id in src/lib/maprouletteIds.const.ts)`,
      )
      continue
    }
    any = true

    const built = await buildChecked(job, file)
    if (!built) {
      failed.push(job.label)
      continue
    }
    const kib = (Buffer.byteLength(built.ndjson) / 1024).toFixed(1)
    console.info(
      `${job.label}: ${built.features.length} features, ${kib} KiB NDJSON, ids unique, no validation issues`,
    )

    if (dryRun) {
      console.info(`${job.label}: dry run — nothing uploaded to challenge ${job.id}`)
      continue
    }
    const ok = await uploadChallengeTasks(job.id, job.label, token, built.ndjson)
    if (!ok) failed.push(job.label)
  }

  if (!any) {
    console.warn('No MapRoulette challenge ids configured — nothing to upload')
  }
  if (failed.length > 0) {
    console.error(`MapRoulette upload finished with failures: ${failed.join(', ')}`)
    process.exit(1)
  }
}

await main()
