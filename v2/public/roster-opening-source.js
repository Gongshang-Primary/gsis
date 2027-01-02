import { plusDays } from './suite-calendar-ui.js';
import { requireThat } from './suite-roster-policy.js';

export const openingHeader = ['Teacher','Cumulative quota to date (periods)',
  'Cumulative relief done to date (periods)','As of date'];
export const openingEligible = p => p.active !== false && !['Daily ad hoc','Excluded'].includes(p.group);
const plain = value => typeof value === 'string' && value.trim() && value.length <= 200 && !/[\x00-\x1f]/.test(value);
const amount = n => Number.isSafeInteger(n) && n >= 0 && n <= 9999;

function parseRows(text) {
  const delimiter = text.includes('\t') ? '\t' : ',';
  const rows = [];
  let record = [], value = '', quoted = false, closed = false;
  for (let i = 0; i <= text.length; i++) {
    const char = text[i] ?? '\n';
    if (quoted) {
      if (char !== '"') value += char;
      else if (text[i+1] === '"') { value += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (char === delimiter || char === '\r' || char === '\n') {
      record.push(value.trim());
      value = '';
      closed = false;
      if (char !== delimiter) {
        if (record.some(Boolean)) rows.push(record);
        record = [];
      }
    } else if (char === '"' && !closed && !value.trim()) quoted = true;
    else {
      requireThat(char !== '"' && (!closed || !char.trim()),'Check the quotes in the pasted table.');
      value += char;
    }
  }
  requireThat(!quoted, 'Close the last quoted cell.');
  return rows;
}

// Manually pasted rows can omit the date. A file or Classic header must
// identify the cutoff on every row. Never infer it from a download name.
export function openingSource(text,date,file=false) {
  requireThat(typeof text === 'string' && text.length <= 200000, 'Paste up to 512 teachers.');
  const rows = parseRows(text.replace(/^\uFEFF/,''));
  const classic = JSON.stringify(rows[0]) === JSON.stringify(openingHeader);
  if (classic) rows.shift();
  else if (/^(teacher|teacher name|name)$/i.test(rows[0]?.[0]) && !/^\d+$/.test(rows[0]?.[1]))
    throw Error('Use the original Opening balances CSV headings or paste the data rows only.');
  const through = plusDays(date,-1);
  const manual = !classic && !file;
  const matrix = rows.map((cells,i) => {
    const [name,quota,given,asOf] = cells;
    requireThat([3,4].includes(cells.length) && [quota,given].every(v => /^\d{1,4}$/.test(v)),
      'Check row ' + (i+1) + '. Use a name, annual quota and relief done, both from 0 to 9999.');
    requireThat((manual && !asOf) || (asOf === through && asOf.slice(0,4) === date.slice(0,4)),
      'Check row ' + (i+1) + '. Use balances through ' + through + ' in the same year.');
    return [name, '', given, quota];
  });
  const source = classic ? 'Classic CSV' : file ? 'Dated file' : 'Manual entry';
  return {matrix,source:file?'csv':'paste',dated:rows.every(r=>!!r[3]),reference:'',caption:source + ' · ' + (rows.some(r=>!r[3]) ? 'Cutoff not supplied for every row' : 'Through '+through) +
    ' · Matched by name only. Check each teacher.'};
}

export function readOpeningPaste(text,date) {
  return openingSource(text,date).matrix;
}

// The read-only archive projection is a proposal. History, daily reports,
// ordinary statistics and raw operational backups are not opening balances.
export function openingProposal(text,date) {
  let result;
  try { result=JSON.parse(text); } catch { throw Error('Choose a valid Classic opening proposal JSON file.'); }
  const data=result?.data, through=plusDays(date,-1);
  requireThat(result?.ok === true && data?.proposed === true && data.archive?.readOnly === true &&
    plain(data.archive.id) && Array.isArray(data.rows) && data.rows.length && data.rows.length <= 512,
    'Choose a Classic opening proposal from a read only archive.');
  requireThat(data.archive.throughDate === through && through.slice(0,4) === date.slice(0,4),
    'Use a proposal through '+through+' in the same year.');
  const seen=new Set();
  const matrix=data.rows.map((r,i)=>{
    requireThat(plain(r?.staffId) && !seen.has(r.staffId) && plain(r.name) &&
      r.year === date.slice(0,4) && r.asOfDate === through && amount(r.cumulativeDone) && amount(r.cumulativeQuota),
      'Check the teacher ID, cutoff and whole balances in proposal row '+(i+1)+'.');
    seen.add(r.staffId);
    return Object.assign([r.name,'',String(r.cumulativeDone),String(r.cumulativeQuota)],{rowId:r.staffId});
  });
  return {matrix,source:'proposal',dated:true,reference:data.archive.id.trim(),caption:'Classic archive proposal · Through '+through+' · Matched by teacher ID and name. Archive origin unverified. The file does not verify completion.'};
}
