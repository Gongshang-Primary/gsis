// Identical local instructions for Roster, both standalone planners and print.
// Keep the address as text so offline files need no navigation or remote assets.
export const ascGuideHTML = `<details class="asc-guide">
<summary>How to export from aSc / EduPage</summary>
<ol>
<li>Open <strong>gsps.edupage.org</strong>. Select <strong>Timetable online</strong> and choose the timetable you need.</li>
<li>Select <strong>Export</strong>. Choose <strong>XLS</strong>, then <strong>Summary timetable of teachers</strong>.</li>
<li>Select <strong>Change</strong>. Set the five rows in this order.
<ol><li>Subject</li><li>Class</li><li>Classroom</li><li>Group</li><li>Time</li></ol></li>
<li>Set <strong>Background Color</strong> to the dash option. Confirm and download the original <strong>.xls</strong> file.</li>
<li>Import that file here. Check the timetable week, date and teacher names before saving.</li>
</ol>
<p>Older four row files also work. Keep the first four rows in the same order and omit Time. Roster uses the period numbers for scheduling.</p>
</details>`;

export function ascGuide() {
  const holder = document.createElement('template');
  holder.innerHTML = ascGuideHTML;
  return holder.content.firstElementChild;
}
