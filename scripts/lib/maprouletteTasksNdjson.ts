/**
 * Turn a hosted MapRoulette feed into the NDJSON body of the MapRoulette API v3
 * task upload (`PUT /api/v3/challenges/{id}/tasks`) and check it locally.
 *
 * Feed formats handled:
 * - RS-delimited (`\x1e`) records that each hold a FeatureCollection (what this repo publishes);
 *   the Tag Fix feed has a `cooperativeWork` member next to `features`, which API v3 wants on
 *   the Feature itself
 * - one plain FeatureCollection or Feature
 * - newline-delimited Features / FeatureCollections
 */

const RS = String.fromCharCode(0x1e)

/** API v3 limits: https://maproulette.org/api/v3/openapi.json */
export const MAPROULETTE_MAX_ID_LENGTH = 255
export const MAPROULETTE_MAX_PROPERTIES_BYTES = 64 * 1024

export type UploadFeature = {
  type: 'Feature'
  id: string | number
  geometry: unknown
  properties: Record<string, unknown>
  /** Provisional: a proposed OSM edit in API v2's format (cooperative challenges). */
  cooperativeWork?: Record<string, unknown>
}

export type ValidationIssue = { line: number; id: string | null; message: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Reserved `mr:` property keys the API accepts on upload (`mr:priority`) or silently drops. */
const MAPROULETTE_KNOWN_MR_KEYS = new Set([
  'mr:priority',
  'mr:task_id',
  'mr:state',
  'mr:resolution',
  'mr:modified_at',
  'mr:mapped_by',
  'mr:mapped_at',
])

function collectFeatures(value: unknown, into: unknown[]): void {
  if (!isRecord(value)) {
    into.push(value)
    return
  }
  if (value.type === 'FeatureCollection' && Array.isArray(value.features)) {
    const work = value.cooperativeWork
    if (work === undefined) {
      into.push(...value.features)
      return
    }
    // The feed puts the work on the FeatureCollection; API v3 wants it on the Feature.
    // With several features it would be unclear which one the work belongs to.
    if (value.features.length !== 1) {
      throw new Error(
        `Feed record has cooperativeWork on a FeatureCollection with ${value.features.length} features (expected exactly 1)`,
      )
    }
    const [feature] = value.features
    into.push(
      isRecord(feature) && feature.cooperativeWork === undefined
        ? { ...feature, cooperativeWork: work }
        : feature,
    )
    return
  }
  into.push(value)
}

function splitRecords(text: string): string[] {
  if (text.includes(RS)) return text.split(RS)
  const trimmed = text.trim()
  // Single JSON document (FeatureCollection / Feature), possibly pretty-printed.
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      JSON.parse(trimmed)
      return [trimmed]
    } catch {
      // fall through to line-by-line
    }
  }
  return text.split('\n')
}

/** Parse a feed into raw features (not yet validated). Throws on invalid JSON. */
export function parseFeedFeatures(text: string): unknown[] {
  const features: unknown[] = []
  for (const record of splitRecords(text)) {
    const trimmed = record.trim()
    if (!trimmed) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      throw new Error(`Feed contains invalid JSON: ${trimmed.slice(0, 80)}…`)
    }
    collectFeatures(parsed, features)
  }
  return features
}

/**
 * Only `type`, `id`, `geometry`, `properties` and (optionally) `cooperativeWork` are allowed at
 * the top level of an uploaded Feature.
 */
export function toUploadFeature(feature: unknown): UploadFeature | null {
  if (!isRecord(feature)) return null
  const properties = isRecord(feature.properties) ? feature.properties : {}
  const rawId = feature.id ?? properties.id
  if (typeof rawId !== 'string' && typeof rawId !== 'number') return null
  return {
    type: 'Feature',
    id: rawId,
    geometry: feature.geometry,
    properties,
    ...(feature.cooperativeWork === undefined
      ? {}
      : { cooperativeWork: feature.cooperativeWork as Record<string, unknown> }),
  }
}

/** `meta.type` of a cooperativeWork member, or null when it has none. */
function cooperativeWorkType(work: unknown): number | null {
  if (!isRecord(work) || !isRecord(work.meta)) return null
  const type = work.meta.type
  return typeof type === 'number' && Number.isInteger(type) ? type : null
}

const OSM_ELEMENT_ID = /^(node|way|relation)\/(\d+)$/

/** Local mirror of the API's per-feature rules, so a bad feed fails before any request. */
export function validateUploadFeatures(rawFeatures: unknown[]): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const seen = new Map<string, number>()
  // Every feature must carry the same type of work, or none must carry any.
  const workTypes = rawFeatures.map((raw) =>
    isRecord(raw) && raw.cooperativeWork !== undefined
      ? cooperativeWorkType(raw.cooperativeWork)
      : undefined,
  )
  const expectedWorkType = workTypes.find((type): type is number => typeof type === 'number')
  const someHaveWork = rawFeatures.some((raw) => isRecord(raw) && raw.cooperativeWork !== undefined)

  rawFeatures.forEach((raw, index) => {
    const line = index + 1
    const issue = (id: string | null, message: string) => issues.push({ line, id, message })

    if (!isRecord(raw)) {
      issue(null, 'feature is not an object')
      return
    }
    const rawId = raw.id
    const id = typeof rawId === 'string' || typeof rawId === 'number' ? String(rawId) : null

    if (raw.type !== 'Feature') issue(id, 'type must be "Feature"')
    if (id === null) {
      issue(null, 'missing top-level id (string or integer)')
    } else {
      if (
        typeof rawId === 'string' &&
        (rawId.length === 0 || rawId.length > MAPROULETTE_MAX_ID_LENGTH)
      ) {
        issue(id, `id must be 1-${MAPROULETTE_MAX_ID_LENGTH} characters`)
      }
      if (typeof rawId === 'number' && !Number.isInteger(rawId))
        issue(id, 'numeric id must be an integer')
      const previous = seen.get(id)
      if (previous !== undefined) issue(id, `duplicate id (first on line ${previous})`)
      else seen.set(id, line)
    }
    if (!isRecord(raw.geometry)) issue(id, 'missing geometry')

    if (raw.cooperativeWork === undefined) {
      if (someHaveWork) issue(id, 'missing cooperativeWork (other features have it)')
    } else if (!isRecord(raw.cooperativeWork)) {
      issue(id, 'cooperativeWork must be an object')
    } else {
      const type = workTypes[index]
      if (typeof type !== 'number') {
        issue(id, 'cooperativeWork.meta.type must be an integer')
      } else if (expectedWorkType !== undefined && type !== expectedWorkType) {
        issue(
          id,
          `cooperativeWork type ${type} differs from type ${expectedWorkType} of other features`,
        )
      }
    }

    if (!isRecord(raw.properties)) {
      issue(id, 'properties must be an object')
    } else {
      const bytes = Buffer.byteLength(JSON.stringify(raw.properties))
      if (bytes > MAPROULETTE_MAX_PROPERTIES_BYTES) {
        issue(id, `properties are ${bytes} bytes (max ${MAPROULETTE_MAX_PROPERTIES_BYTES})`)
      }
      if ('maproulette' in raw.properties)
        issue(id, 'properties must not contain key "maproulette"')
      for (const key of Object.keys(raw.properties)) {
        if (key.startsWith('mr:') && !MAPROULETTE_KNOWN_MR_KEYS.has(key))
          issue(id, `properties key "${key}" is reserved by MapRoulette (unknown mr: key)`)
      }
      const priority = raw.properties['mr:priority']
      if (
        priority !== undefined &&
        priority !== 'high' &&
        priority !== 'medium' &&
        priority !== 'low'
      )
        issue(id, 'properties.mr:priority must be "high", "medium" or "low"')
      if (typeof rawId === 'string' && OSM_ELEMENT_ID.test(rawId) && '@id' in raw.properties) {
        if (raw.properties['@id'] !== rawId) issue(id, `properties.@id must match id ${rawId}`)
      }
    }
  })
  return issues
}

export type BuiltUpload = {
  /** Features as they will be uploaded (after dropping extra top-level members, keeping `cooperativeWork`). */
  features: UploadFeature[]
  /** NDJSON body: one Feature per line, trailing newline. */
  ndjson: string
  issues: ValidationIssue[]
}

/** Parse the feed text, validate it and build the NDJSON body. */
export function buildUploadFromFeed(feedText: string): BuiltUpload {
  const raw = parseFeedFeatures(feedText)
  const normalized = raw.map((feature) => toUploadFeature(feature) ?? feature)
  const issues = validateUploadFeatures(normalized)
  const features = normalized.filter(
    (feature): feature is UploadFeature => toUploadFeature(feature) !== null,
  )
  const ndjson =
    features.map((feature) => JSON.stringify(feature)).join('\n') + (features.length ? '\n' : '')
  return { features, ndjson, issues }
}
