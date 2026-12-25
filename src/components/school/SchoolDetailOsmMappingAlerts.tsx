import { InformationCircleIcon } from '@heroicons/react/20/solid'
import { de } from '../../i18n/de'
import { InlineMarkdown } from '../../lib/InlineMarkdown'
import { osmMappingIssues, type OsmMappingIssue } from '../../lib/osmMappingIssues'
import type { StateSchoolsMatchRow } from '../../lib/stateDatasetQueries'
import { SchoolDetailAlertCard } from './SchoolDetailAlerts'

const WIKI_LINKS = {
  amenity_education_mismatch: {
    href: 'https://wiki.openstreetmap.org/wiki/Key:education',
    label: 'Key:education',
  },
  relation_only: {
    href: 'https://wiki.openstreetmap.org/wiki/DE:Tag:amenity%3Dschool',
    label: 'DE:Tag:amenity=school',
  },
} satisfies Record<OsmMappingIssue, { href: string; label: string }>

function issueText(issue: OsmMappingIssue, osmTags: Record<string, string>) {
  if (issue === 'amenity_education_mismatch') {
    return {
      title: de.detail.osmMappingMismatchTitle,
      body: de.detail.osmMappingMismatchBody
        .replace('{amenity}', osmTags.amenity ?? '')
        .replace('{education}', osmTags.education ?? ''),
    }
  }
  return {
    title: osmTags.type
      ? de.detail.osmMappingRelationOnlyTitle.replace('{type}', osmTags.type)
      : de.detail.osmMappingRelationOnlyTitleNoType,
    body: de.detail.osmMappingRelationOnlyBody,
  }
}

/** Hints on unusual OSM mapping. They use OSM data only, so they also show without an official match. */
export function SchoolDetailOsmMappingAlerts({ row }: { row: StateSchoolsMatchRow }) {
  return osmMappingIssues(row).map((issue) => {
    const { title, body } = issueText(issue, row.osmTags ?? {})
    const link = WIKI_LINKS[issue]
    return (
      <SchoolDetailAlertCard
        key={issue}
        toneClassName="bg-sky-500/10 outline-sky-500/25"
        titleId={`school-detail-osm-mapping-${issue}-title`}
        title={title}
        icon={<InformationCircleIcon aria-hidden className="size-5 text-sky-400" />}
      >
        <div className="mt-2 text-sm text-sky-100/85">
          <p className="leading-relaxed">
            <InlineMarkdown>{body}</InlineMarkdown>
          </p>
          <p className="mt-2 leading-relaxed">
            {de.detail.osmMappingWikiLead}{' '}
            <a href={link.href} target="_blank" rel="noreferrer" className="text-sky-200 underline">
              {link.label}
            </a>
          </p>
        </div>
      </SchoolDetailAlertCard>
    )
  })
}
