import { prepareDrive } from './suite-drive.js';
const scope = 'https://www.googleapis.com/auth/drive.file';
const folderMime = 'application/vnd.google-apps.folder';
const idPattern = /^[A-Za-z0-9_-]{5,200}$/;
const drive = 'https://www.googleapis.com';
const pickerHelp =
  'Open access to the existing REIGN folder with Google Picker. If Picker is unavailable, ask the administrator to enable the Google Picker API and configure its browser key, or download the three files.';
let pickerLoading;
async function authorizeFolder({ clientId, key, token, id }) {
  if (!window.google?.picker) {
    if (!pickerLoading)
      pickerLoading = new Promise((resolve, reject) => {
        const failed = () => reject(Error(pickerHelp));
        function load() {
          window.gapi.load('picker', {
            callback: resolve,
            onerror: failed,
            timeout: 15000,
            ontimeout: failed,
          });
        }
        if (window.gapi?.load) return load();
        const script = document.createElement('script');
        script.async = true;
        script.src = 'https://apis.google.com/js/api.js';
        script.onload = load;
        script.onerror = failed;
        document.head.append(script);
      }).catch((e) => {
        pickerLoading = null;
        throw e;
      });
    await pickerLoading;
  }
  const picker = window.google.picker;
  await new Promise((resolve, reject) => {
    const view = new picker.DocsView(picker.ViewId.FOLDERS)
      .setIncludeFolders(true)
      .setSelectFolderEnabled(true);
    const builder = new picker.PickerBuilder()
      .setTitle('Select the existing REIGN archive folder')
      .setAppId(clientId.split('-')[0])
      .setOAuthToken(token)
      .addView(view);
    if (key) builder.setDeveloperKey(key);
    if (picker.Feature?.SUPPORT_DRIVES) builder.enableFeature(picker.Feature.SUPPORT_DRIVES);
    builder.setCallback((data) => {
      if (data.action === picker.Action.CANCEL)
        return reject(Error('Folder selection cancelled. ' + pickerHelp));
      if (data.action === picker.Action.PICKED) {
        if (data.docs?.length !== 1 || data.docs[0].id !== id)
          return reject(Error('Select only the configured REIGN archive folder. No files were sent.'));
        resolve();
      }
      if (data.action === 'error') reject(Error(pickerHelp));
    });
    builder.build().setVisible(true);
  });
}

async function checksum(text) {
  const bytes = new TextEncoder().encode(text);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return { size: bytes.length, sha256: Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('') };
}

// No default folder, public link, permission change or wider Drive scope.
export async function connectArchive(ctx, current) {
  const {
    googleClientId: clientId,
    googlePickerApiKey: key,
    reignFolderId: id,
    user: { email, role },
  } = ctx;
  if (!idPattern.test(id || '') || !clientId || ctx.module !== 'overlord' || role !== 'admin')
    throw Error('REIGN requires the configured folder and an OVERLORD administrator.');
  await prepareDrive();
  const credentials = await new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope,
      login_hint: email,
      include_granted_scopes: false,
      callback: (r) =>
        r.error || !r.access_token || !r.scope?.split(' ').includes(scope)
          ? reject(Error('Google Drive access was not granted.'))
          : resolve(r),
      error_callback: () => reject(Error('Google Drive connection cancelled.')),
    });
    client.requestAccessToken();
  });
  const token = credentials.access_token;
  const expires = Date.now() + Math.max(0, (Number(credentials.expires_in) || 3600) - 60) * 1000;
  async function api(path, params, init = {}) {
    if (!current() || ctx.user.role !== 'admin' || ctx.user.email !== email || ctx.reignFolderId !== id)
      throw Error('Session changed. Open REIGN again.');
    if (Date.now() >= expires) throw Error('Reconnect Google Drive.');
    const response = await fetch(drive + path + '?' + new URLSearchParams(params), {
      ...init,
      headers: { ...init.headers, Authorization: 'Bearer ' + token },
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok)
      throw Object.assign(
        Error('Drive returned ' + response.status + '. Check folder permissions and reconnect.'),
        { status: response.status },
      );
    return response.json();
  }
  const account = await api('/drive/v3/about', { fields: 'user(emailAddress)' });
  if (account.user?.emailAddress?.toLowerCase() !== email.toLowerCase())
    throw Error('Connect the same school account used in OVERLORD.');
  async function checkFolder() {
    const folder = await api('/drive/v3/files/' + id, {
      supportsAllDrives: true,
      fields: 'id,name,mimeType,trashed,capabilities(canAddChildren)',
    });
    if (
      folder.id !== id ||
      folder.mimeType !== folderMime ||
      folder.trashed ||
      !folder.capabilities?.canAddChildren
    )
      throw Error('The configured REIGN folder is unavailable or read only. Ask for write access.');
    return folder;
  }
  let folder;
  try {
    folder = await checkFolder();
  } catch (e) {
    if (![403, 404].includes(e.status) || !current()) throw e;
    await authorizeFolder({ clientId, key, id, token });
    folder = await checkFolder();
  }
  const info = { supportsAllDrives: true, fields: 'id,name,trashed,parents,size,sha256Checksum' };
  async function write(file) {
    const { size, sha256 } = await checksum(file.text);
    let stored;
    if (file.driveId) {
      try {
        stored = await api('/drive/v3/files/' + file.driveId, info);
      } catch (e) {
        if (e.status !== 404) throw e;
      }
    } else {
      const reserved = await api('/drive/v3/files/generateIds', { count: 1, space: 'drive' });
      if (!idPattern.test(reserved.ids?.[0] || '')) throw Error('Could not reserve an archive file ID.');
      file.driveId = reserved.ids[0];
    }
    if (!stored) {
      const boundary = 'gsis' + crypto.randomUUID();
      const metadata = { id: file.driveId, name: file.name, mimeType: file.mimeType, parents: [id] };
      const body = new Blob([
        '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',
        JSON.stringify(metadata),
        '\r\n--' + boundary + '\r\nContent-Type: ' + file.mimeType + '; charset=UTF-8\r\n\r\n',
        file.text,
        '\r\n--' + boundary + '--\r\n',
      ]);
      stored = await api(
        '/upload/drive/v3/files',
        { ...info, uploadType: 'multipart' },
        {
          method: 'POST',
          headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
          body,
        },
      );
    }
    if (
      stored.id !== file.driveId ||
      stored.name !== file.name ||
      stored.trashed ||
      !stored.parents?.includes(id) ||
      Number(stored.size) !== size ||
      stored.sha256Checksum !== sha256
    )
      throw Error('Archive verification failed. Check the REIGN folder before retrying.');
    return 'https://drive.google.com/file/d/' + stored.id + '/view';
  }
  return { folder, write, checkFolder };
}
