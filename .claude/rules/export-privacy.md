---
paths:
  - "backend/export_utils.py"
  - "backend/share_*.py"
  - "backend/merge_import.py"
  - "backend/gedcom_*.py"
  - "frontend/src/components/Share*.tsx"
  - "frontend/src/shareRules.ts"
  - "frontend/src/components/ExportModal.tsx"
  - "frontend/src/components/TreeExportModal.tsx"
  - "frontend/src/components/MergeModal.tsx"
---

# Export, merge and sharing

Moved verbatim from CLAUDE.md; loads when a file matching `paths` is read. Share and export **endpoints** live in `main.py`, which does not load this file — open it yourself when you touch them.

## Traps — mistakes here leak data

- Streaming a ZIP without `NonSeekableWriter` produces a silently corrupt archive on Windows.
- **Two features that delete from the same tables need one list of those tables.** Share-profile content strips and living-person redaction answer different questions and do the same work underneath, so `_redact_persons` is built from the same `_strip_*` helpers `apply_content_strips` dispatches to. Keeping them as separate copies is how a table gets added to one and forgotten in the other, and here that is a leak rather than a bug.
- **An empty selection is not the absence of one.** `build_export_db` reads `person_ids=None` as "no person filter" and `person_ids=[]` as "keep nobody". Testing truthiness instead of `is not None` collapses the two and turns a profile that selects nobody into an export of the entire family — the worst outcome this code has. The same trap sits in `api.ts` (`if (personIds?.length)` omits the parameter) and in a FastAPI `Query(default="")`, where absent and empty arrive as the same string.
- **"Which photos travel" and "who is named on them" are different questions.** The first comes from the cluster derivation at the top of `build_export_db`; the second from whether a cluster keeps its `person_id`. A change made in the wrong one is silent: narrowing the second gives the user unlabelled faces rather than a smaller archive, and narrowing the first without keeping the second wide delivers photographs with half the family anonymous.
- **Kinship distance is measured over blood links only.** `Tree.blood` in `share_filter.py` holds parent and child edges; marriages are not steps. Counting a marriage as one hop makes a spouse's entire family rank nearer than one's own cousins, which is not what anybody means by "close relative". Spouses are added afterwards at their partner's degree, without walking on from them.
- **Redaction is not deletion, and the photographs are the part that gets missed.** A redacted person's columns are blanked in `_redact_persons`, but their pictures are governed by the *cluster* derivation much earlier in `build_export_db`. Blanking the row after their cluster has already pulled every photo of them into the archive redacts nothing — which is why `redact_person_ids` is subtracted from the cluster list too. Anything else hanging off a person by a route other than `person_id` has the same shape.
- **The obvious "is this person alive?" test hides most of a genealogy.** "No death year" is not "living": in an old tree most people's deaths were never written down. The birth year has to be checked too (`is_living` in `share_filter.py`). The tree tab's older `excludeLiving` checkbox had this bug and would drop people born in the 1800s from an export meant to be *about* them.
