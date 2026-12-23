# 0001: Match distance thresholds

Decided: 2026-11-01

## Question

From which distance between the official point and the OSM object do we warn that a match may be wrong?

## Options

### A: Hint above 400 m, error above 1 km

For the 30,126 OSM ways of the local data set of 2026-11-01, the distance from the centroid to the
edge of the campus is 246 m at p99 and 353 m at p99.9. Only 9 ways exceed 400 m. So a distance above
400 m is almost never explained by the size of the campus alone. The same data gives 244 errors,
99 hints and 87 accepted `ref` matches ([0002](0002-ref-distance-exception.md)).

### B: Hint above 500 m, error above 1 km

First proposal. The data gives no reason for the extra 100 m.

### C: Hint above 1 km, error above 2 or 3 km (dropped 2026-11-01)

The original idea. It stays silent between 400 m and 1 km, where campus size no longer explains the
distance.

## Decision

A: blue hint above 400 m, red error above 1 km.

## Reason

400 m is the first round value above nearly every campus. Above 1 km a wrong match, wrong
coordinates or a wrong object is more likely than a second site. Rows rated `error` therefore get no
tag suggestions from official data, on the detail page and in MapRoulette.

## Revisit if

Reviews show that most hints are correct matches, or the official coordinates of a Land turn out to
be systematically imprecise. Candidate: Rheinland-Pfalz had 108 of the 294 errors on 2026-11-02, 72
of them with nearly equal names.

## Affects

`src/lib/matchDistanceCheck.ts`, `src/components/school/SchoolOsmSuggestBlocks.tsx`,
`scripts/lib/maprouletteTagFixFeed.ts`, commits `45a3e5f`, `b188120`, `c8a7e3c`.
