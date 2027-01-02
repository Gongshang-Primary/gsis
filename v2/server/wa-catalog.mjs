// School template identities and positional fields are versioned locally for V2.
// A complete provider listing supersedes every saved status.
import retained from './wa-templates.json' with { type: 'json' };

const identity = (t) => t.name + ':' + t.language;
const contracts = new Map(retained.map((t) => [identity(t), t]));
const upper = (text) => String(text ?? '').toUpperCase();
const venueFields = ['recipient_name', 'event', 'venue', 'date', 'status', 'manage_url'];

// Planned Venues contract. No entry appears in the fallback and no send is possible
// until the exact approved template is returned by a Meta refresh.
export const venueTemplate = {
  name: 'gsis_venue_booking_v1',
  language: 'en_GB',
  category: 'UTILITY',
  components: [
    {
      type: 'BODY',
      text: 'Hi {{1}}, a venue booking was {{2}}. Venue: {{3}}. Date: {{4}}. Status: {{5}}. Sign in at {{6}} to review this booking.',
    },
  ],
};
contracts.set(identity(venueTemplate), {
  ...venueTemplate,
  key: 'venue_booking',
  preferred: true,
  fields: venueFields,
});

export const venueApprovalTemplate = {
  "name": "gsis_venue_approval_v1",
  "language": "en_GB",
  "category": "UTILITY",
  "components": [
    {
      "type": "BODY",
      "text": "Booking request\n\n{{1}} wishes to book a venue requiring your approval:\nVenue: {{2}}\nDate (Day): {{3}}\nTime: From {{4}} to {{5}}\n\nSign into GSiS Venue to review this booking."
    },
    {
      "type": "BUTTONS",
      "buttons": [
        {
          "type": "URL",
          "text": "Review booking",
          "url": "https://gsis.gsps.edu.sg/v2/venues/?booking={{1}}"
        }
      ]
    }
  ]
};
contracts.set(identity(venueApprovalTemplate), {
  ...venueApprovalTemplate,
  key: 'venue_approval',
  preferred: true,
  fields: ['requester','venue','day','start','end'],
});

export const venueCancellationTemplate = {
  "name": "gsis_venue_cancellation_v1",
  "language": "en_GB",
  "category": "UTILITY",
  "components": [
    {
      "type": "BODY",
      "text": "Your venue booking has been cancelled due to a timetable change.\n\n*Venue:* {{1}}\n*Date (Day):* {{2}}\n*Time:* {{3}}\n*Reason:* {{4}}\n\nPlease arrange an alternative venue."
    },
    {
      "type": "BUTTONS",
      "buttons": [
        {
          "type": "URL",
          "text": "View booking",
          "url": "https://gsis.gsps.edu.sg/v2/venues/?booking={{1}}"
        }
      ]
    }
  ]
};
contracts.set(identity(venueCancellationTemplate), {
  ...venueCancellationTemplate,
  key: 'venue_cancellation',
  preferred: true,
  fields: ['venue','day','time','reason'],
});

// This proposal has no fallback status. Match only an approved live listing.
export const venueOwnerTemplate = {
  "name": "gsis_venue_owner_v1",
  "language": "en_GB",
  "category": "UTILITY",
  "components": [
    {
      "type": "BODY",
      "text": "Confirmed venue booking\n\n{{1}} has booked a room you manage.\nVenue: {{2}}\nDate (Day): {{3}}\nTime: From {{4}} to {{5}}\n\nNo approval is needed for this date."
    },
    {
      "type": "BUTTONS",
      "buttons": [
        {
          "type": "URL",
          "text": "View booking",
          "url": "https://gsis.gsps.edu.sg/v2/venues/?booking={{1}}"
        }
      ]
    }
  ]
};
contracts.set(identity(venueOwnerTemplate), {
  ...venueOwnerTemplate,
  key: 'venue_owner',
  preferred: true,
  fields: ['requester','venue','day','start','end'],
});

// Only copy public schema. Meta's examples can contain real names, phone numbers and signed media URLs.
function publicComponent(c) {
  const result = { type: upper(c.type) };
  if (c.format) result.format = upper(c.format);
  if (typeof c.text === 'string') result.text = c.text;
  if (Array.isArray(c.buttons)) {
    result.buttons = c.buttons.map((b) => ({
      type: upper(b.type),
      text: String(b.text ?? ''),
      ...(upper(b.type) === 'URL' && { url: String(b.url ?? '') }),
    }));
  }
  return result;
}

export function sanitizeTemplates(metaRows) {
  if (!Array.isArray(metaRows)) throw Error('Invalid template listing.');
  return metaRows.map((t) => {
    if (typeof t?.name !== 'string' || typeof t.language !== 'string' || !t.name || !t.language)
      throw Error('Invalid template metadata.');
    return {
      name: t.name,
      language: t.language,
      status: upper(t.status),
      category: upper(t.category),
      components: Array.isArray(t.components) ? t.components.map(publicComponent) : [],
    };
  });
}

function textBindings(text, prefix, fields) {
  const slots = [...new Set(Array.from(text.matchAll(/\{\{([^{}]+)\}\}/g), (m) => m[1]))];
  if (!slots.length) return [];
  if (slots.every((s) => /^[1-9]\d*$/.test(s))) {
    slots.sort((a, b) => Number(a) - Number(b));
    if (slots.some((s, i) => Number(s) !== i + 1))
      throw Error('Template numbers must start at 1 and have no gaps.');
    return slots.map((s, i) => ({ field: fields?.[i] || prefix + '_' + s }));
  }
  if (!slots.every((s) => /^[a-z][a-z0-9_]*$/.test(s))) throw Error('Invalid or mixed template variables.');
  return slots.map((s) => ({ field: prefix === 'header' ? 'header_' + s : s, parameter_name: s }));
}

function compile(meta) {
  const c = contracts.get(identity(meta));
  const components = meta.components;
  const body = components.find((c) => c.type === 'BODY')?.text ?? '';
  const row = {
    id: String(meta.id ?? ''),
    key: c?.key ?? meta.name,
    name: meta.name,
    language: meta.language,
    category: upper(meta.category),
    status: upper(meta.status) || 'UNKNOWN',
    preferred: false,
    body,
    components,
    button: null,
    parameters: [],
    bindings: [],
    unsupported: '',
  };
  try {
    if (!body) throw Error('Missing template components. Refresh from Meta.');
    let buttons = 0;
    for (const component of components) {
      const { type, format, text = '' } = component;
      if (type === 'BODY' || type === 'HEADER') {
        const section = type.toLowerCase();
        if (type === 'HEADER' && format && format !== 'TEXT') {
          if (!['IMAGE', 'DOCUMENT', 'VIDEO'].includes(format))
            throw Error('Unsupported header format ' + format);
          row.bindings.push({
            type: section,
            fields: [{ field: 'header_media_url', media: format.toLowerCase() }],
          });
          continue;
        }
        const known =
          type === 'BODY' && body === c?.components.find((p) => p.type === 'BODY')?.text ? c.fields : null;
        let fields = textBindings(text, section, known);
        if (
          type === 'BODY' &&
          !known &&
          /venue/i.test(meta.name) &&
          fields.length === 6 &&
          !fields[0].parameter_name
        ) {
          fields = venueFields.map((field) => ({ field }));
        }
        if (fields.length) row.bindings.push({ type: section, fields });
      } else if (type === 'BUTTONS') {
        for (const b of component.buttons ?? []) {
          const index = String(buttons++);
          if (b.type === 'URL') {
            row.button ??= 'static';
            if (!b.url.includes('{{')) continue;
            if (!/^[^{}]*\{\{1\}\}$/.test(b.url)) throw Error('Unsupported URL button variables.');
            const field = (c?.key.startsWith('lord_') || c?.key.startsWith('venue_')) ? 'booking_suffix' : c ? 'linkToken' : 'button_' + index;
            row.button = 'token';
            row.bindings.push({ type: 'button', sub_type: 'url', index, fields: [{ field }] });
          } else if (b.type === 'COPY_CODE') {
            row.bindings.push({
              type: 'button',
              sub_type: 'copy_code',
              index,
              fields: [{ field: 'coupon_' + index }],
            });
          } else if (!['PHONE_NUMBER', 'QUICK_REPLY'].includes(b.type))
            throw Error('Unsupported button ' + b.type);
        }
      } else if (type !== 'FOOTER') throw Error('Unsupported component ' + type);
    }
    row.parameters = [...new Set(row.bindings.flatMap((b) => b.fields.map((f) => f.field)))];
    // Do not send an operational message using stale field meanings, a different URL, or a new header.
    // Only exact approved contracts are automatic. Other live variants remain available for manual testing.
    row.preferred =
      !!c?.preferred &&
      (!c.key.startsWith('venue_') || row.category === c.category) &&
      row.status === 'APPROVED' &&
      JSON.stringify(components) === JSON.stringify(c.components);
  } catch (error) {
    row.unsupported = error.message;
  }
  return row;
}

export const fallbackTemplates = retained.map(compile);

export function mergeTemplates(metaRows) {
  if (!Array.isArray(metaRows)) return fallbackTemplates;
  const merged = new Map(
    fallbackTemplates.map((t) => [identity(t), { ...t, status: 'NOT_LISTED', preferred: false }]),
  );
  for (const t of sanitizeTemplates(metaRows)) {
    merged.set(identity(t), compile(t));
  }
  return [...merged.values()];
}

// The reviewed snapshot shares its wording and argument contract with the fallback.
export const snapshotTemplates = mergeTemplates(retained);

function parameter(binding, slot, data) {
  const { field, parameter_name, media } = slot;
  const value = Object.hasOwn(data, field) ? data[field] : null;
  if (typeof value !== 'string' && !Number.isFinite(value)) throw Error('Missing value for ' + field);
  const text = String(value).replace(/\s+/gu, ' ').trim();
  if (!text) throw Error('Missing value for ' + field);
  if (text.length > 1000) throw Error('Value too long for ' + field);
  if (field === 'linkToken' && !/^[A-Za-z0-9._~-]{1,256}$/.test(text))
    throw Error('Invalid private link token.');
  if (media) {
    let url;
    try {
      url = new URL(text);
    } catch {}
    if (url?.protocol !== 'https:' || url.username || url.password) throw Error('Enter a secure media URL.');
    return { type: media, [media]: { link: url.href } };
  }
  if (binding.sub_type === 'copy_code') return { type: 'coupon_code', coupon_code: text };
  return { type: 'text', text, ...(parameter_name && { parameter_name }) };
}

export function renderTemplate(template, data = {}) {
  if (!template || template.status !== 'APPROVED') throw Error('WhatsApp template is not approved.');
  if (template.unsupported) throw Error(template.unsupported);
  const components = template.bindings.map(({ fields, ...binding }) => ({
    ...binding,
    parameters: fields.map((slot) => parameter(binding, slot, data)),
  }));
  return {
    name: template.name,
    language: { code: template.language },
    ...(components.length && { components }),
  };
}

export function templateFor(key, data, catalog = fallbackTemplates) {
  const t = catalog.find((t) => t.key === key && t.preferred && t.status === 'APPROVED');
  if (!t) throw Error('No approved operational template for ' + key);
  return renderTemplate(t, data);
}
