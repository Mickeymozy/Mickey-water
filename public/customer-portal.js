(() => {
  const path = location.pathname.toLowerCase();
  if (!path.endsWith('/dashboard.html') && !path.endsWith('/customer-dashboard.html') && path !== '/dashboard' && path !== '/customer-dashboard') return;

  const user = JSON.parse(localStorage.getItem('mickey_user') || '{}');
  if (!user.role || user.role === 'admin') return;

  const token = localStorage.getItem('mickey_token');
  if (!token) { location.href = 'index.html'; return; }

  document.documentElement.dataset.customerApp = 'true';

  const app = document.createElement('div');
  app.className = 'customer-portal-app';
  app.innerHTML = `
    <aside class="portal-sidebar" id="portalSidebar">
      <div class="portal-brand"><span class="portal-brand-mark">MW</span><div><strong>Mickey Water</strong><small>Customer Portal</small></div></div>
      <nav class="portal-nav" aria-label="Customer navigation">
        <button type="button" class="active" data-page="overview"><span class="portal-nav-icon">⌂</span><span>Overview</span></button>
        <button type="button" data-page="bills"><span class="portal-nav-icon">▤</span><span>Bili zote</span></button>
        <button type="button" data-page="payments"><span class="portal-nav-icon">✓</span><span>Malipo</span></button>
        <button type="button" data-page="profile"><span class="portal-nav-icon">◉</span><span>Profile yangu</span></button>
      </nav>
      <div class="portal-user"><div class="portal-user-row"><span class="portal-avatar" id="portalAvatar">M</span><div><strong id="portalName">Mtumiaji</strong><small>Customer account</small></div></div><button type="button" class="portal-logout" id="portalLogout">Toka</button></div>
    </aside>
    <div class="portal-sidebar-backdrop" id="portalBackdrop"></div>
    <main class="portal-main">
      <div class="portal-mobile-head"><button type="button" class="portal-mobile-menu" id="portalMobileMenu" aria-label="Open navigation">☰</button><span class="portal-mobile-brand">Mickey Water</span><span></span></div>
      <header class="portal-page-head"><div><p class="portal-kicker">Customer dashboard</p><h1 id="portalPageTitle">Overview</h1><p id="portalPageDescription">Muhtasari wa bili, matumizi na malipo ya wateja wote.</p></div></header>
      <section id="portalContent"></section>
    </main>
    <div class="portal-modal" id="portalModal" role="dialog" aria-modal="true"><section class="portal-modal-card"><button type="button" class="portal-modal-close" id="portalModalClose" aria-label="Funga">&times;</button><div id="portalModalContent"></div></section></div>`;
  document.body.append(app);

  document.getElementById('portalName').textContent = user.name || 'Mtumiaji';
  document.getElementById('portalAvatar').textContent = (user.name || 'M').charAt(0).toUpperCase();

  const money = value => `TZS ${Number(value || 0).toLocaleString('sw-TZ')}`;
  const escapeHtml = value => String(value || '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const dateLabel = value => new Date(value).toLocaleDateString('sw-TZ', { day: '2-digit', month: 'short', year: 'numeric' });
  let records = [];
  let refreshPromise = null;

  async function refreshAccessToken() {
    if (!refreshPromise) {
      refreshPromise = (async () => {
        const refreshToken = localStorage.getItem('mickey_refresh_token');
        if (!refreshToken) return null;
        const response = await fetch('/api/auth/refresh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken })
        });
        if (response.status === 401 || response.status === 403) return null;
        if (!response.ok) throw new Error('Imeshindikana kuhuisha session kwa sasa');
        const data = await response.json().catch(() => ({}));
        if (!data.token || !data.refreshToken) return null;
        localStorage.setItem('mickey_token', data.token);
        localStorage.setItem('mickey_refresh_token', data.refreshToken);
        return data.token;
      })().finally(() => { refreshPromise = null; });
    }
    return refreshPromise;
  }

  async function api(pathname) {
    const request = accessToken => fetch(pathname, { headers: { Authorization: `Bearer ${accessToken}` } });
    const sentToken = localStorage.getItem('mickey_token') || '';
    let response = await request(sentToken);
    if (response.status === 401) {
      const currentToken = localStorage.getItem('mickey_token') || '';
      const accessToken = currentToken && currentToken !== sentToken ? currentToken : await refreshAccessToken();
      if (accessToken) response = await request(accessToken);
    }
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) {
      ['mickey_token', 'mickey_refresh_token', 'mickey_user'].forEach(key => localStorage.removeItem(key));
      location.href = '/login';
      throw new Error('Session imeisha');
    }
    if (!response.ok) throw new Error(data.message || 'Imeshindikana');
    return data;
  }

  function approved(record) {
    return (record.payments || []).filter(payment => payment.status === 'approved').reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
  }

  function status(record) {
    const paid = approved(record);
    if (paid >= Number(record.total || 0)) return { label: 'Imelipwa', className: 'paid' };
    if (paid > 0) return { label: 'Imelipwa sehemu', className: 'partial' };
    return { label: 'Haijalipwa', className: 'unpaid' };
  }

  function receiptEntries(record) {
    let paid = 0;
    return (record.payments || []).filter(payment => payment.status === 'approved')
      .sort((a, b) => new Date(a.approvedAt || a.submittedAt) - new Date(b.approvedAt || b.submittedAt))
      .map(payment => {
        paid += Number(payment.amount || 0);
        return { record, payment, balanceAfter: Math.max(0, Number(record.total || 0) - paid) };
      });
  }

  function table(recordsToShow) {
    if (!recordsToShow.length) return '<div class="portal-empty">Hakuna bili za kuonyesha.</div>';
    return `<div class="portal-table-wrap"><table class="portal-table"><thead><tr><th>Mteja / Invoice</th><th>Tarehe</th><th>Units</th><th>Jumla</th><th>Imelipwa</th><th>Salio</th><th>Hali</th><th></th></tr></thead><tbody>${recordsToShow.map(record => {
      const paid = approved(record); const remaining = Math.max(0, Number(record.total || 0) - paid); const billStatus = status(record);
      return `<tr><td><strong>${escapeHtml(record.customerName || 'Mteja')}</strong><br><small>${escapeHtml(record.phone || '—')} · ${escapeHtml(record.invoiceNumber || 'MW-' + String(record._id).slice(-8).toUpperCase())}</small></td><td>${dateLabel(record.date)}</td><td>${Number(record.units || 0).toLocaleString('sw-TZ')} m³</td><td>${money(record.total)}</td><td>${money(paid)}</td><td>${money(remaining)}</td><td><span class="portal-status ${billStatus.className}">${billStatus.label}</span></td><td><button type="button" class="portal-action" data-bill-detail="${record._id}">Details</button></td></tr>`;
    }).join('')}</tbody></table></div>`;
  }

  function setPage(page) {
    document.querySelectorAll('.portal-nav button').forEach(button => button.classList.toggle('active', button.dataset.page === page));
    document.getElementById('portalSidebar').classList.remove('open');
    document.getElementById('portalBackdrop').classList.remove('show');

    const content = document.getElementById('portalContent');
    const title = document.getElementById('portalPageTitle');
    const description = document.getElementById('portalPageDescription');

    if (page === 'overview') {
      title.textContent = 'Overview'; description.textContent = 'Muhtasari wa bili, matumizi na malipo ya wateja wote.';
      const total = records.reduce((sum, record) => sum + Number(record.total || 0), 0);
      const paid = records.reduce((sum, record) => sum + approved(record), 0);
      const balance = Math.max(0, total - paid);
      const unpaid = records.filter(record => status(record).className !== 'paid').length;
      const months = [...new Set(records.map(record => String(record.date).slice(0, 7)))].sort().slice(-6);
      const usage = months.map(month => ({ month, units: records.filter(record => String(record.date).slice(0, 7) === month).reduce((sum, record) => sum + Number(record.units || 0), 0) }));
      const max = Math.max(...usage.map(item => item.units), 1);
      content.innerHTML = `<section class="portal-stats"><article class="portal-stat"><small>Bili zote</small><strong>${records.length}</strong></article><article class="portal-stat danger"><small>Deni lililobaki</small><strong>${money(balance)}</strong></article><article class="portal-stat"><small>Bili halijalipwa</small><strong>${unpaid}</strong></article><article class="portal-stat"><small>Imelipwa</small><strong>${money(paid)}</strong></article></section><div class="portal-grid"><section class="portal-panel"><div class="portal-panel-head"><div><h2>Bili za hivi karibuni</h2><p>Rekodi za wateja wote</p></div></div>${table([...records].sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 6))}</section><section class="portal-panel"><div class="portal-panel-head"><div><h2>Matumizi ya mita</h2><p>Miezi ya karibuni</p></div></div><div class="portal-usage">${usage.length ? usage.map(item => `<div class="portal-usage-bar" title="${item.units} m³"><i style="height:${Math.max(8, item.units / max * 100)}%"></i><small>${new Date(item.month + '-01T12:00:00').toLocaleDateString('sw-TZ', { month: 'short' })}</small></div>`).join('') : '<span class="portal-empty">Hakuna data</span>'}</div></section></div>`;
    }

    if (page === 'bills') {
      title.textContent = 'Bili zote'; description.textContent = 'Tafuta bili za wateja wote kwa jina, simu, invoice au mwezi.';
      content.innerHTML = `<section class="portal-panel"><div class="portal-panel-head"><div><h2>Historia ya bili za wateja wote</h2><p id="portalBillsCount">0 bili</p></div></div><div class="portal-filters"><input class="portal-search" id="portalBillSearch" type="search" placeholder="Tafuta mteja, simu, invoice au hali"><input class="portal-month" id="portalBillMonth" type="month"></div><div id="portalBillsTable">${table(records)}</div></section>`;
      const renderBills = () => {
        const search = document.getElementById('portalBillSearch')?.value.trim().toLowerCase() || '';
        const month = document.getElementById('portalBillMonth')?.value || '';
        const filtered = [...records].filter(record => (!month || String(record.date).slice(0, 7) === month) && (`${record.customerName || ''} ${record.phone || ''} ${record.invoiceNumber || ''} ${dateLabel(record.date)} ${status(record).label}`.toLowerCase().includes(search))).sort((a, b) => new Date(b.date) - new Date(a.date));
        document.getElementById('portalBillsCount').textContent = `${filtered.length} bili`;
        document.getElementById('portalBillsTable').innerHTML = table(filtered);
      };
      document.getElementById('portalBillSearch')?.addEventListener('input', renderBills);
      document.getElementById('portalBillMonth')?.addEventListener('change', renderBills);
    }

    if (page === 'payments') {
      title.textContent = 'Malipo'; description.textContent = 'Angalia malipo yaliyothibitishwa na hali ya kila risiti.';
      const paidEntries = records.flatMap(receiptEntries).sort((a, b) => new Date(b.payment.approvedAt || b.payment.submittedAt) - new Date(a.payment.approvedAt || a.payment.submittedAt));
      content.innerHTML = `<section class="portal-panel"><div class="portal-panel-head"><div><h2>Historia ya malipo ya wateja wote</h2><p>${paidEntries.length} malipo yaliyothibitishwa</p></div></div>${paidEntries.length ? `<div class="portal-table-wrap"><table class="portal-table"><thead><tr><th>Mteja / Risiti</th><th>Tarehe</th><th>Kiasi kilicholipwa</th><th>Rejea</th><th>Hali</th><th></th></tr></thead><tbody>${paidEntries.map(({ record, payment }) => `<tr><td><strong>${escapeHtml(record.customerName)}</strong><br><small>${escapeHtml(record.phone || '—')} · ${escapeHtml(payment.receiptNumber || record.invoiceNumber || 'Risiti')}</small></td><td>${dateLabel(payment.approvedAt || payment.submittedAt)}</td><td>${money(payment.amount)}</td><td>${escapeHtml(payment.reference || 'Haijawekwa')}</td><td><span class="portal-status paid">Imethibitishwa</span></td><td><button type="button" class="portal-action" data-print-record="${record._id}" data-payment-id="${payment._id}">Chapisha risiti</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="portal-empty">Bado hakuna malipo yaliyothibitishwa.</div>'}</section>`;
    }

    if (page === 'profile') {
      title.textContent = 'Profile yangu'; description.textContent = 'Taarifa zako na muhtasari wa akaunti.';
      const paid = records.reduce((sum, record) => sum + approved(record), 0);
      const total = records.reduce((sum, record) => sum + Number(record.total || 0), 0);
      content.innerHTML = `<div class="portal-grid"><section class="portal-panel portal-profile"><div class="portal-profile-row"><span class="portal-profile-avatar">${escapeHtml((user.name || 'M').charAt(0).toUpperCase())}</span><div><strong>${escapeHtml(user.name || 'Mtumiaji')}</strong><small>${escapeHtml(user.email || '')}</small></div></div><div class="portal-profile-data"><div><span>Akaunti</span><strong>Customer</strong></div><div><span>Bili zote</span><strong>${records.length}</strong></div><div><span>Jumla ya bili</span><strong>${money(total)}</strong></div><div><span>Malipo yaliyothibitishwa</span><strong>${money(paid)}</strong></div><div><span>Deni lililobaki</span><strong>${money(Math.max(0, total - paid))}</strong></div></div></section><section class="portal-panel"><div class="portal-panel-head"><div><h2>Matumizi ya mwisho</h2><p>Units za mita zenye historia</p></div></div>${table([...records].sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 8))}</section></div>`;
    }
  }

  function openDetails(recordId) {
    const record = records.find(item => item._id === recordId);
    if (!record) return;
    const paid = approved(record); const remaining = Math.max(0, Number(record.total || 0) - paid); const billStatus = status(record);
    document.getElementById('portalModalContent').innerHTML = `<p class="portal-kicker">BILL DETAILS</p><h2>${escapeHtml(record.invoiceNumber || 'MW-' + String(record._id).slice(-8).toUpperCase())}</h2><div class="portal-detail-grid"><div><small>Tarehe</small><strong>${dateLabel(record.date)}</strong></div><div><small>Usomaji wa nyuma</small><strong>${Number(record.prevReading || 0).toLocaleString('sw-TZ')} m³</strong></div><div><small>Usomaji wa sasa</small><strong>${Number(record.currReading || 0).toLocaleString('sw-TZ')} m³</strong></div><div><small>Matumizi</small><strong>${Number(record.units || 0).toLocaleString('sw-TZ')} m³</strong></div><div><small>Jumla ya bili</small><strong>${money(record.total)}</strong></div><div><small>Imelipwa</small><strong>${money(paid)}</strong></div><div><small>Salio</small><strong>${money(remaining)}</strong></div><div><small>Hali</small><strong>${billStatus.label}</strong></div></div><div class="portal-modal-actions"><button type="button" class="portal-action primary" id="printPortalBill">Chapisha / PDF</button></div>`;
    document.getElementById('portalModal').classList.add('show');
    document.getElementById('printPortalBill').onclick = () => {
      const win = window.open('', '_blank', 'noopener');
      if (!win) return;
      win.document.write(`<html><head><title>${escapeHtml(record.invoiceNumber || 'Bill')}</title><style>body{font:14px Arial;padding:30px}h1{font-size:20px}.line{display:flex;justify-content:space-between;border-bottom:1px solid #ddd;padding:9px 0}</style></head><body><h1>Mickey Water - Bili</h1><p>${escapeHtml(record.invoiceNumber || '')}</p><div class="line"><span>Tarehe</span><strong>${dateLabel(record.date)}</strong></div><div class="line"><span>Usomaji wa nyuma</span><strong>${record.prevReading} m³</strong></div><div class="line"><span>Usomaji wa sasa</span><strong>${record.currReading} m³</strong></div><div class="line"><span>Matumizi</span><strong>${record.units} m³</strong></div><div class="line"><span>Jumla</span><strong>${money(record.total)}</strong></div><div class="line"><span>Imelipwa</span><strong>${money(paid)}</strong></div><div class="line"><span>Salio</span><strong>${money(remaining)}</strong></div></body></html>`);
      win.document.close(); win.focus(); win.print();
    };
  }

  app.addEventListener('click', event => {
    const navButton = event.target.closest('[data-page]');
    if (navButton) setPage(navButton.dataset.page);
    const detailButton = event.target.closest('[data-bill-detail]');
    if (detailButton) openDetails(detailButton.dataset.billDetail);
    const printButton = event.target.closest('[data-print-record][data-payment-id]');
    if (printButton) {
      const record = records.find(item => item._id === printButton.dataset.printRecord);
      const entry = record && receiptEntries(record).find(item => String(item.payment._id) === printButton.dataset.paymentId);
      if (!entry || !window.MickeyReceiptPrinter.print(entry)) window.alert('Ruhusu dirisha la kuchapisha risiti.');
    }
  });

  document.getElementById('portalMobileMenu').onclick = () => {
    document.getElementById('portalSidebar').classList.toggle('open');
    document.getElementById('portalBackdrop').classList.toggle('show');
  };
  document.getElementById('portalBackdrop').onclick = () => {
    document.getElementById('portalSidebar').classList.remove('open');
    document.getElementById('portalBackdrop').classList.remove('show');
  };
  document.getElementById('portalModalClose').onclick = () => document.getElementById('portalModal').classList.remove('show');
  document.getElementById('portalModal').onclick = event => { if (event.target.id === 'portalModal') document.getElementById('portalModal').classList.remove('show'); };
  document.getElementById('portalLogout').onclick = () => { localStorage.clear(); location.href = 'index.html'; };

  const portalContent = document.getElementById('portalContent');
  portalContent.setAttribute('aria-busy', 'true');
  portalContent.innerHTML = '<div class="portal-loading" role="status"><span class="portal-loading-spinner" aria-hidden="true"></span><span>Inapakia taarifa kutoka kwenye database...</span></div>';
  api('/api/records').then(data => { records = Array.isArray(data) ? data : data.records || []; setPage('overview'); }).catch(error => {
    records = [];
    portalContent.innerHTML = `<div class="portal-empty">${escapeHtml(error.message)}</div>`;
  }).finally(() => {
    portalContent.setAttribute('aria-busy', 'false');
  });
})();
