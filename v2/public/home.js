const account = document.getElementById('school-account');

async function showSession() {
  account.replaceChildren();
  try {
    const response = await fetch('/v2/api/session', { cache: 'no-store' });
    if (!response.ok) throw Error();
    const { enabled, email } = await response.json();
    if (!enabled) return;
    if (!email) {
      const link = document.createElement('a');
      link.href = '/v2/signin';
      link.textContent = 'School sign in';
      account.replaceChildren(link);
      return;
    }
    const logout = document.createElement('button');
    logout.textContent = 'Sign out of V2';
    logout.onclick = async () => {
      logout.disabled = true;
      try {
        const response = await fetch('/v2/api/logout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
        if (!response.ok) throw Error();
        try {
          localStorage.setItem('gsis-school-v2-session', 'logout:' + crypto.randomUUID());
        } catch {}
        location.replace('/v2/');
      } catch {
        logout.disabled = false;
        logout.textContent = 'Retry sign out';
      }
    };
    account.replaceChildren(email, logout);
  } catch {
    account.textContent = 'Refresh to check sign in';
  }
}
window.addEventListener('pageshow', showSession);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) showSession();
});
window.addEventListener('storage', (e) => {
  if (e.key === 'gsis-school-v2-session') showSession();
});
