// The guest route works before Google sign in. Keep both entrances identical.
// Static markup only. No account or booking data crosses this boundary.
const entryStyle = `<style>
:is(a,button).lord-relief-entry{display:grid;grid-template-columns:28px minmax(0,1fr) 18px;align-items:center;gap:12px;margin:16px 0;padding:16px;border-radius:14px;color:white;background:#075d60;text-decoration:none;line-height:1.35;text-align:left;white-space:normal}
:is(a,button).lord-relief-entry:hover{background:#03494d}
:is(a,button).lord-relief-entry:focus-visible{outline:3px solid #1558bc;outline-offset:4px}
.lord-relief-entry strong,.lord-relief-entry small{display:block}
.lord-relief-entry strong{font-size:17px}
.lord-relief-entry small{margin-top:4px;font-size:14px;color:#e3faf7;font-weight:400}
.lord-relief-entry svg{width:100%;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
</style>`;
const arrow = `<svg aria-hidden="true" viewBox="0 0 18 18"><path d="M2 9h14m-6-6 6 6-6 6"/></svg>`;
export const reliefEntry = `${entryStyle}
<a class="lord-relief-entry" href="/v2/lord/adhoc">
<svg aria-hidden="true" viewBox="0 0 28 32"><rect x="4" y="2" width="20" height="28" rx="3"/><path d="M13 26h2M9 12h10l-3-3m3 9H9l3 3"/></svg>
<span><strong>Ad hoc relief teachers</strong><small>Collect or return devices booked by staff. Use your name and mobile number. No Google sign in needed.</small></span>
${arrow}
</a>`;

// Signed out only. The school card reveals Google's own sign-in control.
// Matching flexible tracks keep the two entrances equal as the labels wrap.
export const lordEntries = `<style>
.lord-entries{display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:1fr auto 1fr;row-gap:7px;margin-top:20px}
.lord-entries .lord-relief-entry{margin:0;box-sizing:border-box;width:100%;border:0;font-family:inherit;cursor:pointer}
.lord-entries a{grid-row:3}
.lord-entries button[aria-expanded=true] svg:last-child{transform:rotate(90deg)}
.lord-entries #googleButton:not([hidden]){display:flex;justify-content:center;margin:7px 0;min-height:40px}
.lord-entries #googleButton{grid-row:2}
#error:empty{margin:0}
@media(max-width:420px){
  .lord-entries .lord-relief-entry{grid-template-columns:22px minmax(0,1fr) 14px;gap:8px;padding:12px}
  .lord-entries .lord-relief-entry strong{font-size:16px}
}
</style>
<div class="lord-entries">
<button id="lordTeacherEntry" class="lord-relief-entry" type="button" aria-expanded="false" aria-controls="googleButton">
<svg aria-hidden="true" viewBox="0 0 28 32"><path d="m2 11 12-7 12 7v15H2zm8 15v-9h8v9M6 15v3m16-3v3"/><circle cx="14" cy="11" r="2"/></svg>
<span><strong>Gongshang teachers</strong><small>Login using your @gsps.edu.sg accounts here</small></span>
${arrow}
</button>
<div id="googleButton" hidden></div>
${reliefEntry}
</div>`;
