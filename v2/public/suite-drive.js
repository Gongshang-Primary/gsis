import { dailyAllocationLog, recordedCover } from './roster-daily-log.js';
// Browser-only Google Drive client. Credentials live in this tab's memory.
// Private evidence and school-visible publications use separate exports.
const scope = 'https://www.googleapis.com/auth/drive.file';
const endpoint = 'https://www.googleapis.com';
const gisURL = 'https://accounts.google.com/gsi/client';
const fields = 'id,trashed,shared,sha256Checksum,size,parents,driveId';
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
async function api(token, path, params, init = {}, withTag=false) {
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
  if (params.alt==='media') return res.arrayBuffer();
  if (withTag) return {file:await res.json(),tag:res.headers.get('ETag')};
  return res.json();
}

export async function connectDrive(clientId, email) {
  if (!clientId || !email || !email.toLowerCase().endsWith('@gsps.edu.sg'))
    throw Error('Google Drive needs a configured school account.');
  if (hasDrive(email)) return;
  disconnectDrive();
  credential = await requestDrive(clientId,email);
}
async function requestDrive(clientId,email) {
  if (!clientId || !email?.toLowerCase().endsWith('@gsps.edu.sg'))
    throw Error('Google Drive needs a configured school account.');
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
  return {
    token: consent.access_token,
    email: email.toLowerCase(),
    until: Date.now() + Math.max(0, (Number(consent.expires_in) || 3600) - 60) * 1000,
  };
}
function receipt(file, checksum, size, folderId, sharedDrive) {
  if (
    !driveId.test(file?.id) ||
    file.trashed ||
    (folderId && !file.parents?.includes(folderId)) ||
    (sharedDrive ? file.driveId !== sharedDrive : file.shared !== !!folderId || file.driveId) ||
    Number(file.size) !== size ||
    file.sha256Checksum !== checksum
  )
    throw Error('Could not verify the Drive file and its content. Check Drive before retrying.');
  return { id: file.id, url: 'https://drive.google.com/file/d/' + file.id + '/view' };
}
async function createTextFile(token,remote,id,name,mimeType,folderId,bytes,support) {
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
      { uploadType: 'multipart', fields, ...support },
      { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body },
    );
  } catch (err) {
    if (err.status !== 409) throw err;
    file = await api(token, '/drive/v3/files/' + remote, { fields, ...support });
  }
  return file;
}
export function uploadPrivate(record) {
  return uploadFile(record);
}
async function uploadFile({ id, name, text, mimeType = 'text/plain' }, folderId, sharedDrive) {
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
  const checksum = await checksumOf(bytes);
  const key = email + '|' + id + '|' + checksum + (sharedDrive ? '|' + folderId : '');
  const support = sharedDrive ? { supportsAllDrives: true } : {};
  if (pending.has(key)) return pending.get(key);
  const work = async () => {
    const args = {
      q: "trashed = false and appProperties has { key='gsisExport' and value='" + id + "' }",
      fields: 'files(' + fields + '),incompleteSearch,nextPageToken',
      ...(sharedDrive ? { ...support, includeItemsFromAllDrives: true, corpora: 'drive', driveId: sharedDrive } : {}),
      spaces: 'drive',
      pageSize: 2,
    };
    const result = await api(token, '/drive/v3/files', args);
    if (result.incompleteSearch || result.nextPageToken || result.files?.length > 1)
      throw Error('Multiple or uncertain matching Drive files. Check Drive.');
    if (result.files?.length) return receipt(result.files[0], checksum, bytes.length, folderId, sharedDrive);
    // An interrupted response must never cause a second create on the same retry.
    const marker = 'gsis.driveId.' + key;
    let remote = sessionStorage.getItem(marker);
    if (!remote) {
      remote = (await api(token, '/drive/v3/files/generateIds', { count: '1', space: 'drive' })).ids?.[0];
      if (!driveId.test(remote || '')) throw Error('Google could not reserve a file identifier.');
      sessionStorage.setItem(marker, remote);
    }
    if (!driveId.test(remote)) throw Error('Invalid reserved Drive identifier.');
    const file=await createTextFile(token,remote,id,name,mimeType,folderId,bytes,support);
    const saved = receipt(file, checksum, bytes.length, folderId, sharedDrive);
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
            name: 'GSiS Auto Relief',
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
    record.rows.filter((r) => r.cover).length + ' covered of ' + record.rows.filter(r=>r.origin!=='No relief').length+' requiring cover',
    '',
    'Period | Class or TG | Subject | Venue | Cover',
  ];
  for (const r of record.rows)
    lines.push([r.period, r.className, r.subject, r.venue, recordedCover(r)].join(' | '));
  return uploadFile(
    {
      id: 'published.' + record.id,
      name: 'Published relief ' + record.date + ' ' + record.id + '.txt',
      text: lines.join('\n') + '\n',
    },
    folderId,
  );
}

// Allocation evidence belongs only in an existing school Shared Drive.
// No permission grants or My Drive fallback. Shared Drive items omit file.shared.
let loadingPicker;
async function preparePicker() {
  if (globalThis.google?.picker) return;
  if (!loadingPicker)
    loadingPicker = new Promise((resolve, reject) => {
      const failed = () => reject(Error('Google Picker is unavailable. Check the Picker API and retry.'));
      const load = () => {
        if (!globalThis.gapi?.load) return failed();
        globalThis.gapi.load('picker', { callback: resolve, onerror: failed, timeout: 20000, ontimeout: failed });
      };
      if (globalThis.gapi?.load) return load();
      const script = document.createElement('script');
      script.src = 'https://apis.google.com/js/api.js';
      script.async = true;
      script.onload = load;
      script.onerror = failed;
      document.head.append(script);
    }).catch((error) => {
      loadingPicker = undefined;
      throw error;
    });
  await loadingPicker;
}

async function verifyStaffReaders(token, id, staffGroup, managerGroup) {
  const group = staffGroup?.trim().toLowerCase();
  const manager = managerGroup?.trim().toLowerCase();
  if (!group) throw Error('Configure the school staff reader group.');
  if (!/^[-._a-z0-9]+@gsps\.edu\.sg$/.test(group)) throw Error('Invalid school staff group.');
  if (manager && (manager === group || !/^[-._a-z0-9]+@gsps\.edu\.sg$/.test(manager)))
    throw Error('Invalid school manager group.');
  let staff = false;
  let pageToken;
  do {
    const page = await api(token, '/drive/v3/files/' + id + '/permissions', {
      supportsAllDrives: true,
      fields: 'nextPageToken,permissions(type,domain,emailAddress,role,deleted)',
      pageSize: 100,
      ...(pageToken ? { pageToken } : {}),
    });
    if (!Array.isArray(page.permissions)) throw Error('Cannot verify Shared Drive permissions.');
    for (const p of page.permissions) {
      if (p.deleted) continue;
      const email = p.emailAddress?.toLowerCase();
      if (p.type === 'user' && email?.endsWith('@' + school)) continue;
      if (manager && p.type === 'group' && email === manager && p.role === 'organizer') continue;
      const permitted = p.type === 'group' && email === group;
      if (!permitted || p.role !== 'reader')
        throw Error('Unexpected Shared Drive access. Restrict permissions to school accounts and staff readers.');
      staff = true;
    }
    pageToken = page.nextPageToken;
  } while (pageToken);
  if (!staff) throw Error('Shared Drive needs school staff reader access.');
}

async function allocationFolder(session, id, staffGroup, managerGroup) {
  if (!driveId.test(id || '')) throw Error('Select a Shared Drive folder.');
  const folder = await api(session.token, '/drive/v3/files/' + id, {
    fields: 'id,mimeType,driveId,trashed,capabilities(canAddChildren)',
    supportsAllDrives: true,
  });
  if (folder.id !== id || !driveId.test(folder.driveId || '') || folder.mimeType !== folderType ||
      folder.trashed || !folder.capabilities?.canAddChildren)
    throw Error('Select a writable folder in a Shared Drive.');
  await verifyStaffReaders(session.token, id, staffGroup, managerGroup);
  if (credential !== session || !hasDrive(session.email)) throw Error('Reconnect school Drive.');
  return folder.driveId;
}

async function checksumOf(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}

// A deliberate Picker read can never switch on the publication uploader.
// Keep a newly granted credential local to this invocation.
export async function pickOpeningCsv(ctx) {
  const email=ctx.user.email, project=/^(\d+)-/.exec(ctx.googleClientId)?.[1];
  if (ctx.user.role!=='admin' || !project || !ctx.googlePickerApiKey)
    throw Error('Ask a school administrator to open the exported CSV.');
  const existing=hasDrive(email);
  const session=existing ? credential : await requestDrive(ctx.googleClientId,email);
  await preparePicker();
  const picker=globalThis.google.picker;
  const fileId=await new Promise((resolve,reject)=>{
    const view=new picker.DocsView(picker.ViewId.DOCS)
      .setEnableDrives(true).setIncludeFolders(true).setSelectFolderEnabled(false).setMimeTypes('text/csv');
    new picker.PickerBuilder()
      .setDeveloperKey(ctx.googlePickerApiKey)
      .setAppId(project)
      .setOAuthToken(session.token)
      .addView(view)
      .setCallback(result=>{
        if (result.action===picker.Action.PICKED) resolve(result.docs?.length===1 ? result.docs[0].id : '');
        else if (result.action===picker.Action.CANCEL) reject(Error('File selection cancelled.'));
      }).build().setVisible(true);
  });
  function check() {
    if (session.until<=Date.now() || (existing && credential!==session) ||
        ctx.user.email.toLowerCase()!==session.email || ctx.user.role!=='admin')
      throw Error('Your access changed. Open the file again.');
  }
  check();
  if (!driveId.test(fileId || '')) throw Error('Choose one exported CSV file.');
  const path='/drive/v3/files/'+fileId;
  const meta=await api(session.token,path,{supportsAllDrives:true,fields:'id,trashed,mimeType,size,sha256Checksum'});
  if (meta.id!==fileId || meta.trashed || meta.mimeType!=='text/csv' ||
      !(Number(meta.size)>0 && Number(meta.size)<=600000) || !meta.sha256Checksum)
    throw Error('Choose an exported CSV up to 600 KB.');
  check();
  const data=await api(session.token,path,{supportsAllDrives:true,alt:'media'});
  check();
  if (data.byteLength!==Number(meta.size) || await checksumOf(data)!==meta.sha256Checksum)
    throw Error('The file changed. Open it again.');
  check();
  try { return new TextDecoder('utf-8',{fatal:true}).decode(data); }
  catch { throw Error('Choose a UTF 8 CSV file.'); }
}

export async function pickAllocationFolder(ctx) {
  if (!hasDrive(ctx.user.email)) throw Error('Connect school Drive first.');
  const project = /^(\d+)-/.exec(ctx.googleClientId)?.[1];
  if (!project || !ctx.googlePickerApiKey) throw Error('Configure Google Picker for this school first.');
  const session = credential;
  await preparePicker();
  const picker = globalThis.google.picker;
  const id = await new Promise((resolve, reject) => {
    const view = new picker.DocsView(picker.ViewId.FOLDERS)
      .setEnableDrives(true).setIncludeFolders(true).setSelectFolderEnabled(true).setMimeTypes(folderType);
    new picker.PickerBuilder()
      .setDeveloperKey(ctx.googlePickerApiKey)
      .setAppId(project)
      .setOAuthToken(session.token)
      .addView(view)
      .setCallback((result) => {
        if (result.action === picker.Action.PICKED) resolve(result.docs?.[0]?.id);
        else if (result.action === picker.Action.CANCEL) reject(Error('Folder selection cancelled.'));
      })
      .build().setVisible(true);
  });
  await allocationFolder(session, id, ctx.rosterStaffGroup, ctx.rosterManagerGroup);
  return id;
}

// A recovered reservation can verify an earlier write. It must never
// authorise a second replacement after an ambiguous response.
export async function uploadAllocationLog(ctx,date,active=()=>true) {
  const {allocationFolderId:folder,rosterStaffGroup:group,rosterManagerGroup:manager}=ctx;
  const session=credential;
  if (!group?.trim()) throw Error('Configure a school staff reader group before uploading daily logs.');
  const check=()=>{
    if (!active() || ctx.user.role!=='admin' || !session || session!==credential ||
        !hasDrive(ctx.user.email) || ctx.allocationFolderId!==folder)
      throw Error('Check the administrator account and reconnect school Drive.');
  };
  check();
  const {token}=session;
  const support={supportsAllDrives:true};
  const logs=ctx.allocationLogs.filter(log=>log.date===date);
  const prior=ctx.data.allocationDaily?.[date];
  const recovering=prior?.pending;
  const through=recovering?.through || logs[0]?.id;
  function snapshot(id) {
    const index=logs.findIndex(log=>log.id===id);
    if (index<0 || !id) throw Error('Refresh the published allocation logs.');
    return dailyAllocationLog(logs.slice(index),date);
  }
  const target=snapshot(through);
  const key='allocation.day.'+date;
  const drive=await allocationFolder(session,folder,group,manager);
  const path='/drive/v3/files/';
  const bytes=new TextEncoder().encode(target.text);
  const checksum=await checksumOf(bytes);
  let remote=prior?.file;
  async function inspect() {
    if (!driveId.test(remote || '')) throw Error('Check the reserved Drive file.');
    const result=await api(token,path+remote,{...support,fields:fields+',name,mimeType,appProperties'}, {},true);
    const meta=result.file;
    if (meta.id!==remote || meta.name!==target.name || meta.mimeType!=='text/plain' ||
        meta.appProperties?.gsisExport!==key || meta.trashed ||
        meta.driveId!==drive || meta.parents?.length!==1 || meta.parents[0]!==folder)
      throw Error('Cannot verify the original daily file. Check the Shared Drive.');
    await verifyStaffReaders(token,remote,group,manager);
    check();
    return result;
  }
  let existing;
  if (!remote) {
    // Do not silently adopt a similarly named school document or create
    // a duplicate after restoring an older Roster backup.
    const listing=await api(token,'/drive/v3/files',{...support,includeItemsFromAllDrives:true,
      corpora:'drive',driveId:drive,spaces:'drive',pageSize:1,fields:'files(id),nextPageToken,incompleteSearch',
      q:"trashed = false and ('"+folder+"' in parents and name='"+target.name+"' or appProperties has { key='gsisExport' and value='"+key+"' })"});
    if (!Array.isArray(listing.files) || listing.files.length || listing.nextPageToken || listing.incompleteSearch)
      throw Error('Check Drive for an existing daily log before creating another.');
    remote=(await api(token,path+'generateIds',{count:1,space:'drive'})).ids?.[0];
    if (!driveId.test(remote || '')) throw Error('Google could not reserve a file identifier.');
  } else {
    try {existing=await inspect();}
    catch (error) {
      if (!recovering || prior.through || error.status!==404) throw error;
    }
  }
  const exact=existing?.file.sha256Checksum===checksum && Number(existing.file.size)===bytes.length;
  if (existing && !exact) {
    if (recovering && recovering.phase!=='reserved') throw Error('The earlier upload is unresolved. Verify the file before making any further changes.');
    const earlier=snapshot(prior.through);
    const original=new TextEncoder().encode(earlier.text);
    if (!target.text.startsWith(earlier.text+'\n')) throw Error('The previous log is not an exact prefix. Review Drive.');
    receipt(existing.file,await checksumOf(original),original.length,folder,drive);
    if (!/^"[^"]+"$/.test(existing.tag || ''))
      throw Error('Drive did not supply a file version for a safe update. The existing log was left unchanged.');
  }
  check();
  const change={date,through,file:remote};
  if (!recovering && !exact) await ctx.save({dailyLogExport:{...change,action:'reserve',staged:true}});
  if (recovering && !existing && recovering.phase!=='reserved')
    await ctx.save({dailyLogExport:{...change,action:'resume',staged:true,ticket:recovering.ticket}});
  const current=ctx.data.allocationDaily?.[date];
  if (!current?.pending && exact && current?.through===through)
    return receipt(existing.file,checksum,bytes.length,folder,drive);
  if (!current?.pending || current.file!==remote || current.pending.through!==through)
    throw Error('Refresh and review the daily log reservation.');
  check();
  if (!exact) {
    // Obtain authority to write against the current visibility and revision.
    // A reserved append can be resumed. An uncertain PATCH cannot.
    await ctx.save({dailyLogExport:{...change,action:'begin',ticket:current.pending.ticket}});
    check();
    const started=ctx.data.allocationDaily?.[date];
    if (started?.file!==remote || started.pending?.ticket!==current.pending.ticket ||
        started.pending?.phase!=='writing') throw Error('Refresh and verify the daily log upload.');
  }
  if (!existing) {
    await createTextFile(token,remote,key,target.name,'text/plain',folder,bytes,support);
  } else if (!exact) {
    try {
      await api(token,'/upload/drive/v3/files/'+remote,{...support,uploadType:'media',fields:'id'},
        {method:'PATCH',headers:{'Content-Type':'text/plain; charset=UTF-8','If-Match':existing.tag},body:bytes});
    } catch (error) {
      // Only an explicit refusal settles this attempt. An interrupted
      // request might have committed and must be reconciled by content.
      if (error.status!==412) throw error;
      check();
      await ctx.save({dailyLogExport:{...change,action:'refused',ticket:current.pending.ticket}});
      throw Error('The file changed. Check Drive and retry after reviewing the change.');
    }
  }
  const verified=exact ? existing : await inspect();
  const result=receipt(verified.file,checksum,bytes.length,folder,drive);
  check();
  await ctx.save({dailyLogExport:{...change,action:'verify',ticket:current.pending.ticket}});
  return result;
}
