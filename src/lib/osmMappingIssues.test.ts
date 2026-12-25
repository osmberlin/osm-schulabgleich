import { describe, expect, it } from 'vitest'
import { osmMappingIssues } from './osmMappingIssues'

describe('osmMappingIssues', () => {
  it.each<Record<string, string>>([
    { education: 'school' },
    { amenity: 'school' },
    { amenity: 'school', education: 'school' },
    { amenity: 'school', education: 'yes' },
    { amenity: 'school', education: 'kindergarten;school' },
    { amenity: 'school', education: ' ' },
  ])('reports nothing for %o', (osmTags) => {
    expect(osmMappingIssues({ osmTags })).toEqual([])
  })

  it.each([
    { amenity: 'kindergarten', education: 'school' },
    { amenity: 'school', education: 'college' },
    { amenity: 'school', education: 'music;art' },
  ])('reports a mismatch for %o', (osmTags) => {
    expect(osmMappingIssues({ osmTags })).toEqual(['amenity_education_mismatch'])
  })

  it('reports schools that exist only as a relation', () => {
    expect(osmMappingIssues({ osmTags: { amenity: 'school' }, osmRelationOnly: true })).toEqual([
      'relation_only',
    ])
  })

  it('reports nothing without an OSM object', () => {
    expect(osmMappingIssues({ osmTags: null })).toEqual([])
  })
})
