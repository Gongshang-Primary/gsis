import {editor} from './classic-editor.js';
import {schoolStarts} from './stapler-timing-editor.js';

// A saved plan preview has no tab draft, editing token or mutation callback.
// Stay on the dates page so changing the date cannot start an edit.
export function previewPlan({page,ctx,day,live,close,fail,snapshot,version}) {
  let state,panel,closed=false;
  const selection=snapshot ? {snapshot,version} : {};
  const active=()=>!closed && live();
  async function read() {
    const next=await ctx.stapler({action:'read',date:day,...selection});
    if (!active()) return false;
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
