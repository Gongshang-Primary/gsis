// The guest route works before Google sign in. Keep both entrances identical.
// Static markup only. No account or booking data crosses this boundary.
export const reliefEntry = `<style>
a.lord-relief-entry{display:grid;grid-template-columns:28px minmax(0,1fr) 18px;align-items:center;gap:12px;margin:16px 0;padding:16px;border-radius:14px;color:white;background:#075d60;text-decoration:none;line-height:1.35;text-align:left;white-space:normal}
a.lord-relief-entry:hover{background:#03494d}
a.lord-relief-entry:focus-visible{outline:3px solid #1558bc;outline-offset:4px}
.lord-relief-entry strong,.lord-relief-entry small{display:block}
.lord-relief-entry strong{font-size:17px}
.lord-relief-entry small{margin-top:4px;font-size:14px;color:#e3faf7;font-weight:400}
.lord-relief-entry svg{width:100%;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
</style>
<a class="lord-relief-entry" href="/v2/lord/adhoc">
<svg aria-hidden="true" viewBox="0 0 28 32"><rect x="4" y="2" width="20" height="28" rx="3"/><path d="M13 26h2M9 12h10l-3-3m3 9H9l3 3"/></svg>
<span><strong>Ad hoc relief teachers</strong><small>Collect or return devices booked by staff. Use your name and mobile number. No Google sign in needed.</small></span>
<svg aria-hidden="true" viewBox="0 0 18 18"><path d="M2 9h14m-6-6 6 6-6 6"/></svg>
</a>`;
