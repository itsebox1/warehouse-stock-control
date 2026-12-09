(() => {
  const el = suffix => document.getElementById('wscExceptions' + suffix);
  const screen = el('Screen');
  const rows = el('Rows');
  const status = el('Status');
  const filters = el('Filters');
  const mode = el('Mode');
  const from = el('From');
  const to = el('To');
  const method = el('Method');
  const selectAll = el('SelectAll');
  const confirm = el('Confirm');
  const refresh = el('Refresh');
  const dialog = el('Dialog');
  const selected = new Set();
  let records = [];
  let matching = [];
  let asOf = '';
  let generation = 0;
  let owner = '';
  let busy = false;
  let pendingWrite;
  let proposal;

  function currentStaff() {
    return String(window.getCurrentStaffEmail?.() || '').trim().toLowerCase();
  }

  function allowed(email) {
    return email && email === currentStaff() && email === wscPermissionEmail &&
      window.wscHasUnlockedSession?.() && wscFunctionAllowed(wscPermissions?.functions, 'EXCEPTIONS');
  }

  function active(run = generation) {
    return run === generation && !screen.hidden && allowed(owner);
  }

  async function request(shippingExceptionsRequest) {
    const data = await wscAdminRequest('getWSCPermissions', {shippingExceptionsRequest}, 45000);
    if (!data.shippingExceptions) throw new Error('Shipping exceptions are unavailable. Please refresh and try again.');
    return data.shippingExceptions;
  }

  function shipName(value) {
    return value.trim().replace(/\s+/g, ' ');
  }

  function shipKey(value) {
    const name = shipName(value);
    return name ? 'via:' + name.toLocaleLowerCase('en-GB') : 'none';
  }

  function setMethods(options) {
    const previous = method.value;
    const names = new Map();
    for (const raw of [...options, ...records.map(item => item.shipVia)]) {
      const name = shipName(raw);
      if (name && !names.has(shipKey(name))) names.set(shipKey(name), name);
    }
    method.replaceChildren(new Option('All shipping methods', ''), new Option('No Ship Via recorded', 'none'));
    Array.from(names).sort((a, b) => a[1].localeCompare(b[1], 'en-GB', {numeric:true, sensitivity:'base'}))
      .forEach(([key, name]) => method.add(new Option(name, key)));
    if (previous === 'none' || names.has(previous)) method.value = previous;
  }

  function matches(item) {
    if (mode.value === 'ship') return !method.value || method.value === shipKey(item.shipVia);
    if (mode.value === 'date') return (!from.value || item.date >= from.value) && (!to.value || item.date <= to.value);
    return true;
  }

  function updateControls() {
    selectAll.checked = !!matching.length && selected.size === matching.length;
    selectAll.indeterminate = selected.size > 0 && selected.size < matching.length;
    selectAll.disabled = busy || !matching.length;
    filters.disabled = busy || !asOf;
    confirm.disabled = busy || !selected.size;
    refresh.disabled = busy;
  }

  function showCount() {
    if (mode.value === 'date' && from.value && to.value && from.value > to.value) {
      status.textContent = 'Choose an end date on or after the start date.';
    } else if (!records.length) {
      status.textContent = 'No exceptions to verify.';
    } else {
      status.textContent = (matching.length === records.length ? '' : matching.length + ' of ' + records.length + ' invoices shown. ') +
        (selected.size ? selected.size + ' selected.' : '');
    }
  }

  const missingLabels = new Map([
    ['Shipping date and tracking number', 'Ship date and tracking number'],
    ['Shipping date', 'Ship date only'],
    ['Tracking number', 'Tracking number only']
  ]);
  const compare = new Intl.Collator('en-GB', {numeric:true, sensitivity:'base'}).compare;
  const ukDate = new Intl.DateTimeFormat('en-GB', {timeZone:'Europe/London', day:'numeric', month:'long', year:'numeric'});
  const ukTime = new Intl.DateTimeFormat('en-GB', {timeZone:'Europe/London', hour:'2-digit', minute:'2-digit', hourCycle:'h23'});

  function createRow(item, name, count) {
    const row = document.createElement('tr');
    const date = item.date.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3/$2/$1');
    for (const value of [name, count, item.invoiceNumber, date, missingLabels.get(item.missing)]) row.insertCell().textContent = value;
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = item.id;
    box.checked = selected.has(item.id);
    box.disabled = busy;
    box.setAttribute('aria-label', 'Select invoice ' + item.invoiceNumber + ', ' + date + ' for verification');
    label.append(box);
    row.insertCell().append(label);
    return row;
  }

  function render() {
    el('Dates').hidden = mode.value !== 'date';
    el('Methods').hidden = mode.value !== 'ship';
    matching = records.filter(matches);
    const visible = new Set(matching.map(item => item.id));
    for (const id of selected) if (!visible.has(id)) selected.delete(id);
    const groups = new Map();
    for (const item of matching) {
      if (!groups.has(item.customerId)) groups.set(item.customerId, []);
      groups.get(item.customerId).push(item);
    }
    const sorted = Array.from(groups.values()).sort((a, b) =>
      b.length - a.length || compare(a[0].customer, b[0].customer) || compare(a[0].customerId, b[0].customerId));
    const fragment = document.createDocumentFragment();
    for (const group of sorted) {
      group.sort((a, b) => a.date.localeCompare(b.date) || compare(a.invoiceNumber, b.invoiceNumber) || compare(a.id, b.id));
      group.forEach((item, i) => fragment.append(createRow(item, i ? '' : item.customer, i ? '' : String(group.length))));
    }
    rows.replaceChildren(fragment);
    el('Summary').textContent = asOf ? matching.length + (matching.length === 1 ? ' invoice' : ' invoices') +
      ' across ' + groups.size + (groups.size === 1 ? ' customer' : ' customers') : '';
    el('Stamp').textContent = asOf ? 'WSC report refreshed ' + ukDate.format(new Date(asOf)) +
      ' at ' + ukTime.format(new Date(asOf)) + ' UK time' : '';
    el('Footer').hidden = !asOf;
    el('Table').hidden = matching.length === 0;
    updateControls();
    showCount();
  }

  rows.addEventListener('change', event => {
    if (busy || dialog.open || !active() || !event.target.matches('input[type=checkbox]')) return;
    const box = event.target;
    if (box.checked) selected.add(box.value);
    else selected.delete(box.value);
    updateControls();
    showCount();
  });

  selectAll.addEventListener('change', () => {
    if (busy || dialog.open || !active()) return;
    selected.clear();
    if (selectAll.checked) matching.forEach(item => selected.add(item.id));
    render();
  });

  filters.addEventListener('change', () => {
    if (!busy && !dialog.open && active()) render();
  });

  async function load() {
    if (!active() || busy) return;
    const run = ++generation;
    busy = true;
    asOf = '';
    records = [];
    selected.clear();
    render();
    status.textContent = 'Loading exceptions…';
    try {
      // Leaving and reopening the view must wait for an already submitted verification.
      if (pendingWrite) await pendingWrite.catch(() => {});
      if (!active(run)) return;
      const data = await request({operation:'list'});
      if (!active(run)) return;
      if (!Array.isArray(data.rows) || !Array.isArray(data.shipViaOptions) ||
          !data.shipViaOptions.every(name => typeof name === 'string') || !Number.isFinite(Date.parse(data.asOf))) {
        throw new Error('The shipping exception list could not be read.');
      }
      const ids = new Set();
      for (const item of data.rows) {
        if (!item?.id || ids.has(item.id) || !item.invoiceNumber || !missingLabels.has(item.missing) ||
            !item.customerId || typeof item.customer !== 'string' || !item.customer.trim() ||
            !/^\d{4}-\d{2}-\d{2}$/.test(item.date) || typeof item.shipVia !== 'string') {
          throw new Error('The shipping exception list contains an incomplete or duplicate record.');
        }
        ids.add(item.id);
      }
      records = data.rows;
      asOf = data.asOf;
      setMethods(data.shipViaOptions);
      busy = false;
      render();
    } catch (error) {
      if (active(run)) status.textContent = error.message;
    } finally {
      if (active(run)) { busy = false; updateControls(); }
    }
  }

  confirm.addEventListener('click', () => {
    if (busy || dialog.open || !active() || !selected.size) return;
    proposal = {run:generation, ids:[...selected], expectedAsOf:asOf};
    el('Prompt').textContent = selected.size === 1 ? 'Are you sure you want to verify this 1 exception?' :
      'Are you sure you want to verify these ' + selected.size + ' exceptions?';
    dialog.showModal();
  });
  el('Cancel').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { if (!dialog.open) proposal = null; });

  el('Verify').addEventListener('click', async () => {
    if (!proposal || !dialog.open || busy || !active(proposal.run)) return;
    const {run, ids, expectedAsOf} = proposal;
    proposal = null;
    busy = true;
    dialog.close();
    render();
    status.textContent = 'Saving verification…';
    const write = request({operation:'verifyMany', ids, expectedAsOf});
    pendingWrite = write;
    try {
      const result = await write;
      if (!active(run)) return;
      const acknowledged = new Set(Array.isArray(result.ids) ? result.ids : []);
      if (result.verified !== true || acknowledged.size !== ids.length || !ids.every(id => acknowledged.has(id))) {
        throw new Error('The server did not confirm every selected invoice.');
      }
      records = records.filter(item => !acknowledged.has(item.id));
      selected.clear();
      busy = false;
      render();
    } catch (error) {
      if (!active(run)) return;
      busy = false;
      render();
      status.textContent = /refresh/i.test(error.message) ? error.message : error.message + ' Refresh to check the current list.';
    } finally {
      if (pendingWrite === write) pendingWrite = null;
    }
  });

  refresh.addEventListener('click', load);
  window.wscOpenExceptions = () => {
    const email = currentStaff();
    if (!allowed(email)) return;
    owner = email;
    wscShowHomeView('exceptions', 'wscExceptionsHeading');
    void load();
  };
  window.wscClearExceptions = () => {
    ++generation;
    owner = '';
    proposal = null;
    if (dialog.open) dialog.close();
    busy = false;
    asOf = '';
    records = [];
    selected.clear();
    mode.value = from.value = to.value = '';
    method.replaceChildren();
    render();
    status.textContent = '';
  };
})();
