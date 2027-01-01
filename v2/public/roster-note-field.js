import { el } from './ui.js';
import { reportNoteLimit } from './roster-report-size.js';

export const instructionDelivery='For instructions over 750 characters, any WhatsApp notice directs the teacher to sign in to My Relief Duties for the full text.';

export function noteCounter(field) {
  field.maxLength=reportNoteLimit;
  const counter=el('small',null,'note-counter');
  function update() {
    counter.classList.remove('ops-warning');
    counter.removeAttribute('role');
    counter.textContent=field.value.length+' / '+field.maxLength+' characters';
  }
  function check(event, inserted) {
    if (field.readOnly || !inserted) return;
    const retained=field.value.length-(field.selectionEnd-field.selectionStart);
    if (retained+inserted.replace(/\r\n?/g,'\n').length<=field.maxLength) return;
    event.preventDefault();
    counter.classList.add('ops-warning');
    counter.setAttribute('role','alert');
    counter.textContent='Text exceeds '+field.maxLength+' characters. No text added. '+
      (field.maxLength-retained)+' characters available.';
  }
  field.addEventListener('paste',event=>check(event,event.clipboardData?.getData('text/plain')));
  field.addEventListener('beforeinput',event=>check(event,event.data));
  field.addEventListener('input',update);
  update();
  return {counter,update};
}
