import type { FeatureCollection } from 'geojson'
import osm2geojson from 'osm2geojson-ultra'
import { describe, expect, it } from 'vitest'
import { buildOsmSchoolsFromGeoJson } from './match'
import {
  markRelationOnlySchoolsFromOverpass,
  OSM_RELATION_ONLY_PIPELINE_PROP,
} from './osmSchoolRelations'

const ring = [
  { lat: 52.0, lon: 13.0 },
  { lat: 52.001, lon: 13.0 },
  { lat: 52.001, lon: 13.001 },
  { lat: 52.0, lon: 13.001 },
  { lat: 52.0, lon: 13.0 },
]

function rawWithRelation(opts: { type: string; memberIsSchool: boolean }) {
  const member = { type: 'way', id: 1, tags: { amenity: 'school' }, geometry: ring }
  return {
    elements: [
      ...(opts.memberIsSchool ? [member] : []),
      {
        type: 'relation',
        id: 9,
        bounds: { minlat: 52, maxlat: 52.001, minlon: 13, maxlon: 13.001 },
        members: [{ type: 'way', ref: 1, role: 'outer', geometry: ring }],
        tags: { amenity: 'school', type: opts.type, name: 'Campus' },
      },
    ],
  }
}

function markedRelation(opts: { type: string; memberIsSchool: boolean }) {
  const raw = rawWithRelation(opts)
  const fc = markRelationOnlySchoolsFromOverpass(raw, osm2geojson(raw) as FeatureCollection)
  return { fc, relation: fc.features.find((f) => f.id === 'relation/9') }
}

describe('markRelationOnlySchoolsFromOverpass', () => {
  it.each(['site', 'building'])('marks type=%s without a school member', (type) => {
    const { fc, relation } = markedRelation({ type, memberIsSchool: false })
    expect(relation?.properties?.[OSM_RELATION_ONLY_PIPELINE_PROP]).toBe(true)

    const school = buildOsmSchoolsFromGeoJson(fc).find((o) => o.osmType === 'relation')
    expect(school?.relationOnly).toBe(true)
    expect(school?.tags).not.toHaveProperty(OSM_RELATION_ONLY_PIPELINE_PROP)
  })

  it('does not mark a relation with a member tagged as a school', () => {
    const { relation } = markedRelation({ type: 'site', memberIsSchool: true })
    expect(relation?.properties).not.toHaveProperty(OSM_RELATION_ONLY_PIPELINE_PROP)
  })

  it.each([
    { lonOffset: 0.0005, marked: undefined, name: 'overlaps the relation' },
    { lonOffset: 0.01, marked: true, name: 'lies elsewhere' },
  ])('with a school area that is not a member and $name', ({ lonOffset, marked }) => {
    const raw = rawWithRelation({ type: 'site', memberIsSchool: false })
    const grounds = {
      type: 'way',
      id: 2,
      tags: { amenity: 'school' },
      geometry: ring.map(({ lat, lon }) => ({ lat, lon: lon + lonOffset })),
    }
    const withGrounds = { elements: [...raw.elements, grounds] }
    const fc = markRelationOnlySchoolsFromOverpass(
      withGrounds,
      osm2geojson(withGrounds) as FeatureCollection,
    )
    const relation = fc.features.find((f) => f.id === 'relation/9')
    expect(relation?.properties?.[OSM_RELATION_ONLY_PIPELINE_PROP]).toBe(marked)
  })

  it('does not mark multipolygons', () => {
    const { fc } = markedRelation({ type: 'multipolygon', memberIsSchool: false })
    expect(fc.features).toHaveLength(1)
    expect(fc.features[0]?.properties).not.toHaveProperty(OSM_RELATION_ONLY_PIPELINE_PROP)
  })
})
