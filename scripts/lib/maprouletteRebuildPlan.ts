/**
 * Pure decisions of `bun run maproulette:rebuild`: which args are allowed, which work a feed
 * must carry and whether a hosted feed is as long as its sibling meta file says.
 */
import type { UploadFeature } from './maprouletteTasksNdjson'

export const REBUILD_JOB_LABELS = ['tag-fix', 'creates'] as const
export type RebuildJobLabel = (typeof REBUILD_JOB_LABELS)[number]

export type RebuildArgs = {
  dryRun: boolean
  file: string | null
  /** Only this job runs. Always set together with `file`. */
  challenge: RebuildJobLabel | null
}

function isJobLabel(value: string): value is RebuildJobLabel {
  return (REBUILD_JOB_LABELS as readonly string[]).includes(value)
}

export function parseRebuildArgs(
  argv: string[],
): { ok: true; args: RebuildArgs } | { ok: false; error: string } {
  let dryRun = false
  let file: string | null = null
  let fileGiven = false
  let challenge: string | null = null
  let challengeGiven = false
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg === '--dry-run') dryRun = true
    else if (arg === '--file') {
      fileGiven = true
      file = argv[++i] ?? null
    } else if (arg.startsWith('--file=')) {
      fileGiven = true
      file = arg.slice('--file='.length) || null
    } else if (arg === '--challenge') {
      challengeGiven = true
      challenge = argv[++i] ?? null
    } else if (arg.startsWith('--challenge=')) {
      challengeGiven = true
      challenge = arg.slice('--challenge='.length) || null
    } else return { ok: false, error: `Unknown argument: ${arg}` }
  }
  if (fileGiven && !file) return { ok: false, error: '--file needs a path' }
  if (challengeGiven && (!challenge || !isJobLabel(challenge))) {
    return { ok: false, error: `--challenge must be one of: ${REBUILD_JOB_LABELS.join(', ')}` }
  }
  if (file && !challenge) {
    return {
      ok: false,
      error: `--file needs --challenge ${REBUILD_JOB_LABELS.join('|')} (a local feed belongs to one challenge only)`,
    }
  }
  if (challenge && !file) {
    return { ok: false, error: '--challenge is only for local runs, use it together with --file' }
  }
  return {
    ok: true,
    args: { dryRun, file, challenge: challenge as RebuildJobLabel | null },
  }
}

/**
 * Tag Fix tasks all carry a proposed edit, Creates tasks none. A feed that does not fit its
 * challenge (for example a local file given to the wrong one) is never uploaded.
 */
export function checkExpectedWork(
  label: RebuildJobLabel,
  features: UploadFeature[],
): string | null {
  const withWork = features.filter((feature) => feature.cooperativeWork !== undefined).length
  if (label === 'tag-fix' && withWork !== features.length) {
    return `expected cooperativeWork on every feature, but ${features.length - withWork} of ${features.length} have none`
  }
  if (label === 'creates' && withWork !== 0) {
    return `expected no cooperativeWork, but ${withWork} of ${features.length} features have it`
  }
  return null
}

/** The feed must be as long as the `taskCount` of its meta file, or it may have been cut short. */
export function checkTaskCount(featureCount: number, taskCount: number): string | null {
  return featureCount === taskCount
    ? null
    : `feed has ${featureCount} features but its meta file says taskCount=${taskCount}`
}
