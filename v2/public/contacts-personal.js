import { excelButtons } from './excel.js';
import { sheet } from './table.js';
import { button, el } from './ui.js';
import { designation, ownContact, drawSignature, guides } from './contacts-signature.js';

const mobile = 'Mobile No';

export function renderDIY(root, state, { api, status, refresh, temp }) {
  const owner = state.user.email;
  const name=temp ? 'Statutory Name' : 'Preferred Name';
  const mobilePattern=temp ? /^\d{8}$/ : /^[89]\d{7}$/;
  const mobileHelp=temp ? 'Enter eight digits or leave Mobile No blank.' :
    'Enter eight digits starting with 8 or 9, or leave Mobile No blank.';
  const form = el('form', null, 'contacts-diy');
  const grid = el('div');
  const tools = el('div', null, 'personal-actions');
  const reload = button('Reload', load);
  const chooser = button('Columns', () => table.columnsMenu(chooser));
  const saveLabel = temp ? 'Save to v0.9' : 'Save changes';
  const save = el('button', saveLabel, 'primary');
  save.disabled = true;
  tools.append(reload);
  form.append(tools, grid);
  root.replaceChildren(form);

  let table,
    rows = [],
    request,
    disposed = false,
    saving = false;
  const active = () => !disposed && state.user.email === owner;
  const changes = () =>
    rows
      .filter((r) => r.value !== r.expected)
      .map(({ recordId, field, value, expected }) => ({ id: recordId, field, value, expected }));
  function sync() {
    save.disabled = saving || !changes().length;
    reload.disabled = saving;
    save.textContent = saving ? 'Saving…' : request ? 'Retry save' : saveLabel;
    for (const r of rows) {
      r.input.readOnly = saving || !!request || !r.editable;
      r.input.classList.toggle('modified', r.expected !== r.value);
    }
  }
  function inputFor(r) {
    const input = el('input');
    input.value = r.value;
    input.autocomplete = 'off';
    input.setAttribute('aria-label', r.field);
    input.maxLength = state.user.roles ? 500 : 150;
    if (r.field === mobile) {
      input.type = 'tel';
      input.inputMode = 'numeric';
    }
    input.oninvalid = () => {
      if (!input.getClientRects().length) table.reveal(r.id, 'value');
      status(input.validationMessage);
    };
    input.oninput = () => {
      r.value = r.field === mobile ? input.value.replace(/\s/g, '') : input.value.trim();
      const invalid = r.field === mobile && r.value && !mobilePattern.test(r.value);
      input.setCustomValidity(invalid ? mobileHelp : '');
      input.setAttribute('aria-invalid', String(!!invalid));
      sync();
      status(save.disabled ? 'Up to date' : 'Unsaved changes');
    };
    r.input = input;
    return input;
  }

  function checkWorkbook(matrix) {
    if (!active() || saving || request || reload.disabled)
      throw Error('Reload your details before importing.');
    const imported = new Map(matrix);
    if (imported.size !== matrix.length) throw Error('Use one row per field.');
    for (const [field, value] of matrix) {
      const row = rows.find((r) => r.field === field);
      if (!row?.editable) throw Error('Use '+name+' and Mobile No only.');
      if (value.length > row.input.maxLength) throw Error('Shorten ' + field + '.');
      const digits = value.replace(/\s/g, '');
      if (field === mobile && digits && !mobilePattern.test(digits))
        throw Error(mobileHelp);
    }
    return rows.map((r) => [r.field, imported.get(r.field) ?? r.value]);
  }

  async function load() {
    if (saving || reload.disabled) return;
    if (
      changes().length &&
      !confirm(
        request
          ? 'The last save is unconfirmed. Reload the saved values and discard the local draft?'
          : 'Discard changes and reload?',
      )
    )
      return;
    reload.disabled = true;
    save.disabled = true;
    for (const r of rows) r.input.readOnly = true;
    status('Loading your details…');
    try {
      const data = await api('diy');
      if (!active()) return;
      const record = data.rows?.[0];
      if (!record?.id || data.rows.length !== 1 || ![name, mobile].every((f) => data.fields.includes(f)))
        throw Error('Your account needs one linked contact record. Ask an administrator to check it.');
      const pending = data.viewState?.pending ?? state.viewState?.pending;
      rows = [name, mobile].map((field) => {
        const index = data.fields.indexOf(field);
        const expected = String(record.values[index] ?? '');
        return {
          id: field,
          recordId: record.id,
          field,
          expected,
          value: expected,
          editable: data.editable && !pending && !record.computed?.[index],
        };
      });
      table?.destroy();

      const columns = [
        { key: 'field', label: 'Field', value: (r) => r.field },
        { key: 'value', label: 'Your details', value: (r) => r.value, render: inputFor },
      ];
      table = sheet(grid, {
        key: 'contacts.diy',
        sessionView: { hidden: [], filters: {}, sort: null },
        rows,
        columns,
      });
      save.hidden = !rows.some((r) => r.editable);
      const excel = excelButtons({
        name: 'My details',
        rows,
        columns,
        sheet: table,
        maxRows: 2,
        hint: 'Use '+name+' and Mobile No in the Field column.',
        validate: checkWorkbook,
        onImport: save.hidden
          ? undefined
          : (matrix) => {
              checkWorkbook(matrix).forEach(([, value], i) => {
                rows[i].input.value = value;
                rows[i].input.oninput();
              });
              table.refresh();
            },
      });
      const workbook = el('span', null, 'diy-workbook');
      workbook.append(excel);
      tools.replaceChildren(reload, chooser, workbook, save);
      request = null;
      status(
        pending ? 'Editing is paused while Contacts updates.' : save.hidden ? 'View only' : 'Up to date',
      );
    } catch (e) {
      if (active()) status(e.message);
    } finally {
      if (active()) sync();
    }
  }

  form.onsubmit = async (event) => {
    event.preventDefault();
    if (save.disabled || saving || !active()) return;
    saving = true;
    request ??= { requestId: crypto.randomUUID(), changes: changes() };
    sync();
    status('Saving your details…');
    let confirmed = false;
    try {
      const result = await api('save-diy', request);
      if (!result?.saved) throw Error('Save unconfirmed.');
      confirmed = true;
    } catch (e) {
      if (!active()) return;
      if ([400, 403, 409, 422].includes(e.status) && e.code !== 'CONTACTS_RECOVERY_REQUIRED') {
        request = null;
        status(e.message);
      } else {
        try {
          confirmed = (await api('save-receipt', { requestId: request.requestId }))?.saved === true;
        } catch {
          // An uncertain save must keep its original request ID and payload for retry.
        }
        if (active() && !confirmed) status('Save unconfirmed. Retry save or reload to check.');
      }
    }
    if (!active()) return;
    if (!confirmed) {
      saving = false;
      return sync();
    }
    for (const r of rows) {
      r.expected = r.input.value = r.value;
    }
    request = null;
    status('Changes saved.');
    try {
      await refresh();
    } catch {
      if (active()) status('Changes saved. Refresh to update the directory.');
    } finally {
      saving = false;
      if (active()) sync();
    }
  };
  load();
  return {
    dirty: () => !!changes().length,
    saving: () => saving,
    destroy() {
      disposed = true;
      table?.destroy();
    },
  };
}

export function renderSignature(root, state, { status, api, temp }) {
  const owner = state.user.email;
  let disposed = false;
  const active = () => !disposed && state.user.email === owner;
  const page = el('section', null, 'contacts-signature');
  const preview = el('div', null, 'signature-preview');
  const tools = el('div', null, 'personal-actions');
  const retry = button('Retry preview', () => {
    preview.replaceChildren(canvas, identity);
    build();
  });
  const download = button('Download PNG', downloadSignature, 'primary');
  const canvas = el('canvas');
  canvas.setAttribute('role', 'img');
  const identity = el('p', null, 'signature-identity');
  identity.setAttribute('aria-hidden', 'true');
  preview.append(canvas, identity);
  tools.append(download, retry);
  page.append(preview, tools, el('h2', 'Set up your email signature'), ...guides());
  root.replaceChildren(page);

  async function build() {
    retry.hidden = preview.hidden = true;
    download.disabled = true;
    status('Preparing signature…');
    try {
      let fullName, title;
      if (temp) {
        const person=ownContact(state);
        fullName=String(person.statutoryName || '').trim();
        title=designation(person,state);
      } else {
        const current=await api('signature');
        if (!active()) return;
        if (current.email!==owner) throw Error('Account changed. Refresh Contacts.');
        fullName=current.name;
        title=current.title;
      }
      if (!fullName) throw Error('Add your '+(temp ? 'statutory' : 'preferred')+' name under DIY edit to create your signature.');
      await drawSignature(canvas, fullName, title);
      if (!active()) return;
      identity.replaceChildren(el('strong', fullName), el('span', title));
      canvas.setAttribute('aria-label', fullName + ' · ' + title);
      preview.hidden = download.disabled = false;
      status(state.deploymentPending ? 'Teaching subjects are loading.' : 'Signature ready');
      return true;
    } catch (e) {
      if (!active()) return;
      retry.hidden = false;
      preview.hidden = false;
      preview.replaceChildren(el('p', e.message));
      status('Signature unavailable');
    }
  }
  async function downloadSignature() {
    if (download.disabled || !active()) return;
    // A second tab can save a new name or change the account link
    // while this preview is open. Never export stale pixels.
    if (!temp && !await build()) return;
    download.disabled = true;
    canvas.toBlob((blob) => {
      if (!active()) return;
      download.disabled = false;
      if (!blob) return status('Could not save the PNG. Please retry.');
      const link = el('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'GSiS-signature.png';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    }, 'image/png');
  }
  build();
  return {
    dirty: () => false,
    saving: () => false,
    destroy() {
      disposed = true;
      canvas.width = 0;
    },
  };
}
