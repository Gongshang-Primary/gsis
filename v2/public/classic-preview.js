import {editor} from './classic-editor.js';
import {schoolStarts} from './stapler-timing-editor.js';

// A saved plan preview has no tab draft, editing token or mutation callback.
// Stay on the dates page so changing the date cannot start an edit.
export function previewPlan({page,ctx,day,live,close,fail,snapshot,version,upload}) {
  let state,panel,closed=false;
  const selection=upload || (snapshot ? {snapshot,version} : {});
  const active=()=>!closed && live();
  async function read() {
    const next=await ctx.stapler({action:'read',date:day,...selection});
    if (!active()) return false;
    if (upload) {
      if (!next.previewUpload || next.initialised || next.date!==day || next.revision!==upload.revision ||
          (upload.previewSource && next.retainedVersion!==upload.version))
        throw Error('The upload is unavailable. Refresh this date.');
      // Only this in memory preview treats the upload as a starting grid.
      Object.assign(next,{initialised:true,fromDayTimetable:true,startLinksVerified:true,
        startLessons:next.lessons,initialClasses:next.emptyClasses || [],initialTiming:{starts:next.schoolPeriodStarts}});
    }
    if (!next.initialised || next.date!==day ||
        (snapshot && (next.version!==version || next[snapshot+'Version']!==version)))
      throw Error('The saved plan is unavailable. Refresh suspension dates.');
    const starts=schoolStarts(ctx);
    if (next.schoolPeriodStarts && starts.some((time,p)=>time!==next.schoolPeriodStarts[p]))
      throw Error('School times changed. Refresh Roster before previewing the plan.');
    state={...next,starts:next.starts ?? starts,canEdit:false,canConfirm:false};
    return true;
  }
  async function refresh(check) {
    try { return await check(); }
    catch(error) {
      if (active()) {
        close();
        fail(error.message);
      }
      throw error;
    }
  }
  return {
    async render() {
      if (!await read()) return;
      panel=editor({
        page,live:active,preview:true,leave:close,read:()=>state,pending:()=>null,
        transact:action=>action==='read' && refresh(read),
        absences:online=>refresh(()=>ctx.stapler({action:'absences',date:day,...selection,
          version:online.version,reviewedStarts:online.schoolPeriodStarts})),
      });
      await panel.render();
    },
    close() {
      closed=true;
      panel?.close();
      state=null;
    },
  };
}
