import test from 'node:test';
import assert from 'node:assert/strict';
import {
  venueTemplate, venueApprovalTemplate,
  fallbackTemplates,
  snapshotTemplates,
  mergeTemplates,
  sanitizeTemplates,
  renderTemplate,
  templateFor,
} from '../server/wa-catalog.mjs';

const find = (name) => snapshotTemplates.find((t) => t.name === name);
const fixture = (row) => Object.fromEntries(row.parameters.map((field) => [field, 'test_' + field]));
const provider = (name, components, language = 'en_GB') => ({
  name,
  language,
  status: 'APPROVED',
  category: 'UTILITY',
  components,
});

test('Every captured Meta template renders a complete payload, including 7 LORD variants and the static sample', () => {
  assert.equal(snapshotTemplates.length, 55);
  assert.equal(snapshotTemplates.filter((t) => t.name.startsWith('lord_')).length, 7);
  assert.equal(snapshotTemplates.filter((t) => t.button === 'token').length, 20);
  assert.equal(snapshotTemplates.filter((t) => t.button === 'static').length, 9);
  assert.equal(new Set(snapshotTemplates.map((t) => t.name + ':' + t.language)).size, 55);
  assert.deepEqual(fallbackTemplates, snapshotTemplates);
  for (const row of snapshotTemplates) {
    const data = fixture(row);
    const payload = renderTemplate(row, data);
    assert.equal(payload.name, row.name);
    assert.deepEqual(payload.language, { code: row.language });
    const components = payload.components ?? [];
    const bodyCount = new Set(row.body.match(/\{\{\d+\}\}/g)).size;
    assert.equal(components.find((c) => c.type === 'body')?.parameters.length ?? 0, bodyCount, row.name);
    const buttons = row.components.flatMap((c) => c.buttons ?? []);
    assert.equal(
      components.filter((c) => c.type === 'button').length,
      buttons.filter((b) => b.url.includes('{{1}}')).length,
    );
    for (const field of row.parameters) {
      assert.throws(() => renderTemplate(row, { ...data, [field]: ' ' }), /Missing value/);
    }
  }
  assert.deepEqual(renderTemplate(find('hello_world')), { name: 'hello_world', language: { code: 'en_US' } });
  assert.doesNotMatch(JSON.stringify(snapshotTemplates), /example|REPLACE_LORD_HOST/);
});

test('Operational routes select the approved body links and current evening wording, with no system alerts', () => {
  const operational = snapshotTemplates.filter((t) => t.preferred);
  assert.equal(operational.length, 24);
  assert.equal(new Set(operational.map((t) => t.key)).size, 24);
  for (const t of operational) assert.equal(templateFor(t.key, fixture(t)).name, t.name);
  assert.equal(operational.find((t) => t.key === 'relief_evening').name, 'gsis_relief_evening_v2');
  assert.throws(() => templateFor('system_alert', {}), /No approved/);
  const payload = templateFor('relief_assignment', {
    private_timetable_url: 'https://example.org/roster/?date=2030-01-03',
    lessons_periods_venues: 'P2\nRoom B',
    recipient_name: 'Teacher',
    duty_date: '03 Jan',
  });
  assert.equal(payload.name, 'gsis_relief_assignment_v1');
  assert.deepEqual(payload.components, [
    {
      type: 'body',
      parameters: ['Teacher', '03 Jan', 'P2 Room B', 'https://example.org/roster/?date=2030-01-03'].map(
        (text) => ({ type: 'text', text }),
      ),
    },
  ]);
});

test('Private buttons reuse one token for two URLs, require a suffix and never send a full URL as a token', () => {
  const row = find('gsis_timetable_updated_button_v2');
  assert.deepEqual(row.parameters, ['recipient_name', 'duty_date', 'change_details', 'linkToken']);
  const data = { ...fixture(row), linkToken: 'T._-~123' };
  const { components } = renderTemplate(row, data);
  assert.deepEqual(
    components.slice(1),
    ['0', '1'].map((index) => ({
      type: 'button',
      sub_type: 'url',
      index,
      parameters: [{ type: 'text', text: data.linkToken }],
    })),
  );
  for (const linkToken of ['https://example.org/fake', 'a'.repeat(257), 'a b']) {
    assert.throws(() => renderTemplate(row, { ...data, linkToken }), /Invalid private/);
  }
  const booking = find('lord_booking_success_v18');
  assert.equal(booking.parameters.at(-1), 'booking_suffix');
  assert.equal(
    renderTemplate(booking, { ...fixture(booking), booking_suffix: '?id=sample' }).components.at(-1)
      .parameters[0].text,
    '?id=sample',
  );
});

test('Complete provider refresh disables missing, paused or revised contracts for operational use', () => {
  const original = find('gsis_relief_assignment_v1');
  const samples = [
    [],
    [{ ...original, status: 'PAUSED' }],
    [{ ...original, components: [{ type: 'BODY', text: 'Different message {{1}}' }] }],
    [
      {
        ...original,
        components: [
          ...original.components,
          { type: 'BUTTONS', buttons: [{ type: 'URL', url: 'https://example.org/{{1}}' }] },
        ],
      },
    ],
  ];
  for (const rows of samples) {
    const updated = mergeTemplates(rows);
    assert.throws(() => templateFor(original.key, fixture(original), updated), /No approved/);
  }
  const empty = mergeTemplates([]);
  assert.ok(empty.every((t) => t.status === 'NOT_LISTED'));
  assert.throws(() => renderTemplate(empty[0], fixture(empty[0])), /not approved/);
  assert.equal(templateFor(original.key, fixture(original), mergeTemplates([original])).name, original.name);
});

test('New languages, named parameters, optional clicks and indexed URL buttons survive refresh without examples', () => {
  const meta = provider('test_new', [
    { type: 'HEADER', format: 'TEXT', text: 'Hi {{name}}' },
    { type: 'BODY', text: '{{pupil}} at {{time}} with {{pupil}}', example: { body_text: ['PRIVATE'] } },
    {
      type: 'BUTTONS',
      buttons: [
        { type: 'QUICK_REPLY', text: 'OK' },
        { type: 'URL', url: 'https://example.org/{{1}}', example: ['PRIVATE'] },
      ],
    },
  ]);
  const rows = sanitizeTemplates([meta, { ...meta, language: 'fr', extra: 'PRIVATE' }]);
  assert.doesNotMatch(JSON.stringify(rows), /PRIVATE/);
  const templates = mergeTemplates(rows).filter((t) => t.name === 'test_new');
  assert.equal(templates.length, 2);
  const row = templates[1];
  assert.deepEqual(row.parameters, ['header_name', 'pupil', 'time', 'button_1']);
  const payload = renderTemplate(row, fixture(row));
  assert.equal(payload.language.code, 'fr');
  assert.deepEqual(
    payload.components[1].parameters.map((p) => p.parameter_name),
    ['pupil', 'time'],
  );
  assert.equal(payload.components[2].index, '1');
});

test('Venue contract, media header and unsupported provider schemas', () => {
  const venue = provider('venue_request', [
    { type: 'HEADER', format: 'DOCUMENT' },
    { type: 'BODY', text: '{{1}} {{2}} {{3}} {{4}} {{5}} {{6}}' },
  ]);
  const unsupported = provider('unknown', [{ type: 'BODY', text: '{{1}} {{3}}' }]);
  const [a, b] = mergeTemplates([venue, unsupported]).slice(-2);
  assert.deepEqual(a.parameters, [
    'header_media_url',
    'recipient_name',
    'event',
    'venue',
    'date',
    'status',
    'manage_url',
  ]);
  assert.throws(() => renderTemplate(a, fixture(a)), /secure media/);
  assert.equal(
    renderTemplate(a, { ...fixture(a), header_media_url: 'https://example.org/sample.pdf' }).components[0]
      .parameters[0].type,
    'document',
  );
  assert.match(b.unsupported, /no gaps/);
  assert.throws(() => renderTemplate(b, {}), /no gaps/);
});

test('Venues only activates after a refresh with the exact approved six field contract', () => {
  const data = {
    recipient_name: 'Teacher',
    event: 'amended',
    venue: 'Hall',
    date: '2027-02-03',
    status: 'Pending',
    manage_url: 'https://example.org/venues/',
  };
  assert.throws(() => templateFor('venue_booking', data), /No approved/);
  const approved = { ...venueTemplate, status: 'APPROVED' };
  const payload = templateFor('venue_booking', data, mergeTemplates([approved]));
  assert.equal(payload.name, 'gsis_venue_booking_v1');
  assert.deepEqual(
    payload.components[0].parameters.map((p) => p.text),
    Object.values(data),
  );
  for (const changes of [
    { language: 'fr' },
    { status: 'PENDING' },
    { name: 'venue_notice' },
    { components: [{ type: 'BODY', text: 'Venue {{1}} {{2}} {{3}} {{4}} {{5}} {{6}}' }] },
  ]) {
    assert.throws(
      () => templateFor('venue_booking', data, mergeTemplates([{ ...approved, ...changes }])),
      /No approved/,
    );
  }
});

test('Venue approvals bind the five body fields and put only the booking ID in the review button', () => {
  const values = {requester:'Alex Tan', venue:'B1-01 · Science Lab', day:'6 Jan 2027 (Wed)',
    start:'P4 09:00',end:'P6 10:30',booking_suffix:crypto.randomUUID()};
  const render = contract => templateFor('venue_approval', values, mergeTemplates([contract]));
  const approved = {...venueApprovalTemplate,status:'APPROVED'};
  const payload = render(approved);
  assert.equal(payload.name,'gsis_venue_approval_v1');
  const [body,button] = payload.components;
  assert.deepEqual(body.parameters.map(p=>p.text), Object.values(values).slice(0,5));
  assert.equal(button.sub_type,'url');
  assert.equal(button.parameters[0].text,values.booking_suffix);
  assert.throws(()=>render({...approved,status:'PENDING'}), /No approved/);
  const changed = structuredClone(approved);
  changed.components[1].buttons[0].url = 'https://example.org/{{1}}';
  assert.throws(()=>render(changed), /No approved/);
});

test('Venue cancellation and owner notices require separate approved wording and the exact school link',async()=>{
  const {venueCancellationTemplate,venueOwnerTemplate}=await import('../server/wa-catalog.mjs');
  for(const [key,template,body] of [
    ['venue_cancellation',venueCancellationTemplate,{venue:'Lab',day:'6 Jan 2027 (Wed)',time:'09:00 to 10:00',reason:'the baseline timetable requires the room'}],
    ['venue_owner',venueOwnerTemplate,{requester:'Example',venue:'Lab',day:'6 Jan 2027 (Wed)',start:'P4 09:00',end:'P5 10:00'}],
  ]) {
    const values={...body,booking_suffix:crypto.randomUUID()};
    const render=t=>templateFor(key,values,mergeTemplates([t]));
    const approved={...template,status:'APPROVED'};
    const [content,button]=render(approved).components;
    assert.deepEqual(content.parameters.map(p=>p.text),Object.values(body));
    assert.equal(button.parameters[0].text,values.booking_suffix);
    for (const changes of [{status:'PENDING'},{language:'en_US'},{category:'MARKETING'}])
      assert.throws(()=>render({...approved,...changes}),/No approved/);
    const changed=structuredClone(approved);
    changed.components[1].buttons[0].url='https://example.org/{{1}}';
    assert.throws(()=>render(changed),/No approved/);
    const different=structuredClone(approved);
    different.components[0].text+=' Other wording.';
    assert.throws(()=>render(different),/No approved/);
  }
});
