(() => {
  const el = suffix => document.getElementById('wscDueDate' + suffix);
  const screen = el('Screen');
  const filters = el('Filters');
  const status = el('Status');
  const table = el('Table');
  const rows = el('Rows');
  const refresh = el('Refresh');
  const invoice = el('Invoice');
  const field = el('Field');
  const from = el('From');
  const to = el('To');
  const ukDay = new Intl.DateTimeFormat('en-GB', {
    timeZone:'Europe/London', year:'numeric', month:'2-digit', day:'2-digit'
  });
  const ukStamp = new Intl.DateTimeFormat('en-GB', {
    timeZone:'Europe/London', day:'numeric', month:'short', year:'numeric',
    hour:'2-digit', minute:'2-digit', timeZoneName:'short'
  });
  const invoiceOrder = new Intl.Collator('en-GB', {numeric:true});
  let generation = 0;
  let owner = '';
  let records = [];
  let asOf = '';
  let displayedDay = '';
  let dayTimer;

  function staffEmail() {
    return String(window.getCurrentStaffEmail?.() || '').trim().toLowerCase();
  }

  function allowed(email) {
    return email && email === staffEmail() && email === wscPermissionEmail &&
      window.wscHasUnlockedSession?.() && wscFunctionAllowed(wscPermissions?.functions, 'OFFICE_MANAGER');
  }

  function active(run = generation) {
    return run === generation && !screen.hidden && allowed(owner);
  }

  function londonDay(now) {
    const [day, month, year] = ukDay.format(now).split('/');
    return year + '-' + month + '-' + day;
  }

  function validDay(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }

  function formatDay(value) {
    return value ? value.split('-').reverse().join('/') : 'Not recorded';
  }

  function render() {
    if (!active() || !asOf) return;
    displayedDay = londonDay(Date.now());
    const term = invoice.value.trim().toLocaleLowerCase('en-GB');
    const start = from.value;
    const end = to.value;
    const invalidRange = start && end && start > end;
    const filtered = invalidRange ? [] : records.filter(item => {
      if (!item.invoiceNumber.toLocaleLowerCase('en-GB').includes(term)) return false;
      const date = item[field.value];
      return (!start && !end) || (date && (!start || date >= start) && (!end || date <= end));
    });
    const fragment = document.createDocumentFragment();
    for (const item of filtered) {
      const row = document.createElement('tr');
      row.insertCell().textContent = item.invoiceNumber;
      row.insertCell().textContent = formatDay(item.date);
      const due = row.insertCell();
      due.textContent = formatDay(item.dueDate);
      if (item.dueDate && item.dueDate < displayedDay) {
        row.className = 'wsc-overdue';
        due.setAttribute('aria-label', due.textContent + ', overdue');
      }
      fragment.append(row);
    }
    rows.replaceChildren(fragment);
    table.hidden = filtered.length === 0;
    status.textContent = invalidRange ? 'Choose an end date on or after the start date.' :
      filtered.length + ' of ' + records.length + ' outstanding invoices shown. Updated ' + ukStamp.format(new Date(asOf)) + '.';
  }

  // Re-evaluate on the minute boundary and on return from a suspended tab.
  function checkDay() {
    clearTimeout(dayTimer);
    if (!active() || !asOf || document.hidden) return;
    if (displayedDay !== londonDay(Date.now())) render();
    dayTimer = setTimeout(checkDay, 60000 - Date.now() % 60000);
  }

  async function load() {
    if (!active()) return;
    const run = ++generation;
    clearTimeout(dayTimer);
    asOf = '';
    records = [];
    rows.replaceChildren();
    table.hidden = true;
    refresh.disabled = filters.disabled = true;
    status.textContent = 'Loading outstanding invoices…';
    try {
      const result = await wscAdminRequest('getWSCPermissions', {dueDateRequest:{operation:'list'}}, 45000);
      if (!active(run)) return;
      const report = result.dueDates;
      if (!report || !Array.isArray(report.rows) || !Number.isFinite(Date.parse(report.asOf))) {
        throw new Error('The outstanding invoice report is unavailable. Please refresh and try again.');
      }
      const ids = new Set();
      for (const item of report.rows) {
        if (!item?.id || ids.has(item.id) || typeof item.invoiceNumber !== 'string' || !item.invoiceNumber ||
            !validDay(item.date) || !(item.dueDate === '' || validDay(item.dueDate))) {
          throw new Error('The outstanding invoice report contains an incomplete or duplicate record.');
        }
        ids.add(item.id);
      }
      records = report.rows.slice().sort((a, b) => (a.dueDate || '9999-12-31').localeCompare(b.dueDate || '9999-12-31') ||
        a.date.localeCompare(b.date) || invoiceOrder.compare(a.invoiceNumber, b.invoiceNumber));
      asOf = report.asOf;
      filters.disabled = false;
      render();
      checkDay();
    } catch (error) {
      if (active(run)) status.textContent = error.message;
    } finally {
      if (active(run)) refresh.disabled = false;
    }
  }

  invoice.addEventListener('input', render);
  filters.addEventListener('change', render);
  refresh.addEventListener('click', load);
  document.addEventListener('visibilitychange', checkDay);
  window.wscOpenDueDate = () => {
    const email = staffEmail();
    if (!allowed(email)) return;
    owner = email;
    wscShowHomeView('due-date', 'wscDueDateHeading');
    void load();
  };
  window.wscClearDueDate = () => {
    ++generation;
    owner = '';
    asOf = '';
    records = [];
    clearTimeout(dayTimer);
    rows.replaceChildren();
    table.hidden = true;
    invoice.value = from.value = to.value = '';
    field.value = 'date';
    status.textContent = '';
  };
})();
