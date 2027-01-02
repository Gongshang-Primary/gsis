# Keep tentative relief out of shared meeting availability

Model: Codex. Claimed 3 January 2027 at 00:19 Singapore on codex/v2-meeting-release-503.

After PR 503. SRC 342. Project only lessons, real absences and released relief into meeting availability across roles. Keep operational constraints in Assign Relief. Test hidden and changed decisions.

SRC 342 supersedes the earlier draft signal for meetings. Check Availability reads real absences and only the released relief periods alongside the saved or applied timetable. A draft, pending arrangement or withheld release cannot block time, even for a duty officer. Operational allocation checks remain separate. No publication, migration, message or configuration change.

106 service and interface checks passed, including all four access profiles before and after a draft change, withholding, release and withdrawal. All eight availability browser checks passed. Six of seven phone, desktop and weekly timetable checks passed together. One initial baseline status check timed out. That case passed alone at the same limit in 6.8 seconds, covering both weeks for a teacher, class and TG. Recheck the served selection and CSV with Dot. Keep this change on rollback to avoid disclosing tentative work.

Earlier PR 503 verified seven edits under two local roles, but a separate delayed pointer probe found the old selection can stay active after a fast save. Hold manual deployment for the correction.
