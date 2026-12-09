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
    if (!window.jspdf?.jsPDF) throw new Error('The PDF library did not load. Reload WSC and try again.');
    const doc = new window.jspdf.jsPDF({unit:'pt', format:'a4', compress:true});
    const width = doc.internal.pageSize.getWidth();
    const height = doc.internal.pageSize.getHeight();
    const left = 28, right = width - left;
    const x = [33, 225, 264, 315, 383];
    const headings = Array.from(el('Table').querySelectorAll('th'), th => th.textContent);
    const title = el('Heading').textContent;
    const ink = '#193444', teal = '#105F64', muted = '#536A76';
    let y, stripe;

    function text(value, xPos, yPos, size, colour = ink, style = 'normal') {
      doc.setFont('helvetica', style).setFontSize(size).setTextColor(colour);
      doc.text(value, xPos, yPos);
    }

    function header() {
      text('ITS EUROPE / WAREHOUSE STOCK CONTROL', left, 34, 9, teal, 'bold');
      text(title, left, 69, 26, ink, 'bold');
      text(el('Summary').textContent, left, 92, 12, ink, 'bold');
      text(el('Stamp').textContent, left, 111, 10, muted);
      doc.setFillColor(teal).rect(left, 127, right - left, 20, 'F');
      headings.forEach((label, i) => text(label, x[i], 141, 9, '#FFFFFF', 'bold'));
      y = 147;
      stripe = 0;
    }

    doc.setProperties({title, author:'ITS Europe'});
    header();
    for (const group of sortedGroups) {
      for (const [index, invoice] of group.entries()) {
        doc.setFont('helvetica', 'normal').setFontSize(9.5);
        const values = rowValues(invoice, invoice.customer, String(group.length));
        const cells = values.map((value, col) =>
          doc.splitTextToSize(String(value), (x[col + 1] || right) - x[col] - 6));
        const rowHeight = columns => 8 + 11.5 * Math.max(...columns.map(lines => lines.length));
        let visible = index === 0 ? cells : [[], [], ...cells.slice(2)];
        if (y + rowHeight(visible) > height - 51) {
          doc.addPage();
          header();
          visible = cells;
        }
        const h = rowHeight(visible);
        if (stripe++ % 2) doc.setFillColor('#F1F6F6').rect(left, y, right - left, h, 'F');
        visible.forEach((lines, col) => {
          lines.forEach((line, i) => text(line, x[col], y + 13 + i * 11.5, 9.5));
        });
        y += h;
        doc.setDrawColor('#D5E0E2').setLineWidth(0.32).line(left, y, right, y);
      }
    }
    if (!matching.length) text(records.length ? 'No invoices match these filters.' : 'No invoices require review.', x[0], y + 19, 9.5);
    const pages = doc.getNumberOfPages();
    for (let page = 1; page <= pages; page++) {
      doc.setPage(page);
      text(el('Footer').textContent, left, height - 26, 8, muted);
      doc.text(page + ' of ' + pages, right, height - 26, {align:'right'});
    }
    const day = new Intl.DateTimeFormat('en-GB', {
      timeZone:'Europe/London', year:'numeric', month:'2-digit', day:'2-digit'
    }).format(new Date(asOf)).split('/').reverse().join('-');
    doc.save('WSC_Missing_Shipping_Details_' + day + '.pdf');
  }

  function render() {
    el('Dates').hidden = mode.value !== 'date';
    el('Methods').hidden = mode.value !== 'ship';
    matching = records.filter(matches);
    const groups = new Map();
    for (const item of matching) {
      if (!groups.has(item.customerId)) groups.set(item.customerId, []);
      groups.get(item.customerId).push(item);
    }
    sortedGroups = Array.from(groups.values()).sort((a, b) =>
      b.length - a.length || compare(a[0].customer, b[0].customer) || compare(a[0].customerId, b[0].customerId));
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
      ' across ' + groups.size + (groups.size === 1 ? ' customer' : ' customers') : '';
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
