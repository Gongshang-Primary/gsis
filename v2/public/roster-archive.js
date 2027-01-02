import { el } from './ui.js';

// Classic owns the archive session, access rules and coverage dates.
// Its page opens on My relief history and accepts no view parameters.
export function archiveLink(view) {
  const note=el('p',null,'hint');
  const link=el('a','View earlier Google history (read only)');
  link.href='https://roster.gsps.edu.sg/archive.html';
  link.target='_blank';
  link.rel='noopener noreferrer';
  note.append(link,'. Official Roster opens in a new tab. ');
  if (view) note.append('In the archive, choose '+view+'. ');
  note.append('Viewing the archive leaves V2 figures unchanged.');
  return note;
}
