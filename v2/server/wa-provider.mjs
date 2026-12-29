import { Problem } from './classes.mjs';
import { sanitizeTemplates } from './wa-catalog.mjs';

// Pin the account and sender to Gongshang Primary. Never forward a token to a pagination URL.
export const graph = 'https://graph.facebook.com/v23.0/';
export const account = '971916692625997',
  sender = '1330932803442822';
export const ready = (env) => Boolean(env.WHATSAPP_ACCESS_TOKEN?.trim());
export function options(env) {
  return {
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
    headers: {
      Authorization: 'Bearer ' + env.WHATSAPP_ACCESS_TOKEN,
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
export async function retrieve(env, send = fetch) {
  const rows = [];
  let after = '';
  try {
    for (let i = 0; i < 15; i++) {
      const url = new URL(graph + account + '/message_templates');
      url.search = new URLSearchParams({
        limit: 100,
        fields: 'name,language,category,status,components',
        ...(after && { after }),
      });
      const response = await send(url, options(env));
      if (!response.ok) break;
      const result = await response.json();
      if (!Array.isArray(result.data)) break;
      rows.push(...result.data);
      if (!result.paging?.next) {
        const clean = sanitizeTemplates(rows);
        if (clean.length === rows.length && JSON.stringify(clean).length < 450000) return clean;
        break;
      }
      after = result.paging.cursors?.after;
      if (!after) break;
    }
  } catch {}
  throw new Problem(
    'Could not refresh the complete list from Meta. Check account access. The saved catalogue is unchanged.',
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
async function sendMessage(env, to, payload, send) {
  try {
    const response = await send(graph + sender + '/messages', {
      ...options(env),
      method: 'POST',
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        ...payload,
      }),
    });
    const result = await response.json();
    const receipt = result.messages?.[0]?.id;
    if (response.ok && typeof receipt === 'string' && receipt)
      return {
        status: 'accepted',
        detail: 'Accepted by Meta. Delivery is unconfirmed.',
        receipt,
      };
    if (response.status >= 400 && response.status < 500 && result.error)
      return {
        status: 'rejected',
        detail: 'Meta rejected the request (code ' + (Number(result.error.code) || response.status) + ').',
      };
  } catch {}
  return {
    status: 'uncertain',
    detail: 'No definitive response. Check Meta before sending again.',
  };
}
