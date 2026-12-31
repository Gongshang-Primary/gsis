// Both offline tools use the same bundled parser as Roster. No workbook
// or directory reference survives an import. Never pick a clash automatically.
window.readStaplerAsc = async function readStaplerAsc(file) {
  if (!file || !file.size || file.size > 8000000) throw Error('Choose a Teachers Summary export up to 8 MB.');
  const converter = window.RosterConverter;
  const source = await converter.parseFile(await file.arrayBuffer());
  const choices = {};
  if (source.importClashes?.length) await new Promise((resolve, reject) => {
    const dialog = document.createElement('dialog');
    dialog.setAttribute('aria-label','Check aSc clashes');
    const title = document.createElement('h3');
    title.textContent = 'Choose one lesson per clash';
    const form = document.createElement('form');
    for (const clash of source.importClashes) {
      const label = document.createElement('label');
      label.style.display='block';
      label.textContent = [clash.teacher,clash.week,clash.day,'P'+clash.period].join(' · ');
      const select = document.createElement('select');
      select.required = true;
      select.add(new Option('Choose a lesson',''));
      clash.options.forEach((row,i)=>select.add(new Option(row.filter(Boolean).join(' · '),String(i))));
      select.onchange=()=>{ choices[clash.id] = select.value ? Number(select.value) : undefined; };
      label.append(' ',select);
      form.append(label);
    }
    const cancel=document.createElement('button'), accept=document.createElement('button');
    cancel.type='button';
    cancel.textContent='Cancel';
    cancel.onclick=()=>dialog.close();
    accept.textContent='Use choices';
    form.append(cancel,accept);
    form.onsubmit=event=>{ event.preventDefault(); dialog.close('ok'); };
    dialog.append(title,form);
    document.body.append(dialog);
    dialog.onclose=()=>{
      dialog.remove();
      if (dialog.returnValue==='ok') resolve();
      else reject(Error('Import cancelled.'));
    };
    dialog.showModal();
  });
  return window.GSISRoster.validate(converter.resolveClashes(source,choices));
};
