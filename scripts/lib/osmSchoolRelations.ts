import { bbox } from '@turf/bbox'
import { featureCollection } from '@turf/helpers'
import type { Feature, FeatureCollection } from 'geojson'

/** Feature property: the school is mapped as a relation that is not a multipolygon, without a school object in the same place. */
export const OSM_RELATION_ONLY_PIPELINE_PROP = '_pipelineOsmRelationOnly'

type OverpassElement = {
  type?: string
  id?: number
  tags?: Record<string, string>
  members?: Array<{ type?: string; ref?: number }>
}

type Bbox = readonly [west: number, south: number, east: number, north: number]

function bboxOfFeature(feature: Feature): Bbox {
  const [west, south, east, north] = bbox(feature)
  return [west!, south!, east!, north!]
}

function bboxesIntersect(a: Bbox, b: Bbox): boolean {
  return a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3]
}

/**
 * Marks school relations that are not a multipolygon (`type=site`, `type=building`, …) and have no
 * member that is itself tagged as a school or college.
 *
 * The Overpass query returns only school and college elements, so a member is tagged as one if it is
 * among `raw.elements`.
 *
 * Many old site relations hold only the buildings, while the school grounds are a separate area that
 * is not a member. So a relation is not marked either when the bounding box of another school object
 * intersects its own. This can miss a relation next to a different school, but never asks mappers to
 * draw an area that already exists there.
 */
export function markRelationOnlySchoolsFromOverpass(
  raw: { elements?: unknown[] },
  fc: FeatureCollection,
): FeatureCollection {
  const elements = (Array.isArray(raw.elements) ? raw.elements : []) as OverpassElement[]
  const schoolIds = new Set(elements.map((el) => `${el.type}/${el.id}`))
  const nonMultipolygonRelations = elements.filter(
    (el) => el.type === 'relation' && el.tags?.type !== 'multipolygon',
  )
  const nonMultipolygonIds = new Set(nonMultipolygonRelations.map((el) => `relation/${el.id}`))
  const candidateIds = new Set(
    nonMultipolygonRelations
      .filter((el) => !el.members?.some((m) => schoolIds.has(`${m.type}/${m.ref}`)))
      .map((el) => `relation/${el.id}`),
  )
  if (candidateIds.size === 0) return fc

  const otherSchoolBboxes = fc.features
    .filter((f) => !nonMultipolygonIds.has(String(f.id)))
    .map(bboxOfFeature)

  return featureCollection(
    fc.features.map((f): Feature => {
      if (!candidateIds.has(String(f.id))) return f
      const relationBbox = bboxOfFeature(f)
      if (otherSchoolBboxes.some((other) => bboxesIntersect(relationBbox, other))) return f
      return { ...f, properties: { ...f.properties, [OSM_RELATION_ONLY_PIPELINE_PROP]: true } }
    }),
  )
}
