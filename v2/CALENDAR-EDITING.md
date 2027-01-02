# Editing the V2 calendar

Calendar opens in Weekly view. Select **Open Calendar menu** at the top left for Events, Weekly view and the other views available to your role. Select Events for the date grid or list. Close the menu with Escape or Close menu.

A standard account can suggest a missing event using the event form and track it in **My submissions**. The author can withdraw a pending request. An editor reviews it under **Submissions**. Adding it to the draft leaves publication to a separate decision. The standard menu excludes Stats, Parent publishing and Google calendars.

In **Edit event**, check the creator and most recent editor. **Not recorded** means a historical identity is unavailable.

An Admin can type directly into a **Day notes** cell. Press Shift+Enter for a new line. Enter or leaving the cell keeps the change in the local draft. Escape cancels the current edit. Choose Save and publish for staff to see the note. Its tooltip reads “For info. Not synchronised to Google Calendar”. Parent view also excludes day notes.

Anyone who can add or edit an event can enter **Notes**. Treat this text as staff information. After publishing, review the staff sync. The published Notes supply the event description on the staff Google Calendar. Parent sync uses **Parent details**. The existing Excel layout does not import or export Notes. Enter this field in the event editor.

The editor shows **Private notes from earlier versions** only when an event already has older private text. You can edit it separately. Removing the Event notes column leaves the saved text intact. In the editor’s Events list, **Export All** includes any older private planning notes. **Export Visible** omits them. Review the workbook before sharing it. Never copy private notes to the new field automatically. V2 keeps imported week and vacation markers in the draft and hides the generator instructions in the editor, grid, list and Excel export.

For changes to existing events, keep the hidden `_PlanRowId` column from Export All. Moving or renaming the event preserves its identity when the ID matches. Rows without IDs use date, start time and title. Resolve ambiguous matches or multiple updates to the same event before importing. Matched events keep their visibility. Unmatched rows, including unknown IDs, become hidden drafts. Check each one before unhiding. Its venue remains restricted to staff.

By default, the Weekend rule fills the whole Saturday and Sunday cell in grey, including empty space. An Admin can edit the fill and priority in Menu › Conditional Formatting.

In Events and Weekly view, orange PG means the event is cloned to Parent Calendar. The marker is a label. In Events, click a card to edit it. Drag a card with a mouse to move it in Events or Weekly view. Hold Ctrl or Option to copy. In Weekly view, press Alt+M on a focused card or hold and drag on touch to open Move or Copy. A copy is an independent event. Moving a single occurrence preserves its link to the series.

Choose Daily, Weekly or Custom weekdays in the event editor. Use a positive interval and either a count or an inclusive end date. A series stays within one calendar year. Edits default to one occurrence. Choose Entire series to edit all remaining occurrences. Check the preview for any removed dates. Deleting one leaves the other dates intact.

Apply changes updates the local draft. Save commits all changed years together. Discard reloads the shared version. Unsaved changes are isolated by account and tab and normally survive refresh within that tab. Save before closing the tab. Storage limits can prevent recovery. A conflicting save keeps the local draft for review. Copy any changes you need before discarding.

Check Date and Until, then From and To. Choose a Tag to show its bracketed prefix beside Event name. Enter the name once. Choose Repeat when needed. Select Choose venues. In Search venues, enter part of a name or unit number. Tick one or more results. You can also enter a custom location in Venue. Separate locations with a semicolon. Reserve rooms separately in Venues.

The event editor asks “Keep hidden from general staff? Usually used for tentative planning.” New events start hidden until the year has been published once. After that new events start visible for the next publication. Editing an existing event keeps its current setting. Clear the box to include a tentative event when it is ready. Save and publish the changes for teachers to see the new version. A parent event requires a parent title. Imported staff venues stay private when creating or extending a series.

## Teacher visibility and Google Calendar

Use the controls at the top right for the selected year.

1. Save shares work with editors. Teachers continue to see the last version published to them.
2. Publish shows teachers the saved version. Publish changes replaces it after review. Hidden events, private event notes and series settings stay out of the teacher version.
3. Hide from teachers removes the year from the teacher view. Editors keep the draft and last published version. No Google event changes.
4. Admins and Power Users can open Google calendars › Diagnostics. For each destination, choose Check configuration, then Test Google access. Reconciliation dry run compares the latest publication with Google without sending changes.
5. Sync staff and Sync parent open separate Helper reviews for Admins and Power Users. Both use the last published version, even when hidden from teachers. The parent review includes only events marked for parents. Review the destination and changes before confirming. Removing a Google event requires a separate removal selection.

Publishing or hiding does not recall information already viewed or copied. Existing Google events stay visible until changed in Google.

## Verification and rollback

Check a move and a copy in both grids. Confirm the second session sees no edit until Save. Exercise a conflicting Save and a separate field edit. Test a changed occurrence, deleted occurrence, updated series and a repeat crossing December. Inspect the parent view for staff notes. Measure interaction latency in Chromium with a full school calendar before making a speed claim.

Existing published years remain visible unless explicitly hidden. Before rollback check for hidden years. An older release may show a hidden version to teachers because it ignores the visibility field. Keep teacher access closed until the visibility checks are restored. Before rollback save or discard open drafts. Keep a backup of years containing recurrence metadata. Older editors may break series links by rewriting individual rows. Disable editing during rollback and verify published dates independently.

## Calendar revision 30 December 2026

The recurrence fix applies to new conversions and new dates. Before publishing older series, check Parent view for any staff venues already copied by an older editor. No migration or Google changes. If reverting this change, suspend series conversion and extension for imported events until the venue restriction is restored.

## Checking a local draft · 2 January 2027 SGT

In **Year setup**, use a name of up to 40 characters. Both dates must be in the selected year. A term can start and end on the same day. Another term can start the following day. Use up to 12 terms without overlap.

If a recovered draft has an incomplete term, the week view skips those week labels and shows a Year setup warning. Edit the affected term in the indicated year. Save becomes available after the terms are valid. Other edits remain in the local draft.

An **Entire series** edit checks the resulting times on each date, including occurrences you moved or shortened earlier. If the new start would fall after the end, the dialog identifies the affected date. Correct both times or edit that occurrence separately. Apply changes stages the edit. Save shares it. Publication and Google sync remain separate.
