(() => {
  function parseCsv(text) {
    const rows = [];
    let row = [], field = '', quoted = false;
    text = text.replace(/^\uFEFF/, '');
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === '"') {
        if (quoted && text[i + 1] === '"') { field += '"'; i++; }
        else quoted = !quoted;
      } else if (!quoted && (c === ',' || c === '\r' || c === '\n')) {
        row.push(field.trim());
        field = '';
        if (c !== ',') {
          rows.push(row);
          row = [];
          if (c === '\r' && text[i + 1] === '\n') i++;
        }
      } else field += c;
    }
    if (quoted) throw Error('Incomplete CSV field.');
    if (field || row.length) rows.push([...row, field.trim()]);
    return rows;
  }

  window.wscReadOpenPoCsv = async file => {
    const rows = parseCsv(await file.text());
    const names = ['Product/Service','No.','Quantity','Received quantity','Backordered quantity'];
    const start = rows.findIndex(row => names.every(n => row.includes(n)));
    const title = rows.slice(0, start).flat();
    if (start < 0 || !['ITS Europe Ltd','Open Purchase Order Detail - Nic','All Dates'].every(x => title.includes(x))) {
      throw Error('Export the full ITS Europe Ltd Open Purchase Order Detail - Nic report for All Dates as CSV.');
    }
    const dateIndex = rows[start].indexOf('Transaction date');
    let groupDate = '';
    const fields = names.map(name => rows[start].indexOf(name));
    const lines = [];
    let total = false, sourceAsOf = '';
    for (const row of rows.slice(start + 1)) {
      const [sku, poNumber, ...values] = fields.map(i => row[i]);
      const rawDate = row[dateIndex] || '';
      const ukDate = rawDate.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s*\(\d+\))?$/);
      const date = ukDate ? [ukDate[3], ukDate[2].padStart(2,'0'), ukDate[1].padStart(2,'0')].join('-')
        : /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : '';
      if (!sku && !poNumber) {
        if (rawDate) groupDate = date;
        if (row[0] === 'TOTAL') total = true;
        if (total && /\d{4}.*\d:\d{2}/.test(row[0] || '')) sourceAsOf = row[0];
        continue;
      }
      if (total || !sku || !poNumber || values.some(v => !/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(v || ''))) throw Error('Invalid purchase order line in the CSV.');
      const [ordered, received, outstanding] = values.map(v => Number(v.replaceAll(',', '')));
      lines.push({transactionDate:date || (!rawDate ? groupDate : ''), sku, poNumber, ordered, received, outstanding});
    }
    if (!total) throw Error('The CSV is missing its report total.');
    return {success:true, lines, sourceAsOf};
  };
})();
