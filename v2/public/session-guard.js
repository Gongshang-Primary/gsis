// Cross-tab notifications carry no credentials or user details. The Worker
// remains authoritative for each module's role, including after a promotion.
const marker = 'gsis-school-v2-session';
export function sessionChanged(action = 'changed') {
  if (action==='logout') window.dispatchEvent(new Event('gsis-session-ended'));
  try {
    localStorage.setItem(marker, action + ':' + crypto.randomUUID());
  } catch {
    // Storage can be disabled. Visibility and periodic checks still run.
  }
}

let clearing = false;
export function clearSession() {
  if (clearing) return;
  clearing = true;
  window.dispatchEvent(new Event('gsis-session-ended'));
  document.body.replaceChildren();
  location.reload();
}

export function watchSession(module, user, clear = clearSession) {
  if (!user?.email) return;
  const check = async () => {
    try {
      const response = await fetch('/v2/api/session?module=' + encodeURIComponent(module), {
        cache: 'no-store',
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) return;
      const current = await response.json();
      if (current.enabled && (current.email !== user.email || current.role !== user.role)) clear();
    } catch {
      // Offline is not a confirmed change of account. Check again on reconnect.
    }
  };
  const visible = () => {
    if (!document.hidden) check();
  };
  window.addEventListener('storage', (e) => {
    if (e.key !== marker) return;
    if (e.newValue?.startsWith('logout:')) clear();
    else check();
  });
  window.addEventListener('online', check);
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) check();
  });
  document.addEventListener('visibilitychange', visible);
  setInterval(visible, 60000);
}
