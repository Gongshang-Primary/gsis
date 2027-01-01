import { rememberEvidence } from './roster-history-evidence.js';
import { excelLibrary } from './excel.js';
import { requireThat } from './suite-roster-policy.js';
import { checkWeek, coverageKinds, historyDates, validStamp } from './roster-history.js';

const daily='Total Absences and Relief — by Date';
const matrix='Relief Statistics — by Teacher and Date';
const weekly='Imported weekly relief — separate from daily activity';
const fairness='Cumulative percentage of relief done R%';
const titles=new Map([
  [daily,['Date','Absent teachers','Known absent periods','Unknown period totals','Relief periods','Combine periods',
    'Recorded completed relief','Recorded completed Combine','Cumulative teacher-days','Cumulative relief','Cumulative Combine','Coverage']],
  [matrix,['Teacher','Range relief','Range Combine']],
  [weekly,['Teacher','Week starts','Week ends','Imported completed R periods','Range coverage']],
  [fairness,['Rank','Teacher','Relief done','Committed','R entitlement','R% done','Last relief date','Ranking basis']],
]);
const count=n=>Number.isSafeInteger(n) && n>=0 && n<=10000000;
const teacher=s=>typeof s==='string' && s.trim() && s.length<=180 && !/[\r\n\t]/.test(s);
const nameKey=name=>String(name).trim().normalize('NFKC').replace(/\s+/g,' ').toLowerCase();
function day(value) {
  requireThat(value instanceof Date && Number.isFinite(value.getTime()) && value.getTime()%86400000===0,
    'Use the original Excel dates from Classic.');
  return value.toISOString().slice(0,10);
}

// The original Classic exporter writes six stored XML parts. Only admit the
// original format, with bounded sizes before asking ExcelJS to read the sheet.
export async function historyWorkbook(bytes) {
  let book;
  try {
    if (!window.JSZip) await import('./roster-asc-jszip.min.js');
    const zip=await window.JSZip.loadAsync(bytes);
    const parts=['[Content_Types].xml','_rels/.rels','xl/workbook.xml','xl/_rels/workbook.xml.rels',
      'xl/styles.xml','xl/worksheets/sheet1.xml'];
    requireThat(Object.keys(zip.files).length===parts.length && parts.every(path=>{
      const data=zip.file(path)?._data;
      return data?.compression.magic==='\0\0' && data.uncompressedSize===data.compressedSize &&
        data.uncompressedSize<=(path.endsWith('sheet1.xml') ? 12000000 : 200000);
    }));
    const lib=await excelLibrary();
    book=new lib.Workbook();
    await book.xlsx.load(bytes);
  } catch { throw Error('Choose an original Statistics Excel export from Classic.'); }
  return readHistorySheet(book);
}

export function readHistorySheet(book) {
  const [sheet]=book.worksheets;
  requireThat(book.worksheets.length===1 && sheet?.rowCount<=5016 && sheet.columnCount<=735 &&
    sheet.rowCount*sheet.columnCount<=250000,'Choose one Classic Statistics sheet with a shorter date range.');
  const rows=Array.from({length:sheet.rowCount},(_,i)=>{
    const row=sheet.getRow(i+1);
    return Array.from({length:row.cellCount},(_,j)=>{
      const v=row.getCell(j+1).value;
      // Classic exports a missing last date as an empty Excel cell.
      // Keep required dates and numeric evidence strict in every report.
      if (v===null && i>0 && j===6 && sheet.getCell('G1').value===titles.get(fairness)[j]) return '';
      requireThat(v instanceof Date || ['string','number'].includes(typeof v),
        'Choose the original report with plain values and no formulas.');
      return v;
    });
  });
  const separator=rows.findIndex(r=>!r.length);
  const metadata=['Report','Start date','End date','Relief figures','Checked at (UTC)','Coverage','Column filters'];
  const notes=rows.slice(separator+1);
  requireThat(separator>=2 && notes.length>=metadata.length &&
    notes.every(([key],i)=>notes[i].length===2 && key===(metadata[i] || 'Coverage note')),
    'The Classic report details are missing or changed.');
  const [title,start,end,mode,checkedAt,coverage,filters,...warnings]=notes.map(r=>r[1]);
  requireThat(titles.has(title),'Use the by Date, matrix, weekly or R% Excel export.');
  const from=day(start),to=day(end),dates=historyDates(from,to);
  requireThat(validStamp(checkedAt) && typeof coverage==='string' && coverage &&
    warnings.every(s=>typeof s==='string'),'Check the Classic report timestamp and coverage.');
  requireThat(filters==='None','Clear all Classic column filters before exporting.');
  requireThat(mode===(title===fairness ? 'Allocator fairness, completed work plus commitments' : 'Scheduled + recorded completed'),
    'Choose scheduled and recorded completed activity in Classic.');
  const header=[...titles.get(title)];
  if (title===matrix) for (const date of dates) header.push(date+' Relief',date+' Combine');
  const values=rows.slice(1,separator);
  requireThat(JSON.stringify(rows[0])===JSON.stringify(header) && values.every(row=>row.length===header.length),
    'The Classic report columns or dates changed.');
  const details=new Map(),weeklyRows=[];
  const result={source:title,from,to,checkedAt,days:[],weeks:[],warnings:warnings.length};
  if (title===fairness) {
    const ranks=new Set();
    result.ranking=values.map(([rank,name,done,committed,quota,percent,last,basis])=>{
      const lastDate=last==='' ? '' : day(last);
      requireThat(teacher(name) && count(rank) && rank>0 && rank<=values.length && !ranks.has(rank) &&
        [done,committed,quota,percent].every(n=>Number.isFinite(n) && n>=0) && quota>0 &&
        (!lastDate || (lastDate>=from && lastDate<=to)) && ['Annual','Weekly SRE'].includes(basis),
        'Check the Classic ranking and quota evidence.');
      if (basis==='Annual') requireThat(Math.abs(percent-100*(done+committed)/quota)<1e-8,
        'The annual percentage disagrees with the relief, commitments and entitlement.');
      ranks.add(rank);
      return {rank,name,done,committed,quota,percent,last:lastDate,basis};
    }).sort((a,b)=>a.rank-b.rank);
    requireThat(result.ranking.every((r,i)=>!i || result.ranking[i-1].percent<=r.percent),
      'The Classic ranks disagree with the percentages.');
    return rememberEvidence(result,details,weeklyRows);
  }
  const counts=new Map();
  for (const term of coverage.split('; ')) {
    const [,n,key]=/^(\d+) ([a-z-]+) days?$/.exec(term) || [];
    requireThat(coverageKinds.includes(key) && !counts.has(key) && +n>0,'Check the Classic date coverage.');
    counts.set(key,+n);
  }
  requireThat([...counts.values()].reduce((a,b)=>a+b,0)===dates.length,'The coverage does not match the date range.');
  if (title===weekly) {
    const seen=new Set();
    for (const [name,a,b,periods] of values) {
      const week=day(a), end=day(b), key=JSON.stringify([nameKey(name),week]);
      requireThat(teacher(name) && !seen.has(key),'Check repeated names or weeks in Classic.');
      seen.add(key);
      checkWeek(week,end,periods,from,to);
      result.weeks.push({week,end,periods});
      weeklyRows.push({name,week,end,periods});
    }
    return rememberEvidence(result,details,weeklyRows);
  }
  // An Excel warning about unresolved duties has no per-day identifiers.
  // Never present those activity counts as a complete comparison.
  const unknown=warnings.some(s=>/unconfirmed|confirmation/i.test(s));
  if (title===daily) {
    const byDate=new Map(values.map(r=>[day(r[0]),r]));
    requireThat(values.length===dates.length,'Check the number of dates in the report.');
    let absences=0,cover=0,combine=0;
    for (const date of dates) {
      const row=byDate.get(date);
      requireThat(row && row.slice(1,11).every(count) && row[6]<=row[4] && row[7]<=row[5] &&
        counts.get(row[11])>0,'Check the totals and coverage on '+date+'.');
      counts.set(row[11],counts.get(row[11])-1);
      absences+=row[1]; cover+=row[4]; combine+=row[5];
      requireThat(row[8]===absences && row[9]===cover && row[10]===combine,
        'Cumulative figures disagree on '+date+'.');
      result.days.push({date,absent:row[1],relief:row[4],combined:row[5],recorded:row[6]+row[7],coverage:row[11],unknown});
    }
  } else {
    for (const date of dates) details.set(date,{matrix:[]});
    const verified=[...counts.keys()].every(k=>k==='tracked' || k==='preserved');
    result.days=dates.map(date=>({date,relief:0,combined:0,coverage:verified?'tracked or preserved':'unknown',unknown}));
    const seen=new Set();
    for (const [name,total,both,...pairs] of values) {
      requireThat(teacher(name) && !seen.has(nameKey(name)) && [total,both,...pairs].every(count),
        'Check the teacher matrix for repeated names or invalid counts.');
      seen.add(nameKey(name));
      let relief=0,combined=0;
      for (const [i,row] of result.days.entries()) {
        relief+=pairs[2*i]; combined+=pairs[2*i+1];
        row.relief+=pairs[2*i]; row.combined+=pairs[2*i+1];
        details.get(row.date).matrix.push([name,pairs[2*i],pairs[2*i+1]]);
      }
      requireThat(relief===total && combined===both,'The matrix totals disagree with the daily cells.');
    }
  }
  return rememberEvidence(result,details,weeklyRows);
}
