# Let an approved planner apply only the sponsored timetable

Model: Codex. Claimed 3 January 2027 at 00:43 Singapore on codex/v2-stapler-approved-apply-507.

After PR 507. Owner voice 547. Add explicit scoped Apply without manager powers, keep plan confirmation separate from operational activation, preserve checks, review counts and audit actor and exact approval. Browser and service tests with synthetic data only. Material email relay work follows separately. No production actions or live messages.

The approval screen explicitly includes Apply for the approved plan and date. The server verifies the grant, date, lease, version, revision and clock, rebuilds the day and validates it without adding a duty role. Earlier approvals cannot acquire extra authority. The planner receives a cancellation count on the confirmed version without private attendance or room details. Confirmation and activation keep separate records with their actual actor and the approval. Staff relief publication is unchanged.

PR 507 failed the hosted recovery inventory check. This change registers the scoped grants and action evidence and validates them in rehearsal. 1,610 local service tests passed plus 142 recovery tests and the new revocation rehearsal. The latter checked a successful restore and rejected a substituted actor, a different date and an unrelated starting version. Both Chromium confirmation and activation paths passed. A separate built local Worker test applied the version without giving the planner duty status or publishing relief. Its initial assertions used the wrong date and status display strings. It passed with the real date element and applied revision label.

Stacked on #507. Do not release #507 on its own. Draft for Claude review. No production data changes or staff messages. Sponsor email, existing cover reconciliation and special day activation remain separate. Rollback requires preserving the new tables and freezing planning writes pending a permissions review.
