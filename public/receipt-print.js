(() => {
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const money = value => `TZS ${Number(value || 0).toLocaleString('sw-TZ')}`;
  const date = value => value ? new Date(value).toLocaleDateString('sw-TZ', { day: '2-digit', month: 'long', year: 'numeric' }) : 'Haijawekwa';

  function receipt(entry) {
    const { record, payment } = entry;
    return `<article class="receipt"><header><div class="mark">MW</div><div><h1>Mickey Water</h1><p>Risiti ya malipo</p></div></header><div class="receipt-number"><span>Namba ya risiti</span><strong>${escapeHtml(payment.receiptNumber || record.invoiceNumber || 'Risiti')}</strong></div><div class="details"><div><span>Mteja</span><strong>${escapeHtml(record.customerName)}</strong></div><div><span>Simu</span><strong>${escapeHtml(record.phone || '—')}</strong></div><div><span>Invoice</span><strong>${escapeHtml(record.invoiceNumber || '—')}</strong></div><div><span>Tarehe ya malipo</span><strong>${date(payment.approvedAt || payment.submittedAt)}</strong></div><div><span>Rejea</span><strong>${escapeHtml(payment.reference || 'Haijawekwa')}</strong></div><div><span>Njia</span><strong>${escapeHtml(payment.method || 'Manual')}</strong></div></div><div class="amount"><span>Kiasi kilichopokelewa</span><strong>${money(payment.amount)}</strong></div><div class="balance"><span>Salio la bili baada ya malipo</span><strong>${money(entry.balanceAfter ?? Math.max(0, Number(record.total || 0) - Number(payment.amount || 0)))}</strong></div><footer>Asante kwa kutumia huduma za Mickey Water.</footer></article>`;
  }

  function printEntries(entries) {
    if (!entries.length) return false;
    const popup = window.open('', '_blank');
    if (!popup) return false;
    popup.opener = null;
    popup.document.open();
    popup.document.write(`<!doctype html><html lang="sw"><head><meta charset="utf-8"><title>Risiti za Mickey Water</title><style>@page{size:A4;margin:14mm}*{box-sizing:border-box}body{margin:0;color:#17313a;font:14px "Trebuchet MS",Verdana,sans-serif}.receipt{max-width:680px;margin:0 auto 22px;padding:24px;border:1px solid #d5e0e0;page-break-after:always}.receipt:last-child{page-break-after:auto}header{display:flex;align-items:center;gap:12px;padding-bottom:18px;border-bottom:2px solid #176878}.mark{display:grid;width:46px;height:46px;place-items:center;border-radius:6px;background:#12343d;color:#fff;font-weight:800}h1{margin:0;font-size:21px}header p{margin:4px 0 0;color:#63787c}.receipt-number{display:flex;justify-content:space-between;gap:16px;margin:20px 0;padding:13px;background:#edf4f3}.details{display:grid;grid-template-columns:1fr 1fr;gap:16px}.details div,.amount,.balance{display:flex;flex-direction:column;gap:5px}.details span,.amount span,.balance span{color:#63787c;font-size:12px}.details strong{overflow-wrap:anywhere}.amount{margin-top:22px;padding-top:16px;border-top:1px solid #d5e0e0}.amount strong{font-size:24px;color:#176878}.balance{margin-top:14px}footer{margin-top:24px;padding-top:12px;border-top:1px solid #d5e0e0;color:#63787c;font-size:12px}@media print{.receipt{border:0;margin:0 auto;padding:0;min-height:245mm}}</style></head><body>${entries.map(receipt).join('')}</body></html>`);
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