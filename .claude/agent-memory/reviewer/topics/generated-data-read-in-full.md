---
id: generated-data-read-in-full
type: mistake
confidence: high
last-used: 2026-12-21
evidence: research-library/papers/damsted-2018.yaml:32; commit 0795fca
---
# Read model-written data in full against its source

A model-drafted claim context passed validation (not empty, under the maximum length) but stopped mid-sentence. Another one made a sport claim that its paper does not support. Length and empty checks catch neither. When a diff commits generated text to data files, read each item against its source.

A related case: a sentence-end regex that places citation chips must allow the closers that `frontend/lib/markdown.tsx` renders (bold, italic, curly quotes) between the stop and the space (low confidence, from the review of 33157d6).

See also: [A test or gate that quietly stops proving anything](test-loses-its-proof.md)
