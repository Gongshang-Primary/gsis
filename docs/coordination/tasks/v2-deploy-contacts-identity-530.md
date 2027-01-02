# Preserve absent and inactive Contacts identities through publication

Model: Codex. Claimed 3 January 2027 at 02:58 Singapore on codex/v2-deploy-contacts-identity-530.

After PR 530. Fix status regression for omitted staff, signup fields, changed appointments and incomplete matches. Test synthetic only. No live contact edits, rollout or messages.

After #530. Correct Basic Name comparison for independent staff. Preserve inactive status when omitting staff, detect missing previously linked profiles and invalidate stale reviews after directory tracking repair. Compare appointment identities, names, acting flags and the actual officer choices. New teachers can have a draft preferred name. The administrator sees previous preferences. Do not promote staff from a role label.

216 tests including 14 independent checks, 10 additional independent tests, one real local Worker check and seven browsers passed. A diagnostic expecting a restored plan to get past review now stops earlier at the missing teacher check, also covered by the new passing regression. No live edits or sends. Progress, pending response handling and new draft prompt remain work for the next Contacts change.
