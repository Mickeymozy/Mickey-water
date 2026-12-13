(() => {
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const money = value => `TZS ${Number(value || 0).toLocaleString('sw-TZ')}`;
  const date = value => value ? new Date(value).toLocaleDateString('sw-TZ', { day: '2-digit', month: 'long', year: 'numeric' }) : 'Haijawekwa';

  function receipt(entry) {
    const { record, payment } = entry;
    const total = Number(record.total || 0);
    const paidTotal = Number(entry.paidTotal ?? (payment ? Math.max(0, total - Number(entry.balanceAfter ?? total - Number(payment.amount || 0))) : 0));
    const balanceAfter = Number(entry.balanceAfter ?? Math.max(0, total - paidTotal));
    const status = entry.status || (balanceAfter === 0 ? 'Imelipwa' : paidTotal > 0 ? 'Imelipwa sehemu' : 'Haijalipwa');
    const amountLabel = entry.paidTotal == null ? 'Kiasi kilichopokelewa' : 'Jumla iliyolipwa';
    const amountPaid = entry.paidTotal == null ? Number(payment?.amount || 0) : paidTotal;
    return `<article class="receipt"><header><div class="mark">MW</div><div><h1>Mickey Water</h1><p>Bili / risiti · ${escapeHtml(status)}</p></div></header><div class="receipt-number"><span>Namba ya risiti / invoice</span><strong>${escapeHtml(payment?.receiptNumber || record.invoiceNumber || 'Bili')}</strong></div><div class="details"><div><span>Mteja</span><strong>${escapeHtml(record.customerName)}</strong></div><div><span>Simu</span><strong>${escapeHtml(record.phone || '—')}</strong></div><div><span>Tarehe ya bili</span><strong>${date(record.date)}</strong></div><div><span>Tarehe ya malipo</span><strong>${date(payment?.approvedAt || payment?.submittedAt)}</strong></div><div><span>Rejea ya malipo</span><strong>${escapeHtml(payment?.reference || 'Haijawekwa')}</strong></div><div><span>Njia ya malipo</span><strong>${escapeHtml(payment?.method || '—')}</strong></div></div><div class="payment-instructions"><strong>Lipa bili kupitia HALOTEL</strong><span>Namba: 0615944741</span><span>Jina la malipo: MICKDAD HAMZA SALIM</span></div><div class="amount"><span>Jumla ya bili</span><strong>${money(total)}</strong></div><div class="paid"><span>${amountLabel}</span><strong>${money(amountPaid)}</strong></div><div class="balance"><span>Salio</span><strong>${money(balanceAfter)}</strong></div><footer>Hali: ${escapeHtml(status)} · Mickey Water</footer></article>`;
  }

  function printEntries(entries) {
    if (!entries.length) return false;
    const popup = window.open('', '_blank');
    if (!popup) return false;
    popup.opener = null;
    popup.document.open();
    const pages = [];
    for (let index = 0; index < entries.length; index += 4) {
      pages.push(`<section class="receipt-page">${entries.slice(index, index + 4).map(receipt).join('')}</section>`);
    }
    popup.document.write(`<!doctype html><html lang="sw"><head><meta charset="utf-8"><title>Risiti za Mickey Water</title><style>
      @page{size:A4 portrait;margin:8mm}
      *{box-sizing:border-box}
      html,body{width:100%;margin:0}
      body{color:#17313a;font:11px "Trebuchet MS",Verdana,sans-serif}
      .receipt-page{display:grid;width:194mm;height:281mm;margin:0 auto;grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:repeat(2,minmax(0,1fr));gap:5mm;break-after:page;page-break-after:always}
      .receipt-page:last-child{break-after:auto;page-break-after:auto}
      .receipt{min-width:0;height:138mm;overflow:hidden;padding:5mm;border:1px solid #d5e0e0;break-inside:avoid;page-break-inside:avoid}
      header{display:flex;align-items:center;gap:3mm;padding-bottom:3mm;border-bottom:1px solid #176878}
      .mark{display:grid;width:10mm;height:10mm;flex:none;place-items:center;border-radius:1mm;background:#12343d;color:#fff;font-weight:800}
      h1{margin:0;font-size:14px}
      header p{margin:1mm 0 0;color:#63787c}
      .receipt-number{display:flex;justify-content:space-between;gap:3mm;margin:4mm 0;padding:2.5mm;background:#edf4f3}
      .details{display:grid;grid-template-columns:1fr 1fr;gap:3mm}
      .details div,.amount,.paid,.balance{display:flex;min-width:0;flex-direction:column;gap:1mm}
      .details span,.amount span,.paid span,.balance span{color:#63787c;font-size:9px}
      .details strong,.receipt-number strong{overflow-wrap:anywhere;font-size:10px}
      .payment-instructions{display:grid;grid-template-columns:1fr 1fr;gap:1mm 3mm;margin-top:3mm;padding:2mm;background:#edf4f3;font-size:9px}
      .payment-instructions strong{grid-column:1/-1;color:#176878;font-size:10px}
      .amount{margin-top:4mm;padding-top:3mm;border-top:1px solid #d5e0e0}
      .amount strong{font-size:17px;color:#176878}
      .paid,.balance{margin-top:2mm}
      footer{margin-top:5mm;padding-top:2mm;border-top:1px solid #d5e0e0;color:#63787c;font-size:9px}
      @media print{.receipt-page{margin:0}.receipt{border-color:#d5e0e0}}
    </style></head><body>${pages.join('')}</body></html>`);
    popup.document.close();
    popup.focus();
    window.setTimeout(() => popup.print(), 200);
    return true;
  }

  window.MickeyReceiptPrinter = {
    print: entry => printEntries([entry]),
    printMany: printEntries
  };
})();