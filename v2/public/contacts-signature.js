// Preserve the Contacts signature template coordinates and school subject names.
export const subjects = [
  ['Art', 'Art'],
  ['CL', 'Chinese Language'],
  ['TL', 'Tamil Language'],
  ['ML', 'Malay Language'],
  ['SS', 'Social Studies'],
  ['Sci', 'Science'],
  ['Music', 'Music'],
  ['EL', 'English Language'],
  ['Math', 'Mathematics'],
  ['PHE', 'Physical Education'],
];
const canonical = (code) => ({ PE: 'PHE', MA: 'Math', Mathematics: 'Math', Science: 'Sci' })[code] || code;

export function designation(person, state) {
  const role = String(person.formalRole || '').trim();
  if (role && !/^Teacher(?:\b|\()/i.test(role)) return role;
  if (!state.deploymentAvailable) return 'Teacher';
  const selected = state.signatureSettings?.subjects?.map(canonical);
  const taught = new Set((person.teachingAssignments || []).map((a) => canonical(a.subject)));
  const names = subjects
    .filter(([code]) => (!selected || selected.includes(code)) && taught.has(code))
    .map(([, name]) => name)
    .sort((a, b) => a.localeCompare(b, 'en'));
  if (!names.length) return 'Teacher';
  return (
    'Teacher (' + (names.length === 1 ? names[0] : names.slice(0, -1).join(', ') + ' & ' + names.at(-1)) + ')'
  );
}

export function ownContact(state) {
  const email = state.user.email.trim().toLowerCase();
  const matches = state.people.filter((p) => p.emails?.gsps?.trim().toLowerCase() === email);
  if (!email.endsWith('@gsps.edu.sg') || matches.length !== 1)
    throw Error('Ask an administrator to link your school email to one contact record.');
  return matches[0];
}

let artwork;
async function loadArtwork() {
  const regular = new FontFace(
    'GSIS Outfit',
    'url("' + new URL('./contacts-Outfit-Regular.ttf', import.meta.url) + '")',
    { weight: '400' },
  );
  const bold = new FontFace(
    'GSIS Outfit',
    'url("' + new URL('./contacts-Outfit-Bold.ttf', import.meta.url) + '")',
    { weight: '700' },
  );
  const base = new Image();
  base.src = new URL('./contacts-template.png', import.meta.url).href;
  await Promise.all([regular.load(), bold.load(), base.decode()]);
  document.fonts.add(regular);
  document.fonts.add(bold);
  return base;
}

export async function drawSignature(canvas, name, title) {
  artwork ??= loadArtwork().catch(() => {
    artwork = null;
    throw Error('Signature artwork or fonts could not load. Please retry.');
  });
  const base = await artwork;
  canvas.width = base.naturalWidth;
  canvas.height = base.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error('Your browser cannot render a signature.');
  ctx.drawImage(base, 0, 0);
  const scale = canvas.width / 900;
  function line(text, weight, size, y, colour) {
    let n = size * scale;
    do {
      ctx.font = weight + ' ' + n + 'px "GSIS Outfit"';
      n -= 0.25;
    } while (ctx.measureText(text).width > 736 * scale && n >= 1);
    ctx.fillStyle = colour;
    ctx.fillText(text, 148 * scale, y * scale, 736 * scale);
  }
  line(name, 700, 28, 35, '#0A2A49');
  line(title, 400, 22, 61, '#000');
}

// The guide screenshots are public, static school instructions. No personal data is sent.
const website = 'https://www.gongshangpri.moe.edu.sg';
const link = '<a href="' + website + '" target="_blank" rel="noopener">' + website + '</a>';
const download = [
  'Download your signature',
  'Choose <strong>Download PNG</strong> and save the file on your computer.',
];
const outlook = [
  download,
  ['Open a new email', 'Choose <strong>Home → New Email</strong>.', 'outlook-new-email'],
  [
    'Open signature settings',
    'In the message, choose <strong>Message → Signature → Signatures…</strong>.',
    'outlook-signatures',
  ],
  [
    'Create a signature named GSPS',
    'Choose <strong>New</strong>, enter <strong>GSPS</strong> and select <strong>OK</strong>.',
    'outlook-create',
  ],
  [
    'Insert the PNG',
    'Select <strong>GSPS</strong>, then <strong>Add Image</strong>. Choose the PNG from step 1.',
    'outlook-insert-image',
  ],
  [
    'Link the image to the school website',
    'Select the image so a dotted outline appears. Choose <strong>Hyperlink</strong>.',
    'outlook-hyperlink',
    'Choose <strong>Existing File or Web Page</strong>. Enter ' +
      link +
      ' in <strong>Address</strong> and select <strong>OK</strong>.',
    'outlook-website',
  ],
  [
    'Choose defaults and save',
    'Under <strong>Choose default signature</strong>, select <strong>GSPS</strong> for new messages and optionally for replies and forwards. Select <strong>OK</strong>.',
    'outlook-defaults',
  ],
];
const gmail = [
  download,
  ['Open Gmail settings', 'Select the gear icon, then <strong>See all settings</strong>.', 'gmail-settings'],
  [
    'Create a signature named GSPS',
    'Under <strong>General</strong>, scroll to <strong>Signature</strong> and select <strong>Create new</strong>.',
    'gmail-create',
    'Enter <strong>GSPS</strong>, then select <strong>Create</strong>.',
    'gmail-name',
  ],
  [
    'Upload the PNG',
    'Select <strong>GSPS</strong> and choose <strong>Insert image</strong>.',
    'gmail-insert-image',
    'Select <strong>Google Drive → Upload → Browse</strong>. Choose the PNG from step 1.',
    'gmail-drive-upload',
    'When Gmail asks to let anyone view the signature image, select <strong>Allow</strong>.',
    'gmail-allow-view',
  ],
  [
    'Link the image to the school website',
    'Click beside the image. Hold <strong>Shift</strong> and press an arrow key to select the whole image in blue. Choose <strong>Add Link</strong>.',
    'gmail-select-link',
    'Click in the <strong>Text</strong> field, leave it empty and press <strong>Tab</strong>.',
    'gmail-link-text',
    'Enter ' + link + ' in the URL field and select <strong>Apply</strong>.',
    'gmail-link-url',
  ],
  [
    'Choose signature defaults',
    'Under <strong>Signature defaults</strong>, select <strong>GSPS</strong> for new emails and optionally for replies and forwards.',
    'gmail-defaults',
  ],
  [
    'Save your changes',
    'Scroll to the bottom of the settings page. Select <strong>Save Changes</strong> to keep your signature settings.',
    'gmail-save',
  ],
];

function guide(title, steps) {
  const platform = document.createElement('details');
  const heading = document.createElement('summary');
  heading.textContent = title;
  const list = document.createElement('ol');
  for (const [label, ...parts] of steps) {
    const item = document.createElement('li');
    const step = document.createElement('h3');
    step.textContent = label;
    item.append(step);
    for (let i = 0; i < parts.length; i += 2) {
      const p = document.createElement('p');
      p.innerHTML = parts[i];
      item.append(p);
      if (!parts[i + 1]) continue;
      const shot = document.createElement('a');
      shot.href = new URL('./contacts-guide-' + parts[i + 1] + '.png', import.meta.url).href;
      shot.target = '_blank';
      shot.rel = 'noreferrer';
      const image = new Image();
      image.alt = 'View screenshot of ' + p.textContent;
      image.loading = 'lazy';
      image.decoding = 'async';
      image.referrerPolicy = 'no-referrer';
      image.src = shot.href;
      shot.append(image);
      item.append(shot);
    }
    list.append(item);
  }
  platform.append(heading, list);
  return platform;
}
export function guides() {
  return [guide('Microsoft Outlook (desktop)', outlook), guide('Gmail', gmail)];
}
