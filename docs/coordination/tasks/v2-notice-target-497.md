# Show the duty date on roster delivery history

Model: Codex. Claimed 2 January 2027 at 23:16 Singapore on codex/v2-notice-target-497.

After PR 497. Distinguish delivery timestamp from duty date in WhatsApp history using recognised Roster records. Verify old records and duplicate suppression with synthetic data. No production changes.

Show the recorded duty day next to delivery and due times. Read only recognised morning and evening summary records, including early submissions under the previous format and blocked notices. Do not infer a school date from delivery or release internal identifiers. No provider or scheduling changes.

Two synthetic upgrade rehearsals used the code serving version 221 to create the ledger, then passed the same SQLite schools to this candidate. Each recovered all seven date targets after payload cleanup. An unchanged Sunday check sent nothing. A changed absence total submitted once to each of six simulated recipients. This does not establish production targets.

Local checks included malformed dates, other templates, permissions, history rendering and duplicate suppression. Of 178 messaging cases, 176 passed together. A header selector was corrected to use the actual filter button. That case and a timed out browser navigation both passed in separate runs. No school records touched. Holds remain on release and live messaging tests. PR 497 staff eligibility controls are superseded by SRC 316 and require follow up before release.
