---
id: changed-guard-fresh-inputs
type: mistake
confidence: high
last-used: 2026-12-23
evidence: commits 0ccbb1e, 4002cc0; #240; backend/tests/test_value_text_labels.py:24; backend/tests/test_load_advice.py:873
scope: general
---
# Try fresh inputs on a changed guard

A fix for the examples in a review often passes those examples only. When a diff changes a guard:

- Write new inputs of the same kind and trace them. Do not reuse the reported ones.
- Trace what the old guard refused through each new path or exception. Trace what it accepted through each stricter rule.
- For a before/after rule, start from a state that is already over the limit or has a tiny base, and combine two changes. Ask that the absolute value is checked, not only the percentage.
- In a generated test, check that the skip rule is a literal and not a constant from the code under test.

See also: [A test or gate that quietly stops proving anything](test-loses-its-proof.md), [Write a generated test before the first review of a guard](../../backend/topics/guard-needs-generated-test.md)
