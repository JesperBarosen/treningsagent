---
id: test-loses-its-proof
type: mistake
confidence: med
last-used: 2026-12-20
evidence: backend/tests/test_research.py:44; backend/research.py:108; backend/tests/test_coach_history.py:95; backend/tests/test_research_rerank.py:196
---
# A test or gate that quietly stops proving anything

Four findings from Dec 18 to 20:

- A dropped assertion was the only proof that the vector half of hybrid search worked. Ask what each removed assertion proved.
- A new gate keyed on its own output also skipped for empty input, so that case took the old path. Check the empty-input case.
- A test with fixed seed dates called code that uses today with a day window. Ask for dates relative to today, or an injected today.
- Patching `time.monotonic` through the module patches it for the whole process. Suggest an injected clock (low confidence).

See also: [A negative assertion before a timer cannot fail](timer-negative-assertion.md)
