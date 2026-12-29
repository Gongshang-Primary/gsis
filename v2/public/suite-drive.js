// Browser-only Google Drive client. Credentials live in this tab's memory.
// Private evidence and school-visible publications use separate exports.
const scope = 'https://www.googleapis.com/auth/drive.file';
const endpoint = 'https://www.googleapis.com';
const gisURL = 'https://accounts.google.com/gsi/client';
const fields = 'id,trashed,shared,sha256Checksum,size,parents';
const fileKey = /^[a-zA-Z0-9_.:-]{1,100}$/;
const driveId = /^[a-zA-Z0-9_-]{5,200}$/;
let credential, loading;
const pending = new Map();

export function hasDrive(email) {
  if (credential && Date.now() >= credential.until) credential = undefined;
  return !!credential && credential.email === email?.toLowerCase();
}
export function disconnectDrive() {
  credential = undefined;
}
export function prepareDrive() {
  if (globalThis.google?.accounts?.oauth2) return Promise.resolve();
  if (!loading)
    loading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.async = true;
      script.src = gisURL;
      script.onload = () => resolve();
      script.onerror = () => {
        loading = undefined;
        reject(Error('Google sign in is unavailable. Retry or download a local copy.'));
      };
      document.head.append(script);
    });
  return loading;
}
async function api(token, path, params, init = {}) {
  const url = endpoint + path + '?' + new URLSearchParams(params);
  const res = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(30000),
    redirect: 'error',
    credentials: 'omit',
    headers: { ...init.headers, Authorization: 'Bearer ' + token },
  });
  if (!res.ok) {
    if (res.status === 401 && credential?.token === token) disconnectDrive();
    throw Object.assign(
      Error(
        res.status === 401
          ? 'Reconnect Google Drive.'
          : res.status === 403
            ? 'Drive access denied. Check the Drive API and permissions.'
            : 'Drive returned ' + res.status + '. Retry later.',
      ),
      { status: res.status },
    );
  }
  return res.json();
}

export async function connectDrive(clientId, email) {
  if (!clientId || !email || !email.toLowerCase().endsWith('@gsps.edu.sg'))
    throw Error('Google Drive needs a configured school account.');
  if (hasDrive(email)) return;
  disconnectDrive();
  if (!globalThis.google?.accounts?.oauth2) await prepareDrive();
  const consent = await new Promise((resolve, reject) => {
    const client = globalThis.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope,
      hint: email,
      login_hint: email,
      include_granted_scopes: false,
      callback: (r) =>
        r.error || !r.access_token || !r.scope?.split(' ').includes(scope)
          ? reject(Error('Google Drive access was not granted.'))
          : resolve(r),
      error_callback: () => reject(Error('Drive connection cancelled. Allow popups and retry.')),
    });
    client.requestAccessToken();
  });
  const profile = await api(consent.access_token, '/drive/v3/about', { fields: 'user(emailAddress)' });
  if (profile.user?.emailAddress?.toLowerCase() !== email.toLowerCase())
    throw Error('Connect the same Google account you use here.');
  credential = {
    token: consent.access_token,
    email: email.toLowerCase(),
    until: Date.now() + Math.max(0, (Number(consent.expires_in) || 3600) - 60) * 1000,
  };
}
function receipt(file, checksum, size, folderId) {
  if (
    !driveId.test(file?.id) ||
    file.trashed ||
    (folderId ? file.shared !== true || !file.parents?.includes(folderId) : file.shared !== false) ||
    Number(file.size) !== size ||
    file.sha256Checksum !== checksum
  )
    throw Error('Could not verify the Drive file and its content. Check Drive before retrying.');
  return { id: file.id, url: 'https://drive.google.com/file/d/' + file.id + '/view' };
}
export function uploadPrivate(record) {
  return uploadFile(record);
}
async function uploadFile({ id, name, text, mimeType = 'text/plain' }, folderId) {
  if (!hasDrive(credential?.email)) throw Error('Connect Google Drive first.');
  if (
    !fileKey.test(id) ||
    typeof text !== 'string' ||
    !name ||
    !['application/json', 'text/plain'].includes(mimeType)
  )
    throw Error('Invalid Drive export.');
  const { token, email } = credential;
  const bytes = new TextEncoder().encode(text);
  const checksum = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
  const key = email + '|' + id + '|' + checksum;
  if (pending.has(key)) return pending.get(key);
  const work = async () => {
    const args = {
      q: "trashed = false and appProperties has { key='gsisExport' and value='" + id + "' }",
      fields: 'files(' + fields + '),incompleteSearch',
      spaces: 'drive',
      pageSize: 2,
    };
    const result = await api(token, '/drive/v3/files', args);
    if (result.incompleteSearch || result.files?.length > 1)
      throw Error('Multiple or uncertain matching Drive files. Check Drive.');
    if (result.files?.length) return receipt(result.files[0], checksum, bytes.length, folderId);
    // An interrupted response must never cause a second create on the same retry.
    const marker = 'gsis.driveId.' + key;
    let remote = sessionStorage.getItem(marker);
    if (!remote) {
      remote = (await api(token, '/drive/v3/files/generateIds', { count: '1', space: 'drive' })).ids?.[0];
      if (!driveId.test(remote || '')) throw Error('Google could not reserve a file identifier.');
      sessionStorage.setItem(marker, remote);
    }
    if (!driveId.test(remote)) throw Error('Invalid reserved Drive identifier.');
    const boundary = 'gsis' + crypto.randomUUID();
    const metadata = JSON.stringify({
      id: remote,
      name,
      mimeType,
      appProperties: { gsisExport: id },
      ...(folderId ? { parents: [folderId] } : {}),
    });
    const body = new Blob([
      '--' +
        boundary +
        '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' +
        metadata +
        '\r\n--' +
        boundary +
        '\r\nContent-Type: ' +
        mimeType +
        '\r\n\r\n',
      bytes,
      '\r\n--' + boundary + '--\r\n',
    ]);
    let file;
    try {
      file = await api(
        token,
        '/upload/drive/v3/files',
        { uploadType: 'multipart', fields },
        { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body },
      );
    } catch (err) {
      if (err.status !== 409) throw err;
      file = await api(token, '/drive/v3/files/' + remote, { fields });
    }
    const saved = receipt(file, checksum, bytes.length, folderId);
    sessionStorage.removeItem(marker);
    return saved;
  };
  pending.set(key, work());
  try {
    return await pending.get(key);
  } finally {
    pending.delete(key);
  }
}

const school = 'gsps.edu.sg';
const folderType = 'application/vnd.google-apps.folder';
const rosterTag = 'gsisRosterPublished';
const folderFields =
  'id,mimeType,trashed,appProperties,capabilities(canAddChildren,canShare),permissions(type,domain,role,emailAddress,allowFileDiscovery,deleted)';
const createOptions = (body) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
async function checkFolder(id, requireReaders = true) {
  if (!hasDrive(credential?.email) || !driveId.test(id))
    throw Error('Connect Drive and choose the school folder.');
  const folder = await api(credential.token, '/drive/v3/files/' + id, { fields: folderFields });
  if (
    folder.id !== id ||
    folder.trashed ||
    folder.mimeType !== folderType ||
    folder.appProperties?.[rosterTag] !== school ||
    !folder.capabilities?.canAddChildren ||
    !folder.permissions
  )
    throw Error('Cannot verify the school Drive folder. Check your access.');
  const readers = folder.permissions.filter((p) => !p.deleted);
  if (
    readers.some((p) =>
      p.type === 'domain'
        ? p.domain !== school || p.role !== 'reader' || p.allowFileDiscovery !== false
        : p.type !== 'user' || !p.emailAddress?.toLowerCase().endsWith('@' + school),
    )
  )
    throw Error('Unexpected folder permissions. Restrict access to the school before exporting.');
  if (requireReaders && !readers.some((p) => p.type === 'domain'))
    throw Error('School folder is missing school reader permission.');
  return readers;
}
export async function setupRosterFolder(adminEmails = []) {
  if (!hasDrive(credential?.email)) throw Error('Connect school Drive first.');
  const { token, email } = credential;
  if (
    !Array.isArray(adminEmails) ||
    !adminEmails.includes(email) ||
    adminEmails.some((a) => !/^[-._a-z0-9]+@gsps\.edu\.sg$/i.test(a))
  )
    throw Error('Only verified school administrators can set up this folder.');
  const key = rosterTag + '|' + email;
  if (pending.has(key)) return pending.get(key);
  const work = async () => {
    const result = await api(token, '/drive/v3/files', {
      q: "trashed = false and appProperties has { key='" + rosterTag + "' and value='" + school + "' }",
      fields: 'files(id),incompleteSearch',
      spaces: 'drive',
      pageSize: 2,
    });
    if (result.incompleteSearch || result.files?.length > 1)
      throw Error('Check duplicate Drive folders before continuing.');
    let id = result.files?.[0]?.id;
    if (!id) {
      id = sessionStorage.getItem(key);
      if (!id) {
        id = (await api(token, '/drive/v3/files/generateIds', { count: '1', space: 'drive' })).ids?.[0];
        if (!driveId.test(id || '')) throw Error('Drive could not reserve a folder.');
        sessionStorage.setItem(key, id);
      }
      if (!driveId.test(id)) throw Error('Invalid reserved folder.');
      try {
        await api(
          token,
          '/drive/v3/files',
          { fields: 'id' },
          createOptions({
            id,
            name: 'GSiS Roster · Published relief',
            mimeType: folderType,
            appProperties: { [rosterTag]: school },
          }),
        );
      } catch (err) {
        if (err.status !== 409) throw err;
      }
    }
    const members = await checkFolder(id, false);
    const grant = (body) =>
      api(
        token,
        '/drive/v3/files/' + id + '/permissions',
        { sendNotificationEmail: 'false', fields: 'id' },
        createOptions(body),
      );
    if (!members.some((p) => p.type === 'domain'))
      await grant({ type: 'domain', domain: school, role: 'reader', allowFileDiscovery: false });
    for (const a of new Set(adminEmails))
      if (!members.some((p) => p.emailAddress === a && ['owner', 'writer'].includes(p.role)))
        await grant({ type: 'user', role: 'writer', emailAddress: a });
    const verified = await checkFolder(id);
    if (
      !adminEmails.every((a) =>
        verified.some((p) => p.emailAddress === a && ['owner', 'writer'].includes(p.role)),
      )
    )
      throw Error('Verify administrator folder access.');
    sessionStorage.removeItem(key);
    return id;
  };
  pending.set(key, work());
  try {
    return await pending.get(key);
  } finally {
    pending.delete(key);
  }
}
// Deliberately construct the shared file from a published snapshot and
// allowlist. Never accept a run report, absence note or arbitrary payload.
export async function uploadRosterReport({ record, folderId }) {
  if (
    !/^[a-f0-9-]{36}$/.test(record?.id) ||
    !/^20\d\d-\d\d-\d\d$/.test(record?.date) ||
    !Array.isArray(record?.rows)
  )
    throw Error('Select a published date.');
  await checkFolder(folderId);
  const lines = [
    'GSiS Roster · Published relief · ' + record.date,
    record.rows.filter((r) => r.cover).length + ' covered of ' + record.rows.length,
    '',
    'Period | Class or TG | Subject | Venue | Cover',
  ];
  for (const r of record.rows)
    lines.push([r.period, r.className, r.subject, r.venue, r.cover || 'OPEN'].join(' | '));
  return uploadFile(
    {
      id: 'published.' + record.id,
      name: 'Published relief ' + record.date + ' ' + record.id + '.txt',
      text: lines.join('\n') + '\n',
    },
    folderId,
  );
}
