import { el, button } from './ui.js';
import { prepareDrive } from './suite-drive.js';

export async function helperSetup(root, ctx, api) {
  const status = el('p', 'Preparing Google sign in…');
  status.setAttribute('role','status');
  const back = el('a','Back to Calendar');
  back.href = './';
  const connect = button('Connect Helper', () => {
    connect.disabled = true;
    status.textContent = 'Waiting for Google approval…';
    const finish = (message) => {
      status.textContent = message;
      connect.disabled = false;
    };
    try {
      google.accounts.oauth2.initCodeClient({
        client_id: ctx.helperClientId,
        scope:'openid email https://www.googleapis.com/auth/calendar.events',
        include_granted_scopes:false,
        login_hint:ctx.user.email,
        ux_mode:'popup',
        error_callback:()=>finish('Google sign in closed. No change confirmed.'),
        callback:async ({code})=>{
          if (!code) return finish('Google access was not granted.');
          try {
            await api('helper',{operation:'connect',expectedActor:ctx.user.email,code});
            finish('Helper connected. No events sent.');
          } catch (error) { finish(error.message); }
        },
      }).requestCode();
    } catch { finish('Google sign in unavailable. Reload this page.'); }
  },'primary');
  connect.disabled = true;
  root.replaceChildren(el('h2','Calendar sync setup'),el('p','Use ' + ctx.user.email +
    ' to allow ongoing Google Calendar event access. Calendar Admins or Power Users will review and confirm changes before Helper sends them to the school or parent calendar.'),
    connect,status,back);
  try {
    await prepareDrive();
    connect.disabled = false;
    status.textContent = 'Choose the Helper account in Google.';
  } catch (error) { status.textContent = error.message; }
}
