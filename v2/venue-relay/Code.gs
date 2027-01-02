// Standalone Apps Script. No web app, spreadsheet, Drive or inbox access.
// No requests are made until an administrator explicitly starts the timer.
const VENUE_MAIL_URL = 'https://gsis.gsps.edu.sg/v2/venue-mail';
const VENUE_TIMER = 'VENUE_MAIL_TRIGGER_ID';
const VENUE_AUDIENCE = 'VENUE_MAIL_PROJECT_AUDIENCE';
const VENUE_RECENT = 'VENUE_MAIL_RECENT';
const VENUE_ID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

function schoolAddress_(address) {
  return typeof address === 'string' && /^[a-z0-9][a-z0-9._-]{0,63}@gsps\.edu\.sg$/i.test(address) &&
    !address.includes('..') && !address.includes('.@');
}

// Read only the execution account's own token. The Worker verifies Google's
// signature and independently pins the audience and school account.
function venueIdentity_() {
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

function withVenueLock_(poll,action) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) {
    if (poll) return;
    throw Error('A relay operation is running. Try again shortly.');
  }
  try {
    action(PropertiesService.getScriptProperties());
  } catch (_) {
    // Provider exceptions and failed HTTP responses may contain private data.
    throw Error(poll ? 'Venue mail interrupted. Check the Worker receipt before any manual action.'
      : 'Check the school account, project permissions and relay setup.');
  } finally {
    lock.releaseLock();
  }
}

function setupVenueMailRelay() {
  withVenueLock_(false, props => {
    if (props.getProperty(VENUE_TIMER)) throw Error('Stop the timer first.');
    // Only the public OAuth client identifier is needed for configuration.
    props.setProperty(VENUE_AUDIENCE,venueIdentity_().audience);
  });
}

function stopTimer_(props) {
  props.deleteProperty(VENUE_TIMER);
  for (const item of ScriptApp.getProjectTriggers())
    if (item.getHandlerFunction() === 'runVenueMailRelay') ScriptApp.deleteTrigger(item);
}

function stopVenueMailRelay() {
  withVenueLock_(false,stopTimer_);
}

function startVenueMailRelay() {
  withVenueLock_(false, props => {
    if (props.getProperty(VENUE_AUDIENCE) !== venueIdentity_().audience)
      throw Error('Run setup first.');
    stopTimer_(props);
    const timer = ScriptApp.newTrigger('runVenueMailRelay').timeBased().everyMinutes(1).create();
    props.setProperty(VENUE_TIMER,String(timer.getUniqueId()));
  });
}

function venuePost_(token,body) {
  const response = UrlFetchApp.fetch(VENUE_MAIL_URL,{
    method:'post', contentType:'application/json', headers:{Authorization:'Bearer ' + token},
    followRedirects:false, muteHttpExceptions:true, payload:JSON.stringify(body),
  });
  if (response.getResponseCode() !== 200) throw Error('Request rejected.');
  const result = JSON.parse(response.getContentText());
  if (!result || result.ok !== true) throw Error('Request not confirmed.');
  return result;
}

function validNotice_(job) {
  const now = Date.now();
  return schoolAddress_(job.to) && typeof job.text === 'string' && job.text.length <= 1200 &&
    /^(?:[^\r\n]+ wishes to book a venue requiring your approval:|Your venue booking request was withdrawn\.|Your venue booking is confirmed\.|[^\r\n]+ has a confirmed venue booking\.|Your venue booking was cancelled(?: because the (?:(?:baseline|suspended) timetable requires the room|room is no longer available\. Please book another room))?\.)\nVenue: [^\r\n]+\nDate \(Day\): [^\r\n]+\nTime: From [^\r\n]+ to [^\r\n]+\n\nSign into GSiS Venue to review this booking\.\nhttps:\/\/gsis\.gsps\.edu\.sg\/v2\/venues\/\?booking=[\w.%~-]+$/.test(job.text) &&
    Number.isSafeInteger(job.expiresAt) && job.expiresAt > now && job.expiresAt <= now + 120000;
}

function deliverNotice_(props,job) {
  let status = 'blocked';
  try {
    const recent = JSON.parse(props.getProperty(VENUE_RECENT) || '[]');
    const old = recent.find(item => item.id === job.id);
    if (old) return ['accepted','uncertain','blocked'].includes(old.status) ? old.status : 'uncertain';
    const allowed = validNotice_(job) && MailApp.getRemainingDailyQuota() > 0;
    const receipt = {id:job.id,status:allowed ? 'uncertain' : 'blocked'};
    recent.push(receipt);
    const remember = () => props.setProperty(VENUE_RECENT,JSON.stringify(recent.slice(-64)));
    // Reserve before the single provider call. A crash, exception or lost
    // acknowledgement cannot authorise a second attempt at this job.
    remember();
    if (!allowed) return status;
    if (validNotice_(job)) {
      status = 'uncertain';
      const first = job.text.split('\n')[0];
      const subject = first.endsWith(' requiring your approval:') ? 'GSiS Venues approval needed' :
        first==='Your venue booking request was withdrawn.' ? 'GSiS Venues request withdrawn' :
        first.endsWith('confirmed.') || first.endsWith('confirmed venue booking.') ?
          'GSiS Venues booking confirmed' : 'GSiS Venues booking cancelled';
      MailApp.sendEmail({to:job.to,subject,body:job.text});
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

function runVenueMailRelay(event) {
  withVenueLock_(true, props => {
    const registered = props.getProperty(VENUE_TIMER);
    if (!registered || !event || String(event.triggerUid) !== registered) return;
    const identity = venueIdentity_();
    if (identity.audience !== props.getProperty(VENUE_AUDIENCE)) throw Error('Check audience.');
    for (let i=0; i<6 && MailApp.getRemainingDailyQuota() > 0; i++) {
      const {job} = venuePost_(identity.token,{op:'claim'});
      if (job === null) return;
      if (!job || typeof job.id !== 'string' || !VENUE_ID.test(job.id)) throw Error('Invalid claim.');
      const status = deliverNotice_(props,job);
      venuePost_(identity.token,{op:'ack',id:job.id,status});
    }
  });
}
