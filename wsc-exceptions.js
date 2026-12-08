(() => {
  const screen = document.getElementById('wscExceptionsScreen');
  const status = document.getElementById('wscExceptionsStatus');
  const table = document.getElementById('wscExceptionsTable');
  const rows = document.getElementById('wscExceptionsRows');
  const refresh = document.getElementById('wscExceptionsRefresh');
  const pending = new Set();
  let generation = 0;
  let owner = '';

  function currentStaff() {
    return String(window.getCurrentStaffEmail?.() || '').trim().toLowerCase();
  }

  function allowed(email) {
    return email && email === currentStaff() && email === wscPermissionEmail &&
      window.wscHasUnlockedSession?.() && wscFunctionAllowed(wscPermissions?.functions, 'OFFICE_MANAGER');
  }

  function active(run) {
    return run === generation && !screen.hidden && allowed(owner);
  }

  async function request(operation, id) {
    const data = await wscAdminRequest('getWSCPermissions', {
      shippingExceptionsRequest: id === undefined ? {operation} : {operation, id}
    }, 30000);
    if (!data.shippingExceptions) throw new Error('Shipping exceptions are unavailable. Please refresh and try again.');
    return data.shippingExceptions;
  }

  function showCount() {
    const count = rows.rows.length;
    table.hidden = count === 0;
    status.textContent = count === 0 ? 'No exceptions to verify.' :
      count + (count === 1 ? ' exception to verify.' : ' exceptions to verify.');
  }

  async function verify(row, checkbox, item) {
    const run = generation;
    if (!active(run) || !checkbox.checked) return;
    checkbox.disabled = true;
    refresh.disabled = true;
    status.textContent = 'Verifying invoice ' + item.invoiceNumber + '…';
    const save = request('verify', item.id);
    pending.add(save);
    try {
      const result = await save;
      if (!active(run)) return;
      if (result.verified !== true || result.id !== item.id) throw new Error('Verification was not confirmed.');
      const next = row.nextElementSibling || row.previousElementSibling;
      row.remove();
      showCount();
      if (document.activeElement === document.body) (next?.querySelector('input') || refresh).focus();
    } catch (error) {
      if (!active(run)) return;
      checkbox.checked = false;
      checkbox.disabled = false;
      status.textContent = 'Could not confirm invoice ' + item.invoiceNumber + '. ' + error.message;
    } finally {
      pending.delete(save);
      if (active(run)) refresh.disabled = pending.size > 0;
    }
  }

  function createRow(item) {
    const row = document.createElement('tr');
    const date = item.date.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3/$2/$1');
    for (const value of [item.invoiceNumber, date, item.missing]) row.insertCell().textContent = value;
    const label = document.createElement('label');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.setAttribute('aria-label', 'Verify invoice ' + item.invoiceNumber + ', ' + date);
    checkbox.addEventListener('change', () => { void verify(row, checkbox, item); });
    label.append(checkbox);
    row.insertCell().append(label);
    return row;
  }

  async function load() {
    if (screen.hidden || !allowed(owner)) return;
    const run = ++generation;
    rows.replaceChildren();
    table.hidden = true;
    refresh.disabled = true;
    status.textContent = 'Loading exceptions…';
    try {
      // A staff member can leave and reopen the list while a verification is saving.
      await Promise.allSettled([...pending]);
      if (!active(run)) return;
      const result = await request('list');
      if (!active(run)) return;
      if (!Array.isArray(result.rows)) throw new Error('The shipping exception list could not be read.');
      const fragment = document.createDocumentFragment();
      for (const item of result.rows) {
        if (!item.id || !item.invoiceNumber || !item.date || !item.missing) throw new Error('A shipping exception is incomplete.');
        fragment.append(createRow(item));
      }
      rows.replaceChildren(fragment);
      showCount();
    } catch (error) {
      if (active(run)) status.textContent = error.message;
    } finally {
      if (active(run)) refresh.disabled = false;
    }
  }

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
    rows.replaceChildren();
    table.hidden = true;
    status.textContent = '';
  };
})();
