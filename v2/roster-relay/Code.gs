// Standalone Apps Script. No web app, spreadsheet, Drive or inbox access.
// No requests are made until an administrator explicitly starts the timer.
const ROSTER_MAIL_URL = 'https://gsis.gsps.edu.sg/v2/roster-mail';
const ROSTER_TIMER = 'ROSTER_MAIL_TRIGGER_ID';
const ROSTER_AUDIENCE = 'ROSTER_MAIL_PROJECT_AUDIENCE';
const ROSTER_RECENT = 'ROSTER_MAIL_RECENT';
const ROSTER_ID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

function schoolAddress_(address) {
  return typeof address === 'string' && /^[a-z0-9][a-z0-9._-]{0,63}@gsps\.edu\.sg$/i.test(address) &&
    !address.includes('..') && !address.includes('.@');
}

// Read only the execution account's own token. The Worker verifies Google's
// signature and independently pins the audience and school account.
function rosterIdentity_() {
  const token = ScriptApp.getIdentityToken();
  const part = token && token.split('.')[1];
  if (!part) throw Error('No identity.');
  const bytes = Utilities.base64DecodeWebSafe(part.padEnd(Math.ceil(part.length/4)*4,'='));
  const claims = JSON.parse(Utilities.newBlob(bytes).getDataAsString());
  if (!schoolAddress_(claims.email) || claims.email_verified !== true ||
      (claims.hd && claims.hd !== 'gsps.edu.sg') ||
      typeof claims.aud !== 'string' || !/^[a-z0-9._-]+\.apps\.googleusercontent\.com$/i.test(claims.aud))
    throw Error('Use a dedicated school project and execution account.');
  return {token, audience:claims.aud, email:claims.email.toLowerCase()};
}

function withRosterLock_(poll,action) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) {
    if (poll) return;
    throw Error('A relay operation is running. Try again shortly.');
  }
  try {
    action(PropertiesService.getScriptProperties());
  } catch (_) {
    // Provider exceptions and failed HTTP responses may contain private data.
    throw Error(poll ? 'Roster mail interrupted. Check the Worker receipt before any manual action.'
      : 'Check the school account, project permissions and relay setup.');
  } finally {
    lock.releaseLock();
  }
}

function setupRosterMailRelay() {
  withRosterLock_(false, props => {
    if (props.getProperty(ROSTER_TIMER)) throw Error('Stop the timer first.');
    // Only the public OAuth client identifier is needed for configuration.
    props.setProperty(ROSTER_AUDIENCE,rosterIdentity_().audience);
  });
}

function stopTimer_(props) {
  props.deleteProperty(ROSTER_TIMER);
  for (const item of ScriptApp.getProjectTriggers())
    if (item.getHandlerFunction() === 'runRosterMailRelay') ScriptApp.deleteTrigger(item);
}

function stopRosterMailRelay() {
  withRosterLock_(false,stopTimer_);
}

function startRosterMailRelay() {
  withRosterLock_(false, props => {
    if (props.getProperty(ROSTER_AUDIENCE) !== rosterIdentity_().audience)
      throw Error('Run setup first.');
    stopTimer_(props);
    const timer = ScriptApp.newTrigger('runRosterMailRelay').timeBased().everyMinutes(1).create();
    props.setProperty(ROSTER_TIMER,String(timer.getUniqueId()));
  });
}

function rosterPost_(token,body) {
  const response = UrlFetchApp.fetch(ROSTER_MAIL_URL,{
    method:'post', contentType:'application/json', headers:{Authorization:'Bearer ' + token},
    followRedirects:false, muteHttpExceptions:true, payload:JSON.stringify(body),
  });
  if (response.getResponseCode() !== 200) throw Error('Request rejected.');
  const result = JSON.parse(response.getContentText());
  if (!result || result.ok !== true) throw Error('Request not confirmed.');
  return result;
}

function dueToday_(job) {
  const now = Date.now();
  const date = new Date(now+28800000).toISOString().slice(0,10);
  return job.date === date && Number.isSafeInteger(job.expiresAt) && job.expiresAt > now &&
    job.expiresAt <= Date.parse(date+'T16:00:00Z');
}

function validReport_(job,self) {
  // The Worker appends the date to the editor's 180-character subject.
  const suffix = ' | ' + job.date;
  if (!dueToday_(job) ||
      typeof job.subject !== 'string' || !job.subject.trim() ||
      job.subject.length > 180 + (job.subject.endsWith(suffix) ? suffix.length : 0) ||
      /[\x00-\x1f\x7f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(job.subject) ||
      typeof job.text !== 'string' || !job.text.trim() || job.text.includes('\0') ||
      !Array.isArray(job.bcc) || !job.bcc.length || job.bcc.length > 49) return false;
  const seen = new Set([self]);
  for (const address of job.bcc) {
    if (!schoolAddress_(address) || seen.has(address.toLowerCase())) return false;
    seen.add(address.toLowerCase());
  }
  const remaining = MailApp.getRemainingDailyQuota();
  return Number.isSafeInteger(remaining) && remaining >= seen.size;
}

function deliverReport_(props,job,self) {
  let status = 'blocked';
  try {
    const recent = JSON.parse(props.getProperty(ROSTER_RECENT) || '[]');
    const old = recent.find(item => item.id === job.id);
    if (old) return ['accepted','uncertain','blocked'].includes(old.status) ? old.status : 'uncertain';
    const allowed = validReport_(job,self);
    const receipt = {id:job.id,status:allowed ? 'uncertain' : 'blocked'};
    recent.push(receipt);
    const remember = () => props.setProperty(ROSTER_RECENT,JSON.stringify(recent.slice(-64)));
    // Reserve before the single provider call. A crash, exception or lost
    // acknowledgement cannot authorise a second attempt at this job.
    remember();
    if (!allowed) return status;
    if (dueToday_(job)) {
      status = 'uncertain';
      MailApp.sendEmail({to:self,bcc:job.bcc.join(','),subject:job.subject,body:job.text});
      status = 'accepted';
    }
    receipt.status = status;
    remember();
  } catch (_) {
    // Before submission the job is blocked. From the point of invocation
    // until MailApp returns, delivery is uncertain. Never log its exception.
  }
  return status;
}

function runRosterMailRelay(event) {
  withRosterLock_(true, props => {
    const registered = props.getProperty(ROSTER_TIMER);
    if (!registered || !event || String(event.triggerUid) !== registered) return;
    const identity = rosterIdentity_();
    if (identity.audience !== props.getProperty(ROSTER_AUDIENCE)) throw Error('Check audience.');
    const {job} = rosterPost_(identity.token,{op:'claim'});
    if (job === null) return;
    if (!job || typeof job.id !== 'string' || !ROSTER_ID.test(job.id)) throw Error('Invalid claim.');
    const status = deliverReport_(props,job,identity.email);
    rosterPost_(identity.token,{op:'ack',id:job.id,status});
  });
}
