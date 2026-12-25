export const OSM_MAPPING_ISSUES = ['amenity_education_mismatch', 'relation_only'] as const

/** Unusual ways to map a school in OSM that mappers should check. */
export type OsmMappingIssue = (typeof OSM_MAPPING_ISSUES)[number]

type OsmMappingIssueInput = {
  osmTags?: Record<string, string> | null
  osmRelationOnly?: boolean
}

function tagValues(value: string | undefined): string[] {
  return (value ?? '')
    .split(';')
    .map((v) => v.trim())
    .filter((v) => v !== '')
}

/**
 * `amenity=*` and `education=*` should have the same value when both are set. `education=yes` is
 * unspecific and contradicts nothing, and an object with only one of the two tags is fine.
 *
 * @see https://wiki.openstreetmap.org/wiki/Proposal:Education_tag
 */
function amenityContradictsEducation(osmTags: Record<string, string>): boolean {
  const amenity = tagValues(osmTags.amenity)
  const education = tagValues(osmTags.education)
  if (amenity.length === 0 || education.length === 0) return false
  if (education.includes('yes')) return false
  return !education.some((value) => amenity.includes(value))
}

export function osmMappingIssues(row: OsmMappingIssueInput): OsmMappingIssue[] {
  const issues: OsmMappingIssue[] = []
  if (row.osmTags && amenityContradictsEducation(row.osmTags)) {
    issues.push('amenity_education_mismatch')
  }
  if (row.osmRelationOnly) issues.push('relation_only')
  return issues
}
