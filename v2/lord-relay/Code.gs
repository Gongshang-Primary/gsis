const FOLDER = 'application/vnd.google-apps.folder';
const PHOTO_FIELDS = 'id,name,mimeType,parents,trashed,sha256Checksum';

function root_() {
  const id = PropertiesService.getScriptProperties().getProperty('LORD_PHOTO_FOLDER_ID');
  if (!id) throw Error('Set LORD_PHOTO_FOLDER_ID first.');
  const root = Drive.Files.get(id, {supportsAllDrives:true,
    fields:'id,driveId,trashed,mimeType,capabilities(canAddChildren)'});
  if (root.trashed || root.mimeType !== FOLDER || !root.driveId || !root.capabilities.canAddChildren)
    throw Error('Check shared drive folder access.');
  return root;
}

function setupLORDRelay() {
  root_();
  const payload = ScriptApp.getIdentityToken().split('.')[1];
  const claims = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(payload.padEnd(Math.ceil(payload.length/4)*4, '='))).getDataAsString());
  if (!claims.aud || !/@gsps\.edu\.sg$/i.test(claims.email)) throw Error('Use the school execution account.');
  console.log(JSON.stringify({audience:claims.aud, email:claims.email}));
}

function stopLORDRelay() {
  for (const trigger of ScriptApp.getProjectTriggers())
    if (trigger.getHandlerFunction() === 'runLORDRelay') ScriptApp.deleteTrigger(trigger);
}

function startLORDRelay() {
  setupLORDRelay();
  stopLORDRelay();
  ScriptApp.newTrigger('runLORDRelay').timeBased().everyMinutes(1).create();
}

function post_(body) {
  const token = ScriptApp.getIdentityToken();
  if (!token) throw Error('Identity unavailable.');
  const response = UrlFetchApp.fetch('https://gsis.gsps.edu.sg/v2/lord-relay', {
    method:'post', contentType:'application/json', headers:{Authorization:'Bearer ' + token},
    payload:JSON.stringify(body), followRedirects:false, muteHttpExceptions:true
  });
  if (response.getResponseCode() !== 200) throw Error('Relay rejected request.');
  return JSON.parse(response.getContentText());
}

function child_(driveId, parent, name, mime, blob) {
  const q = "'" + parent + "' in parents and trashed = false and name = '" + name.replace(/'/g, "\\'") + "'";
  const result = Drive.Files.list({q, corpora:'drive', driveId, supportsAllDrives:true,
    includeItemsFromAllDrives:true, pageSize:2, fields:'nextPageToken,incompleteSearch,files(id)'});
  const files = result.files || [];
  if (result.incompleteSearch || result.nextPageToken || files.length > 1) throw Error('Ambiguous evidence path.');
  const item = files[0] || Drive.Files.create({name, mimeType:mime, parents:[parent]}, blob || null,
    {supportsAllDrives:true, fields:'id'});
  const saved = Drive.Files.get(item.id, {supportsAllDrives:true, fields:PHOTO_FIELDS});
  if (saved.trashed || saved.mimeType !== mime || saved.name !== name ||
      saved.parents.length !== 1 || saved.parents[0] !== parent) throw Error('Evidence path mismatch.');
  return saved;
}

function photo_(job) {
  const {session, filename, jpeg, sha256} = job;
  if (!/^LORD-[A-F0-9]{12}$/.test(session) || !filename.startsWith(session + '_') ||
      /[\\/\x00-\x1f]/.test(filename) || !/\.jpe?g$/i.test(filename)) throw Error('Invalid evidence name.');
  const bytes = Utilities.base64Decode(jpeg.replace(/^data:image\/jpeg;base64,/, ''));
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes)
    .map(b => ('0' + (b & 255).toString(16)).slice(-2)).join('');
  if (digest !== sha256 || (bytes[0] & 255) !== 255 || (bytes[1] & 255) !== 216)
    throw Error('Invalid JPEG or checksum.');
  const root = root_();
  const folder = child_(root.driveId, root.id, session, FOLDER);
  const file = child_(root.driveId, folder.id, filename, 'image/jpeg',
    Utilities.newBlob(bytes, 'image/jpeg', filename));
  if (file.sha256Checksum !== digest) throw Error('Drive checksum mismatch.');
  return file.id;
}

// The server reserves a job once. An ambiguous send or lost acknowledgement needs review.
function mail_(job) {
  if (!/^[^@\s,;<>]+@(?:gsps\.edu|schools\.gov)\.sg$/i.test(job.to) || !job.subject || /[\r\n]/.test(job.subject) ||
      !job.text || MailApp.getRemainingDailyQuota() < 1) throw Error('Mail unavailable.');
  const props = PropertiesService.getScriptProperties();
  const recent = JSON.parse(props.getProperty('LORD_RECENT_MAIL') || '[]');
  if (recent.includes(job.id)) throw Error('Mail already attempted.');
  props.setProperty('LORD_RECENT_MAIL', JSON.stringify(recent.concat(job.id).slice(-64)));
  const notice = 'This sending mailbox is not monitored. For assistance, contact helpdesk@gsps.edu.sg.';
  MailApp.sendEmail(job.to, job.subject, job.text.trimEnd() + '\n\n' + notice, {
    name: 'LORD Device Booking'
  });
}

function runLORDRelay() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const end = Date.now() + 40000;
    for (let i = 0; i < 6 && Date.now() < end; i++) {
      const {job} = post_({op:'claim'});
      if (!job || !job.id) break;
      const ack = {op:'ack', id:job.id, status:'review'};
      try {
        if (job.type === 'mail') mail_(job);
        else if (job.type === 'photo') ack.fileId = photo_(job);
        else throw Error('Unknown job.');
        ack.status = 'done';
      } catch (_) { /* A failed job stays under review. Never log payloads. */ }
      if (post_(ack).ok !== true) break;
    }
  } catch (_) {
    throw Error('Relay interrupted. Review job status before resending.');
  } finally {
    lock.releaseLock();
  }
}
