# Verify exact class searches for every published Contacts subject

Model: Codex. Claimed 2 January 2027 at 16:15 Singapore on codex/v2-contacts-subject-names-461.

After PR 461. SRC 287 to 289. Include subject codes with spaces such as CCE EL. Check both search orders against the actual published classes and the two distinct CCE and EL columns. Preserve the phone controls, existing filters and defaults. Use synthetic contacts only.

## Result at 16:20 Singapore

A synthetic search for CCE EL 4R incorrectly returned a teacher for 4Rp. The two word parser had fallen through to partial text matching. Recognise a whole subject label at either end and compare the exact class in that column. CCE EL, CCE and EL are separate.

All 20 Contacts related service checks and 45 browser tests passed locally. An additional 360 pixel rehearsal used 158 synthetic staff, all 30 default subjects and seven extra labels. Displayed and checked 37 columns including FT. For the other 36 subjects, exercised 216 queries covering 3P, 4Rp and 4R in both word orders. No page overflow or browser errors. No live phone check.

Dot 458A on version 216 confirmed the new guidance for 4Rs in both orders on desktop, one teacher each for SS 4Rp and 3P SS, 158 active on clearing, and the OVERLORD panel reset. The new CCE EL correction awaits hosted verification. Roll back only the matching function to restore the earlier single word behaviour. No school data, permissions or notifications changed.
