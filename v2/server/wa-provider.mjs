import { Problem } from './classes.mjs';
import { sanitizeTemplates } from './wa-catalog.mjs';

// Pin the account and sender to Gongshang Primary. Never forward a token to a pagination URL.
export const graph = 'https://graph.facebook.com/v23.0/';
export const account = '971916692625997',
  sender = '1330932803442822';
export const ready = (env) => Boolean(env.WHATSAPP_ACCESS_TOKEN?.trim());
export function options(env) {
  if (!ready(env)) throw new Problem('Missing WhatsApp credential.', 503);
  return {
    // Workers supports manual redirects without compatibility flags. Never forward the bearer token.
    redirect: 'manual',
    signal: AbortSignal.timeout(10000),
    headers: {
      Authorization: 'Bearer ' + env.WHATSAPP_ACCESS_TOKEN?.trim(),
      'Content-Type': 'application/json',
    },
  };
}
export function phone(input) {
  const n = typeof input === 'string' ? input.trim().replace(/[ ()-]/g, '') : '';
  if (/^[89]\d{7}$/.test(n)) return '65' + n;
  if (/^65[89]\d{7}$/.test(n) || /^\+[1-9]\d{7,14}$/.test(n)) return n.replace(/^\+/, '');
  throw new Problem('Enter a Singapore mobile number or include + and the country code.');
}
// Only consume opaque cursors. Provider URLs and raw errors never leave this boundary.
const explanation = new Map([
  [190, 'Check the access token.'],
  [10, 'Check app permissions.'],
  [200, 'Check account access.'],
  [131026, 'Check the recipient’s WhatsApp number.'],
  [131047, 'Use an approved template outside the reply window.'],
  [131042, 'Check the business payment method.'],
  [131048, 'Check the sender quality and sending limits.'],
  [132000, 'Refresh the template and check its fields.'],
  [132001, 'Check the template name and language.'],
  [132015, 'The template is paused.'],
  [132016, 'The template is disabled.'],
]);
function rejection(response, result) {
  const code = Number(result?.error?.code) || response.status;
  return (
    'Meta rejected the request (code ' +
    code +
    '). ' +
    (explanation.get(code) || 'Review the request before retrying.')
  );
}
async function readMeta(env, send, url, signal = AbortSignal.timeout(15000)) {
  const response = await send(url, { ...options(env), signal });
  if (response.status >= 300 && response.status < 400)
    throw new Problem('Unexpected redirect from Meta. The request was stopped.', 502);
  const body = await response.json();
  if (!response.ok || body?.error) throw new Problem(rejection(response, body), 502);
  return body;
}
async function listing(env, send, resource, fields) {
  const rows = [],
    seen = new Set();
  let after = '';
  const signal = AbortSignal.timeout(15000);
  for (let i = 0; i < 15; i++) {
    const url = new URL(graph + account + '/' + resource);
    url.search = new URLSearchParams({ fields, limit: 100, ...(after && { after }) });
    const body = await readMeta(env, send, url, signal);
    if (!Array.isArray(body?.data)) break;
    rows.push(...body.data);
    if (!body.paging?.next) return rows;
    after = body.paging.cursors?.after;
    if (typeof after !== 'string' || !after || seen.has(after)) break;
    seen.add(after);
  }
  throw new Problem('Incomplete response from Meta.', 502);
}
export const displayNumber = '+65 9783 6300';
export async function verifySender(env, send = fetch) {
  if (!ready(env)) throw new Problem('Add the WhatsApp access token first.', 503);
  try {
    // The messaging account owns templates. Read the linked phone at its own Graph node.
    const url = new URL(graph + sender);
    url.searchParams.set('fields', 'id,display_phone_number,status,code_verification_status');
    const number = await readMeta(env, send, url);
    if (number?.id !== sender)
      throw new Problem(
        'Meta returned an unexpected sender ID. Check access to the school phone.',
        409,
      );
    const digits = String(number.display_phone_number ?? '').replace(/[^0-9]/g, '');
    if (digits !== displayNumber.replace(/[^0-9]/g, ''))
      throw new Problem('The sender’s display number does not match the school number.', 409);
    // A connected number can have an expired original verification code.
    const status = String(number.status || '').toUpperCase();
    const verified = number.code_verification_status === 'VERIFIED';
    if (status ? !['CONNECTED', 'LINKED'].includes(status) : !verified)
      throw new Problem(
        'Meta has not confirmed an active registration for the school number.',
        409,
      );
  } catch (e) {
    if (e instanceof Problem) throw e;
    throw new Problem('Could not check the school number with Meta.', 502);
  }
}
export async function retrieve(env, send = fetch) {
  try {
    const rows = await listing(
      env,
      send,
      'message_templates',
      'name,language,category,status,components',
    );
    const clean = sanitizeTemplates(rows);
    if (clean.length === rows.length && JSON.stringify(clean).length < 450000) return clean;
  } catch (e) {
    if (e instanceof Problem) throw e;
  }
  throw new Problem(
    'Could not refresh the complete list from Meta. The saved catalogue is unchanged.',
    502,
  );
}
export const schoolMenu = {
  type: 'list',
  body: {
    text: '*This number is no longer actively manned by staff member*\n\nGongshang Primary WhatsApp Notifier. Please select an action:',
  },
  action: {
    button: 'School contact menu',
    sections: [
      {
        title: 'School services',
        rows: [
          {
            id: 'gsis_report_absence',
            title: '1. Report Absence',
            description: 'Open the current relief system',
          },
          {
            id: 'gsis_urgent',
            title: '2. Urgent Message',
            description: 'Type a message for the Relief Team',
          },
          { id: 'gsis_layout', title: '3. School Layout' },
          {
            id: 'gsis_devices',
            title: '4. Collect / Return ICT',
            description: 'Open the LORD device portal',
          },
          {
            id: 'gsis_office',
            title: '5. Call General Office',
            description: 'Use the ordinary telephone number',
          },
        ],
      },
    ],
  },
};

export function submitMenu(env, to, office, send = fetch) {
  if (!office) return sendMessage(env, to, { type: 'interactive', interactive: schoolMenu }, send);
  const contact = {
    name: { formatted_name: 'Gongshang Primary General Office', first_name: 'General Office' },
    org: { company: 'Gongshang Primary School' },
    phones: [{ phone: office, type: 'WORK' }],
  };
  return sendMessage(env, to, { type: 'contacts', contacts: [contact] }, send);
}

export function submit(env, to, template, send = fetch) {
  return sendMessage(env, to, { type: 'template', template }, send);
}
export const submitText = (env, to, body, send = fetch) =>
  sendMessage(env, to, { type: 'text', text: { body, preview_url: false } }, send);

export const uncertain = Object.freeze({
  status: 'uncertain',
  detail: 'No definitive response. Check Meta before sending again.',
});

// A single attempt for every kind of message. Only a definite refusal is retryable.
async function sendMessage(env, to, content, send) {
  const request = { messaging_product: 'whatsapp', recipient_type: 'individual', to, ...content };
  try {
    const response = await send(graph + sender + '/messages', {
      ...options(env),
      method: 'POST',
      body: JSON.stringify(request),
    });
    const body = await response.json();
    const [message] = body?.messages ?? [];
    if (
      response.ok &&
      !body.error &&
      typeof message?.id === 'string' &&
      message.id.trim() &&
      message.id.length <= 512
    ) {
      const held = message.message_status === 'held_for_quality_assessment';
      return {
        status: 'accepted',
        receipt: message.id,
        detail: held
          ? 'Held by Meta for quality assessment. Delivery is unconfirmed.'
          : 'Accepted by Meta. Delivery is unconfirmed.',
      };
    }
    if (
      !message?.id &&
      response.status >= 400 &&
      response.status < 500 &&
      response.status !== 408 &&
      body?.error
    )
      return { status: 'rejected', detail: rejection(response, body) };
  } catch {}
  return uncertain;
}
