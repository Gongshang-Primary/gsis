import { button, el } from './ui.js';

const maxBytes = 300 * 1024;
const limit = 22;

export function bookingEmail(notice) {
  const value = notice?.email;
  return ['Queued', 'Sent', 'Cancelled', 'Review'].includes(value) ? value : 'Skipped · ' + (value || 'No record');
}

export function proofLabel(status) {
  return ['Pending', 'Stored', 'Cancelled', 'Review'].includes(status)
    ? status === 'Review'
      ? 'Review needed'
      : status
    : '';
}

// Keep only pixels from the image. GPS, camera metadata and the original file
// name are never included in the command in a draft. Only the compressed JPEG can be recovered.
async function compress(file) {
  if (!/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type) || file.size > 24 * 1024 * 1024)
    throw Error('Choose a photo up to 24 MB.');
  const source = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw Error();
    const longest = Math.max(source.width, source.height);
    for (const [edge, quality] of [
      [1500, 0.84],
      [1280, 0.74],
      [1024, 0.65],
      [768, 0.6],
      [512, 0.55],
    ]) {
      const scale = Math.min(1, edge / longest);
      canvas.width = Math.max(1, Math.round(source.width * scale));
      canvas.height = Math.max(1, Math.round(source.height * scale));
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL('image/jpeg', quality);
      const jpeg = url.split(',')[1];
      if (url.startsWith('data:image/jpeg;base64,') && jpeg && jpeg.length <= (maxBytes / 3) * 4)
        return jpeg;
    }
    throw Error();
  } finally {
    source.close();
  }
}

export function custodyPhotos(items, inputs, restored = {}, changed = () => {}) {
  const blocks = [];
  const guidance = el('p', null, 'proof-help');
  inputs[items[0].id].closest('label').before(guidance);
  for (const { id: slot, name, requiredPhoto } of items) {
    const quantity = inputs[slot];
    const block = el('div', null, 'custody-photo');
    const preview = el('img');
    preview.alt = name + ' photo preview';
    preview.hidden = true;
    const message = el('small', 'Photo required');
    message.setAttribute('role', 'status');
    const picker = el('input');
    picker.type = 'file';
    picker.accept = 'image/*';
    picker.hidden = true;
    picker.setAttribute('aria-label', 'Photo for ' + name);
    const take = button('Take photo', () => {
      picker.setAttribute('capture', 'environment');
      picker.click();
    });
    const choose = button('Choose photo', () => {
      picker.removeAttribute('capture');
      picker.click();
    });
    block.append(preview, take, choose, picker, message);
    quantity.closest('label').after(block);
    const state = { slot, name, quantity, requiredPhoto, jpeg: '', pending: false };
    blocks.push(state);
    let version = 0;
    state.reset = reset;
    function reset() {
      ++version;
      state.jpeg = '';
      state.pending = take.disabled = choose.disabled = false;
      preview.hidden = true;
      preview.removeAttribute('src');
      take.textContent = 'Take photo';
      message.textContent = 'Photo required';
    }
    function update() {
      block.hidden = !requiredPhoto && !(quantity.valueAsNumber > 0);
      if (block.hidden) reset();
      const count = blocks.filter((b) => b.requiredPhoto || b.quantity.valueAsNumber > 0).length;
      guidance.textContent =
        count > limit
          ? 'Maximum 22 photos. Reduce the number of items before saving.'
          : 'Add one photo for each visible photo prompt, including empty return trolleys. Keep people and names out of view.';
    }
    quantity.addEventListener('input', update);
    update();
    function ready(jpeg) {
      state.jpeg = jpeg;
      preview.src = 'data:image/jpeg;base64,' + jpeg;
      preview.hidden = false;
      take.textContent = 'Retake';
      message.textContent = 'Ready to submit';
    }
    if (!block.hidden && typeof restored[slot] === 'string') ready(restored[slot]);
    picker.onchange = async () => {
      const file = picker.files[0];
      picker.value = '';
      if (
        !file ||
        block.hidden ||
        (blocks.filter((b) => b.jpeg || b.pending).length >= limit && !state.jpeg)
      )
        return;
      reset();
      const attempt = version;
      state.pending = take.disabled = choose.disabled = true;
      message.textContent = 'Preparing photo…';
      try {
        const jpeg = await compress(file);
        if (version !== attempt || !block.isConnected) return;
        ready(jpeg);
      } catch {
        if (version === attempt)
          message.textContent = 'Cannot read this photo. Choose a JPEG or PNG up to 24 MB.';
      } finally {
        if (version === attempt) {
          state.pending = take.disabled = choose.disabled = false;
          changed();
        }
      }
    };
  }
  const read = (values) => {
    const required = blocks.filter(({ slot, requiredPhoto }) => requiredPhoto || Number(values[slot]) > 0);
    if (required.length > limit) throw Error('Maximum 22 photos per submission.');
    return required.map(({ slot, jpeg, name, pending }) => {
      if (pending) throw Error('Wait for the photo of ' + name + ' to finish.');
      if (!jpeg) throw Error('Add a photo of ' + name + '.');
      return { slot, jpeg };
    });
  };
  read.reset = () => blocks.forEach(b => b.reset());
  read.snapshot = () => Object.fromEntries(blocks.filter(b => b.jpeg).map(b => [b.slot, b.jpeg]));
  return read;
}
