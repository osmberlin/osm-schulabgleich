# 0002: Distance exception for `ref` matches

Decided: 2026-11-02

## Question

Do we also warn about a large distance when the match is unambiguous?

## Options

### A: Accept `ref` matches with an OSM edit in the last 2 years, at any distance

Live data of 2026-11-02: 150 `ref` matches are above 400 m, 93 of them accepted, 53 of those above
1 km. Of these 53, the city is the same in 45 and missing in OSM in 7. The last one is a school with
sites in two cities. Five have clearly different names, three of which looked like wrong `ref`
values (HB-352, BE-01G42, HE-4718).

### B: Same exception, but only up to 1 km

Would turn those 53 matches into errors, although nearly all of them look correct.

### C: No exception

Would warn about all 93 matches that a mapper touched recently and that carry the official id.

## Decision

A. The page shows the distance and says why it is accepted.

## Reason

An equal `ref` is stronger evidence than the distance, and a recent edit makes it likely that the
object is current. Known cost: a wrong `ref` stays without a warning. The review file for JOSM and iD
still lists accepted rows, so they can be checked by hand.

## Revisit if

More wrong `ref` values turn up among accepted rows. Next step would then be a name comparison, not a
distance limit.

## Affects

`UNAMBIGUOUS_MATCH_MODES` and `TRUSTED_OSM_EDIT_MAX_AGE_YEARS` in `src/lib/matchDistanceCheck.ts`,
`src/lib/matchDistanceReason.ts`, commit `45a3e5f`.
