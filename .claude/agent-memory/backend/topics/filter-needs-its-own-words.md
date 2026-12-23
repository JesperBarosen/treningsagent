---
id: filter-needs-its-own-words
type: mistake
confidence: high
last-used: 2026-12-23
evidence: commit 9a2bdc2; commit db67e82
scope: general
---
# Give a new search filter its own message, and keep "not" out of searched text

When a filter removes results, the model reads the old empty-result note and tells the user that nothing exists. Write a separate message for "some left out" and "all left out". With results left, give only a neutral count: a note that calls the hidden rows relevant sends the model back to them. Suggest a search without the filter only when nothing is left.

Do not write what a text is NOT about in a field that is embedded, keyword-searched or reranked. The words after "not" match the query. In one measurement, wrong hits rose from 5 to 11 of 20 queries.

See also: [Where the coach reads a rule](rule-placement.md), [Write a generated test before the first review of a guard](guard-needs-generated-test.md)
