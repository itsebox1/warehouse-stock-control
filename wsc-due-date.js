(() => {
  const el = suffix => document.getElementById('wscDueDate' + suffix);
  const screen = el('Screen');
  const filters = el('Filters');
  const status = el('Status');
  const table = el('Table');
  const rows = el('Rows');
  const refresh = el('Refresh');
  const pdf = el('Pdf');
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
  let groups = [];
  let summary = '';
  let exporting = false;

  function staffEmail() {
    return String(window.getCurrentStaffEmail?.() || '').trim().toLowerCase();
  }

  function allowed(email) {
    return email && email === staffEmail() && email === wscPermissionEmail &&
      window.wscHasUnlockedSession?.() && wscFunctionAllowed(wscPermissions?.functions, 'DUE_DATE');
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

  function isOverdue(item) {
    return Boolean(item.dueDate && item.dueDate < displayedDay);
  }

  function rowValues(item, customer, count) {
    return [customer, count, item.invoiceNumber, formatDay(item.date), formatDay(item.dueDate)];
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
    groups = window.wscInvoiceReports.groupCustomers(filtered);
    const fragment = document.createDocumentFragment();
    for (const group of groups) {
      group.forEach((item, index) => {
        const row = document.createElement('tr');
        const values = rowValues(item, index ? '' : item.customer, index ? '' : String(group.length));
        for (const value of values) row.insertCell().textContent = value;
        if (isOverdue(item)) {
          row.className = 'wsc-overdue';
          row.lastElementChild.setAttribute('aria-label', formatDay(item.dueDate) + ', overdue');
        }
        fragment.append(row);
      });
    }
    rows.replaceChildren(fragment);
    table.hidden = filtered.length === 0;
    pdf.disabled = exporting || Boolean(invalidRange);
    summary = filtered.length + (filtered.length === records.length ? '' : ' of ' + records.length) +
      ' outstanding invoice' + (records.length === 1 ? '' : 's') + ' across ' +
      groups.length + (groups.length === 1 ? ' customer' : ' customers');
    status.textContent = invalidRange ? 'Choose an end date on or after the start date.' :
      summary + '. Updated ' + ukStamp.format(new Date(asOf)) + '.';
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
    exporting = false;
    clearTimeout(dayTimer);
    asOf = '';
    records = [];
    rows.replaceChildren();
    table.hidden = true;
    refresh.disabled = filters.disabled = pdf.disabled = true;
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
            typeof item.customer !== 'string' || !item.customer.trim() || !item.customerId ||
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

  pdf.addEventListener('click', async () => {
    if (!active() || !asOf || pdf.disabled) return;
    const run = generation;
    exporting = true;
    pdf.disabled = true;
    try {
      if (!await window.wscPdfAllowed('WSC_DUE_DATE_EXPORT') || !active(run)) return;
      render();
      if (from.value && to.value && from.value > to.value) return;
      window.wscInvoiceReports.savePdf({
        title:'Outstanding invoice due dates', summary, stamp:'Updated ' + ukStamp.format(new Date(asOf)),
        headings:Array.from(table.querySelectorAll('th'), th => th.textContent),
        groups, rowValues, columns:[33, 240, 290, 385, 475], footer:'Overdue invoices are shown in red.',
        overdue:isOverdue, emptyMessage:records.length ? 'No invoices match these filters.' : 'No outstanding invoices.',
        filename:'WSC_Due_Date_' + londonDay(new Date(asOf)) + '.pdf'
      });
    } catch (error) {
      if (active(run)) status.textContent = 'Unable to create the PDF. ' + error.message;
    } finally {
      if (active(run)) {
        exporting = false;
        pdf.disabled = Boolean(from.value && to.value && from.value > to.value);
      }
    }
  });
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
    groups = [];
    summary = '';
    exporting = false;
    pdf.disabled = true;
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
