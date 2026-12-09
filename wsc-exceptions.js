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
  const pdf = el('Pdf');
  const refresh = el('Refresh');
  let sortedGroups = [];
  let records = [];
  let matching = [];
  let asOf = '';
  let generation = 0;
  let owner = '';
  let busy = false;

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

  async function request(operation) {
    const data = await wscAdminRequest('getWSCPermissions', {shippingExceptionsRequest:{operation}}, operation === 'refresh' ? 120000 : 45000);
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
    filters.disabled = busy || !asOf;
    pdf.disabled = busy || !asOf || invalidRange();
    refresh.disabled = busy;
  }

  function invalidRange() {
    return mode.value === 'date' && from.value && to.value && from.value > to.value;
  }

  function showCount() {
    if (invalidRange()) {
      status.textContent = 'Choose an end date on or after the start date.';
    } else if (asOf && !matching.length) {
      status.textContent = records.length ? 'No invoices match these filters.' : 'No invoices require review.';
    } else {
      status.textContent = matching.length === records.length ? '' : matching.length + ' of ' + records.length + ' invoices shown.';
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

  function rowValues(item, name, count) {
    const date = item.date.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3/$2/$1');
    return [name, count, item.invoiceNumber, date, missingLabels.get(item.missing)];
  }

  function downloadPdf() {
    const day = new Intl.DateTimeFormat('en-GB', {
      timeZone:'Europe/London', year:'numeric', month:'2-digit', day:'2-digit'
    }).format(new Date(asOf)).split('/').reverse().join('-');
    window.wscInvoiceReports.savePdf({
      title:el('Heading').textContent, summary:el('Summary').textContent, stamp:el('Stamp').textContent,
      headings:Array.from(el('Table').querySelectorAll('th'), th => th.textContent),
      groups:sortedGroups, rowValues, columns:[33, 225, 264, 315, 383], footer:el('Footer').textContent,
      emptyMessage:records.length ? 'No invoices match these filters.' : 'No invoices require review.',
      filename:'WSC_Missing_Shipping_Details_' + day + '.pdf'
    });
  }

  function render() {
    el('Dates').hidden = mode.value !== 'date';
    el('Methods').hidden = mode.value !== 'ship';
    matching = records.filter(matches);
    sortedGroups = window.wscInvoiceReports.groupCustomers(matching);
    const fragment = document.createDocumentFragment();
    for (const group of sortedGroups) {
      group.sort((a, b) => a.date.localeCompare(b.date) || compare(a.invoiceNumber, b.invoiceNumber) || compare(a.id, b.id));
      group.forEach((item, i) => {
        const row = document.createElement('tr');
        for (const value of rowValues(item, i ? '' : item.customer, i ? '' : String(group.length))) row.insertCell().textContent = value;
        fragment.append(row);
      });
    }
    rows.replaceChildren(fragment);
    el('Summary').textContent = asOf ? matching.length + (matching.length === 1 ? ' invoice' : ' invoices') +
      ' across ' + sortedGroups.length + (sortedGroups.length === 1 ? ' customer' : ' customers') : '';
    el('Stamp').textContent = asOf ? 'WSC report refreshed ' + ukDate.format(new Date(asOf)) +
      ' at ' + ukTime.format(new Date(asOf)) + ' UK time' : '';
    el('Footer').hidden = !asOf;
    el('Table').hidden = matching.length === 0;
    updateControls();
    showCount();
  }

  filters.addEventListener('change', () => {
    if (!busy && active()) render();
  });

  async function load(operation) {
    if (!active() || busy) return;
    const run = ++generation;
    busy = true;
    updateControls();
    status.textContent = operation === 'refresh' ? 'Refreshing from live QuickBooks…' : 'Loading exceptions…';
    try {
      const data = await request(operation);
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
      if (active(run)) status.textContent = (operation === 'refresh' ? 'QuickBooks refresh failed. ' : '') + error.message + (asOf ? ' Showing the last successful report.' : '');
    } finally {
      if (active(run)) { busy = false; updateControls(); }
    }
  }

  refresh.addEventListener('click', () => load('refresh'));
  pdf.addEventListener('click', async () => {
    if (!active() || busy || pdf.disabled) return;
    const run = generation;
    busy = true;
    updateControls();
    try {
      if (await window.wscPdfAllowed('WSC_EXCEPTIONS_EXPORT') && active(run)) downloadPdf();
    } catch (error) {
      if (active(run)) status.textContent = 'Unable to create the PDF. ' + error.message;
    } finally {
      if (active(run)) { busy = false; updateControls(); }
    }
  });
  window.wscOpenExceptions = () => {
    const email = currentStaff();
    if (!allowed(email)) return;
    owner = email;
    wscShowHomeView('exceptions', 'wscExceptionsHeading');
    void load('list');
  };
  window.wscClearExceptions = () => {
    ++generation;
    owner = '';
    busy = false;
    asOf = '';
    records = [];
    mode.value = from.value = to.value = '';
    method.replaceChildren();
    render();
    status.textContent = '';
  };
})();
