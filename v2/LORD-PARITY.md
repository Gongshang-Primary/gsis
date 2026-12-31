# LORD V2 release candidate

30 December 2026, Singapore. SRC 174. PR 329 covers the V2 application. PR 327 covers the separate routing and migration tools. Do not assume a merge changed the production service.

## Release sequence

1. Check the V2 service suite, LORD browser scenarios, migration dry run and packaged file digests for the exact release. Preserve the current Worker version, its bindings and all three existing Pages deployment IDs.
2. Stage the V2 application without changing the original URLs. Keep outbound switches off, retain the existing proof relay, and verify a controlled owner booking and ad hoc return. Use the same mobile on return. This is a self declaration without SMS verification.
3. Verify active administrator mapping against the source and resolve Telegram configuration. Compare legacy rows to a fresh independent backup. Stop if the baseline, live roles or outbox changes. The migration tool covers the specific December baseline only.
4. Before copying data, pause legacy jobs, block direct legacy writes and hold V2 changes. Recheck all sources after the freeze. Use the guarded migration in PR 327. Check the archive digests and read back the fields. Never replay archived pending messages.
5. Use the staged gateway only after verification. Confirm each legacy landing page routes to its V2 counterpart. Test the marked receipt, declaration and ad hoc return links. A link must never perform a write.
6. Record the final cutover revision. Keep write access limited to one suite. If checks fail before V2 accepts new records, restore saved routes and the previous Worker version. If V2 has accepted new records, freeze both and reconcile new records before resuming legacy writes. Keep D1 audit, message claims and proof jobs.

## Operations

School accounts can reserve without an active Contacts profile. Delegated borrowers need a unique active school address. Batches contain up to 12 bookings. An admin can override a buffer with a reason. Overlaps are always blocked. A new request ID is needed when changing a previously accepted command.

Each cart supports 20 device groups and two accessory types. Collection is capped at the reservation. Partial returns remain outstanding until reconciled. A discrepancy needs an explanation. Production custody needs the proof relay. Drafts are scoped to the booking and collector, with a 24 hour restoration window. Review uncertain uploads before any retry.

The owner can report missing evidence after 30 minutes. A declared return or scheduled close leaves balances unverified and requires a physical check in OVERLORD. REIGN can close through today after 18:00 only when all eligible reservations, issues, physical balances and pending jobs are resolved. The browser verifies the three files in Drive. The Worker checks folder, file references, date, revision, role and ledger state. It stores a separate snapshot and preserves original transactions for audit. Old dates are locked for new bookings. STARLORD omits staff identities.

## Independent controls

All optional switches default off. Keep credentials in the existing Worker secret store. Never place tokens, contacts, evidence or real school rows in the repository.

* Email and proof use LORD_SCRIPT_AUDIENCE and LORD_SCRIPT_EMAIL. Admins can inspect stored proof through Drive with their existing permissions.
* WhatsApp needs the school sender, current approved catalogue, LORD_SCHOOL_AGREEMENT, LORD_WHATSAPP_ENABLED and verified LORD_V2_LINKS_READY routes. A receipt goes to the borrower. The return reminder goes to the collector. Missing photo declarations go to the borrower.
* LORD_ADHOC_LINKS_READY requires a verified ad hoc return gateway. Acceptance of the day’s relief duties covers a WhatsApp reminder for that day’s outstanding loan. A new ad hoc collection on an imported booking qualifies without replaying the receipt. LORD relies on the school’s duty agreement and the collector’s declared number. It does not independently check the relief roster. No mobile appears in the link or public view.
* LORD_FOLLOWUPS_APPROVED and LORD_DECLARATIONS_READY must both be enabled for exception prompts.
* Telegram needs LORD_TELEGRAM_BOT_TOKEN and LORD_TELEGRAM_CHAT_ID secrets and LORD_TELEGRAM_ENABLED. Verify the intended chat before activation.
* LORD_EVENING_CLOSE enables the Singapore evening check from 18:00. It excludes later reservations and isolated test records. It sends a summary only over enabled channels. A forced close does not assert physical receipt.

## LORD sign in choices

31 December 2026, Singapore. SRC 191. PR 338.

The signed out LORD page shows two equally sized controls. Gongshang teachers opens the official Google sign in control. Staff choose their school account there. Ad hoc relief teachers opens the existing collection and return page even if Google cannot load. The Staff workspace link is omitted on this page only.

Check both choices on narrow phones and desktop. Check keyboard access, repeated opening and a booking link with a query and fragment. A failed Google sign in must leave ad hoc collection available. Check the other modules keep their original links. Signing in must never create a booking or confirm a return.
