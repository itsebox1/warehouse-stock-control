(() => {
  const compare = new Intl.Collator('en-GB', {numeric:true, sensitivity:'base'}).compare;

  function groupCustomers(invoices) {
    const groups = new Map();
    for (const item of invoices) {
      if (!groups.has(item.customerId)) groups.set(item.customerId, []);
      groups.get(item.customerId).push(item);
    }
    return Array.from(groups.values()).sort((a, b) =>
      b.length - a.length || compare(a[0].customer, b[0].customer) || compare(a[0].customerId, b[0].customerId));
  }

  function savePdf({title, summary, stamp, headings, groups, rowValues, columns, footer, emptyMessage, filename, overdue}) {
    if (!window.jspdf?.jsPDF) throw new Error('The PDF library did not load. Reload WSC and try again.');
    const doc = new window.jspdf.jsPDF({unit:'pt', format:'a4', compress:true});
    const width = doc.internal.pageSize.getWidth();
    const height = doc.internal.pageSize.getHeight();
    const left = 28, right = width - left;
    const x = columns;
    const ink = '#193444', teal = '#105F64', muted = '#536A76';
    let y, stripe;

    function text(value, xPos, yPos, size, colour = ink, style = 'normal') {
      doc.setFont('helvetica', style).setFontSize(size).setTextColor(colour);
      doc.text(value, xPos, yPos);
    }

    function header() {
      text('ITS EUROPE / WAREHOUSE STOCK CONTROL', left, 34, 9, teal, 'bold');
      text(title, left, 69, 26, ink, 'bold');
      text(summary, left, 92, 12, ink, 'bold');
      text(stamp, left, 111, 10, muted);
      doc.setFillColor(teal).rect(left, 127, right - left, 20, 'F');
      headings.forEach((label, i) => text(label, x[i], 141, 9, '#FFFFFF', 'bold'));
      y = 147;
      stripe = 0;
    }

    doc.setProperties({title, author:'ITS Europe'});
    header();
    for (const group of groups) {
      for (const [index, invoice] of group.entries()) {
        const late = overdue && overdue(invoice);
        const style = late ? 'bold' : 'normal';
        doc.setFont('helvetica', style).setFontSize(9.5);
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
          lines.forEach((line, i) => text(line, x[col], y + 13 + i * 11.5, 9.5, late ? '#A01729' : ink, style));
        });
        y += h;
        doc.setDrawColor('#D5E0E2').setLineWidth(0.32).line(left, y, right, y);
      }
    }
    if (!groups.length) text(emptyMessage, x[0], y + 19, 9.5);
    const pages = doc.getNumberOfPages();
    for (let page = 1; page <= pages; page++) {
      doc.setPage(page);
      text(footer, left, height - 26, 8, muted);
      doc.text(page + ' of ' + pages, right, height - 26, {align:'right'});
    }
    doc.save(filename);
  }

  window.wscInvoiceReports = {groupCustomers, savePdf};
})();
