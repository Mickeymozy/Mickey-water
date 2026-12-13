(() => {
  const path = location.pathname.toLowerCase();
  if (!path.endsWith('/admin.html') && !path.endsWith('/admin-dashboard.html') && path !== '/admin' && path !== '/admin-dashboard') return;

  const user = JSON.parse(localStorage.getItem('mickey_user') || '{}');
  if (user.role !== 'admin') { location.href = 'index.html'; return; }
  const token = localStorage.getItem('mickey_token');
  if (!token) { location.href = 'index.html'; return; }

  document.documentElement.dataset.adminApp = 'true';
  const app = document.createElement('div');
  app.className = 'admin-app';
  app.innerHTML = `<aside class="admin-sidebar" id="adminSidebar"><div class="admin-brand"><span class="admin-brand-mark">MW</span><div><strong>Mickey Water</strong><small>Admin Workspace</small></div></div><nav class="admin-nav" aria-label="Admin navigation"><button type="button" class="active" data-admin-page="overview"><span class="admin-nav-icon">⌂</span><span>Overview</span></button><button type="button" data-admin-page="billing"><span class="admin-nav-icon">▤</span><span>Bili & mita</span></button><button type="button" data-admin-page="payments"><span class="admin-nav-icon">✓</span><span>Malipo</span></button><button type="button" data-admin-page="customers"><span class="admin-nav-icon">◎</span><span>Wateja & staff</span></button><button type="button" data-admin-page="records"><span class="admin-nav-icon">▦</span><span>Records</span></button><button type="button" data-admin-page="receipts"><span class="admin-nav-icon">▧</span><span>Risiti</span></button><button type="button" data-admin-page="system"><span class="admin-nav-icon">◉</span><span>Hali ya mfumo</span></button><button type="button" data-admin-page="audit"><span class="admin-nav-icon">◷</span><span>Audit trail</span></button></nav><div class="admin-sidebar-user"><strong>${escapeText(user.name || 'Admin')}</strong><small>${escapeText(user.email || 'Admin account')}</small><div class="admin-sidebar-actions"><button type="button" id="adminThemeButton">Dark</button><button type="button" id="adminLogout">Toka</button></div></div></aside><div class="admin-sidebar-backdrop" id="adminBackdrop"></div><main class="admin-main"><div class="admin-mobile-head"><button type="button" class="admin-mobile-menu" id="adminMobileMenu" aria-label="Open navigation">☰</button><span class="admin-mobile-brand">Mickey Water</span><span></span></div><header class="admin-page-head"><div><p class="admin-kicker">Administration</p><h1 id="adminPageTitle">Overview</h1><p id="adminPageDescription">Muhtasari wa wateja, matumizi, bili na malipo.</p></div><div class="admin-header-actions"><button type="button" class="admin-button" id="adminRefresh">Onyesha upya</button></div></header><section id="adminContent"></section></main><div class="admin-modal" id="adminModal" role="dialog" aria-modal="true"><section class="admin-modal-card"><button type="button" class="admin-modal-close" id="adminModalClose" aria-label="Funga">&times;</button><div id="adminModalContent"></div></section></div>`;
  document.body.append(app);

  const money = value => `TZS ${Number(value || 0).toLocaleString('sw-TZ')}`;
  const dateLabel = value => new Date(value).toLocaleDateString('sw-TZ', { day: '2-digit', month: 'short', year: 'numeric' });
  let summary = {}, records = [], customers = [], users = [], pending = [], auditLogs = [], health = null;
  let editingRecordId = null;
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

  async function api(pathname, options = {}) {
    const request = accessToken => fetch(pathname, { ...options, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}`, ...(options.headers || {}) } });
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

  function escapeText(value) { return String(value || '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char])); }
  function approved(record) { return (record.payments || []).filter(payment => payment.status === 'approved').reduce((sum, payment) => sum + Number(payment.amount || 0), 0); }
  function recordStatus(record) { const paid = approved(record); if (paid >= Number(record.total || 0)) return { label:'Imelipwa', className:'paid' }; if (paid > 0) return { label:'Imelipwa sehemu', className:'partial' }; return { label:'Haijalipwa', className:'unpaid' }; }

  function billSummaryEntry(record) {
    const approvedPayments = (record.payments || [])
      .filter(payment => payment.status === 'approved')
      .sort((a, b) => new Date(a.approvedAt || a.submittedAt) - new Date(b.approvedAt || b.submittedAt));
    const paidTotal = approvedPayments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
    const balanceAfter = Math.max(0, Number(record.total || 0) - paidTotal);
    return {
      record,
      payment: approvedPayments[approvedPayments.length - 1] || null,
      paidTotal,
      balanceAfter,
      status: balanceAfter === 0 ? 'Imelipwa' : paidTotal > 0 ? 'Imelipwa sehemu' : 'Haijalipwa'
    };
  }

  async function loadAll() {
    document.getElementById('adminRefresh').disabled = true;
    const content = document.getElementById('adminContent');
    content.setAttribute('aria-busy', 'true');
    content.innerHTML = '<div class="admin-loading" role="status"><span class="admin-loading-spinner" aria-hidden="true"></span><span>Inapakia taarifa kutoka kwenye database...</span></div>';
    try {
      const requests = await Promise.allSettled([
        api('/api/admin/summary'), api('/api/records'), api('/api/admin/customers'), api('/api/admin/users'), api('/api/admin/payments/pending'), api('/api/health'), api('/api/admin/audit-logs')
      ]);
      const value = (index, fallback) => requests[index]?.status === 'fulfilled' ? requests[index].value : fallback;
      summary = value(0, {}); records = Array.isArray(value(1, summary.records || [])) ? value(1, summary.records || []) : (summary.records || []); customers = Array.isArray(value(2, [])) ? value(2, []) : []; users = (Array.isArray(value(3, [])) ? value(3, []) : []).filter(item => item.email !== 'mickidadyhamza@gmail.com'); pending = Array.isArray(value(4, [])) ? value(4, []) : []; health = value(5, null); auditLogs = Array.isArray(value(6, [])) ? value(6, []) : [];
      const activePage = document.querySelector('.admin-nav button.active')?.dataset.adminPage || 'overview';
      setPage(activePage, false);
    } catch (error) {
      content.innerHTML = `<div class="admin-empty">${escapeText(error.message)}</div>`;
    } finally {
      content.setAttribute('aria-busy', 'false');
      document.getElementById('adminRefresh').disabled = false;
    }
  }

  function setPage(page, scroll = true) {
    document.querySelectorAll('.admin-nav button').forEach(button => button.classList.toggle('active', button.dataset.adminPage === page));
    document.getElementById('adminSidebar').classList.remove('open'); document.getElementById('adminBackdrop').classList.remove('show');
    const content = document.getElementById('adminContent');
    const titles = { overview:['Overview','Muhtasari wa wateja, matumizi, bili na malipo.'], billing:['Bili & mita','Rekodi mita, kokotoa usage na tengeneza bili.'], payments:['Malipo','Thibitisha au kata malipo yanayosubiri.'], customers:['Wateja & staff','Simamia akaunti za wateja na watumiaji.'], records:['Records','Angalia, tafuta, hariri na chunguza bili zote.'], receipts:['Risiti','Preview na uchapishe risiti za malipo.'], system:['Hali ya mfumo','API, database, SMS na huduma za mfumo.'], audit:['Audit trail','Historia ya mabadiliko na vitendo vya mfumo.'] };
    document.getElementById('adminPageTitle').textContent = titles[page][0]; document.getElementById('adminPageDescription').textContent = titles[page][1];

    if (page === 'overview') {
      renderOverview(content);
      renderRevenueOverview(content);
    }
    if (page === 'billing') renderBilling(content);
    if (page === 'payments') renderPayments(content);
    if (page === 'customers') renderCustomers(content);
    if (page === 'records') renderRecords(content);
    if (page === 'receipts') renderReceipts(content);
    if (page === 'system') renderSystem(content);
    if (page === 'audit') renderAudit(content);
    if (scroll) content.scrollIntoView({ behavior:'smooth', block:'start' });
  }

  function renderRevenueOverview(content) {
    const revenueByMonth = new Map();
    records.forEach(record => (record.payments || []).forEach(payment => {
      if (payment.status !== 'approved') return;
      const month = String(payment.approvedAt || payment.submittedAt || record.date || '').slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(month)) return;
      revenueByMonth.set(month, (revenueByMonth.get(month) || 0) + Number(payment.amount || 0));
    }));
    const currentMonth = new Date().toISOString().slice(0, 7);
    const totalRevenue = Number(summary.totalCollected ?? [...revenueByMonth.values()].reduce((sum, amount) => sum + amount, 0));

    content.querySelector('.admin-stats').insertAdjacentHTML('afterend', `<section class="admin-panel" style="margin-top:12px"><div class="admin-panel-head"><div><h2>Mapato ya mwezi na jumla</h2><p>Hesabu ya malipo yaliyoidhinishwa</p></div><label for="adminRevenueMonth">Mwezi <input class="admin-month" id="adminRevenueMonth" type="month" value="${currentMonth}"></label></div><div class="admin-stats"><article class="admin-stat"><small>Mapato ya mwezi</small><strong id="adminRevenueByMonth">${money(revenueByMonth.get(currentMonth) || 0)}</strong></article><article class="admin-stat"><small>Jumla ya mapato</small><strong id="adminRevenueTotal">${money(totalRevenue)}</strong></article></div></section>`);

    document.getElementById('adminRevenueMonth').addEventListener('change', event => {
      document.getElementById('adminRevenueByMonth').textContent = money(revenueByMonth.get(event.target.value) || 0);
    });
  }

  function renderOverview(content) {
    const units = records.reduce((sum, record) => sum + Number(record.units || 0), 0);
    const partial = records.filter(record => recordStatus(record).className === 'partial').length;
    const unpaid = records.filter(record => recordStatus(record).className === 'unpaid').length;
    const monthly = new Map(); records.forEach(record => { const month = String(record.date).slice(0,7); monthly.set(month, (monthly.get(month)||0)+Number(record.units||0)); });
    const months = [...monthly.entries()].sort((a,b)=>a[0].localeCompare(b[0])).slice(-6); const max = Math.max(...months.map(item=>item[1]),1);
    content.innerHTML = `<section class="admin-stats"><article class="admin-stat"><small>Watumiaji</small><strong>${summary.users||0}</strong></article><article class="admin-stat"><small>Bili zote</small><strong>${summary.bills||records.length}</strong></article><article class="admin-stat"><small>Units / m³</small><strong>${units.toLocaleString('sw-TZ')}</strong></article><article class="admin-stat"><small>Mapato</small><strong>${money(summary.totalCollected||0)}</strong></article><article class="admin-stat danger"><small>Deni</small><strong>${money(summary.totalBilled||0)}</strong></article></section><div class="admin-grid"><section class="admin-panel"><div class="admin-panel-head"><div><h2>Matumizi ya maji</h2><p>Miezi 6 ya mwisho</p></div></div><div class="admin-chart">${months.length ? months.map(([month,value])=>`<div class="admin-chart-bar" title="${value} m³"><i style="height:${Math.max(8,value/max*100)}%"></i><small>${new Date(month+'-01T12:00:00').toLocaleDateString('sw-TZ',{month:'short'})}</small></div>`).join('') : '<div class="admin-empty">Hakuna matumizi</div>'}</div></section><section class="admin-panel"><div class="admin-panel-head"><div><h2>Hali ya bili</h2><p>Distribution ya malipo</p></div></div><div class="admin-breakdown"><div class="admin-breakdown-row"><span>Imelipwa</span><div class="admin-breakdown-track"><i style="width:${records.length?((records.length-unpaid-partial)/records.length*100):0}%"></i></div><strong>${records.length-unpaid-partial}</strong></div><div class="admin-breakdown-row"><span>Sehemu</span><div class="admin-breakdown-track"><i style="width:${records.length?partial/records.length*100:0}%"></i></div><strong>${partial}</strong></div><div class="admin-breakdown-row"><span>Haijalipwa</span><div class="admin-breakdown-track"><i style="width:${records.length?unpaid/records.length*100:0}%"></i></div><strong>${unpaid}</strong></div></div></section></div><section class="admin-panel" style="margin-top:12px"><div class="admin-panel-head"><div><h2>Malipo ya hivi karibuni</h2><p>${pending.length} yanayosubiri uthibitisho</p></div><button type="button" class="admin-button" data-go-page="payments">Angalia zote</button></div><div class="admin-table-wrap">${pendingTable(pending)}</div></section>`;
  }

  function pendingTable(items) {
    if (!items.length) return '<div class="admin-empty">Hakuna malipo yanayosubiri.</div>';
    return `<table class="admin-table"><thead><tr><th>Mteja</th><th>Kiasi</th><th>Rejea</th><th>Tarehe</th><th>Vitendo</th></tr></thead><tbody>${items.map(item=>{ const record=item.record; const payment=item.payment; return `<tr><td>${escapeText(record.customerName)}<br><small>${escapeText(record.phone)}</small></td><td>${money(payment.amount)}</td><td>${escapeText(payment.reference||'—')}</td><td>${dateLabel(payment.submittedAt)}</td><td><button type="button" class="admin-button primary" data-approve-record="${record._id}" data-approve-payment="${payment._id}">Idhinisha</button> <button type="button" class="admin-button danger" data-reject-record="${record._id}" data-reject-payment="${payment._id}">Kataa</button></td></tr>`; }).join('')}</tbody></table>`;
  }

  function renderPayments(content) {
    content.innerHTML = `<section class="admin-panel"><div class="admin-panel-head"><div><h2>Malipo yanayosubiri</h2><p>Thibitisha tu baada ya rejea kuthibitishwa</p></div></div><div class="admin-table-wrap">${pendingTable(pending)}</div></section>`;
  }

  function renderBilling(content) {
    content.innerHTML = `<section class="admin-grid"><section class="admin-panel"><div class="admin-panel-head"><div><h2>Andika bili mpya</h2><p>Usomaji wa mita unakokotoa usage moja kwa moja</p></div></div><form class="admin-form-grid" id="adminBillingForm"><label>Mteja<select id="adminBillingCustomer" required><option value="">Chagua mteja</option>${customers.map(customer=>`<option value="${customer._id}" data-name="${escapeText(customer.name)}" data-phone="${escapeText(customer.phone)}" data-balance="${customer.openingBalance||0}">${escapeText(customer.name)} · ${escapeText(customer.phone)}</option>`).join('')}</select></label><label>Tarehe<input id="adminBillingDate" type="date" required></label><label>Usomaji wa nyuma<input id="adminPrevReading" type="number" min="0" step="0.1" value="0" required></label><label>Usomaji wa sasa<input id="adminCurrReading" type="number" min="0" step="0.1" value="0" required></label><label>Bei kwa m³ (TZS)<input id="adminPrice" type="number" min="0" step="1" value="2000" required></label><label>Deni la nyuma (TZS)<input id="adminArrears" type="number" min="0" value="0" readonly></label><div class="admin-total"><span>Jumla ya bili</span><strong id="adminBillingTotal">TZS 0</strong></div><div class="admin-form-actions"><button type="reset" class="admin-button">Futa</button><button type="submit" class="admin-button primary">Hifadhi bili</button></div></form></section><section class="admin-panel"><div class="admin-panel-head"><div><h2>Bili za karibuni</h2><p>Records 8 za mwisho</p></div></div>${recordTable(records.slice(0,8), true)}</section></section>`;
    document.getElementById('adminBillingDate').value = new Date().toISOString().slice(0,10);
    const calculate = () => { const usage=Math.max(0,Number(document.getElementById('adminCurrReading').value||0)-Number(document.getElementById('adminPrevReading').value||0)); document.getElementById('adminBillingTotal').textContent=money(usage*Number(document.getElementById('adminPrice').value||0)+Number(document.getElementById('adminArrears').value||0)); };
    ['adminPrevReading','adminCurrReading','adminPrice','adminArrears'].forEach(id=>document.getElementById(id).addEventListener('input',calculate));
    document.getElementById('adminBillingCustomer').addEventListener('change',event=>{ const option=event.target.selectedOptions[0]; if(!option?.value){document.getElementById('adminArrears').value='0';calculate();return;} const customerRecords=records.filter(record=>String(record.customerId||'')===option.value || String(record.phone||'').replace(/^0/,'255')===String(option.dataset.phone||'').replace(/^0/,'255')); const latest=[...customerRecords].sort((a,b)=>new Date(b.date)-new Date(a.date))[0]; document.getElementById('adminPrevReading').value=latest?.currReading||0; const opening=Number(option.dataset.balance||0); const current=customerRecords.reduce((sum,record)=>sum+Math.max(0,Number(record.total||0)-Number(record.previousDebt||0)),0); const paid=customerRecords.reduce((sum,record)=>sum+approved(record),0); document.getElementById('adminArrears').value=Math.max(0,opening+current-paid); calculate(); });
    document.getElementById('adminBillingForm').onsubmit = async event => { event.preventDefault(); const option=document.getElementById('adminBillingCustomer').selectedOptions[0]; if(!option?.value)return showAdminToast('Chagua mteja kwanza'); const prev=Number(document.getElementById('adminPrevReading').value); const curr=Number(document.getElementById('adminCurrReading').value); if(curr<prev)return showAdminToast('Usomaji wa sasa hauwezi kuwa chini ya wa nyuma'); const body={customerId:option.value,customerName:option.dataset.name,phone:option.dataset.phone,prevReading:prev,currReading:curr,pricePerUnit:Number(document.getElementById('adminPrice').value),previousDebt:Number(document.getElementById('adminArrears').value),date:document.getElementById('adminBillingDate').value}; try{await api(editingRecordId?`/api/records/${editingRecordId}`:'/api/records',{method:editingRecordId?'PUT':'POST',body:JSON.stringify(body)});showAdminToast(editingRecordId?'Bili imehaririwa':'Bili imehifadhiwa');editingRecordId=null;await loadAll();}catch(error){showAdminToast(error.message)} };
  }

  function recordTable(items, compact=false) {
    if (!items.length) return '<div class="admin-empty">Hakuna records.</div>';
    return `<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Mteja / Invoice</th><th>Tarehe</th><th>Units</th><th>Jumla</th><th>Salio</th><th>Hali</th><th>Vitendo</th></tr></thead><tbody>${items.map(record=>{ const paid=approved(record); const remaining=Math.max(0,Number(record.total||0)-paid); const status=recordStatus(record); const hasPending=(record.payments||[]).some(payment=>payment.status==='pending');const markPaid=remaining>0&&!hasPending?`<button type="button" class="admin-button primary" data-mark-paid="${record._id}">Malipo</button>`:remaining>0?'<button type="button" class="admin-button" disabled title="Malipo yanayosubiri idhini">Malipo</button>':''; return `<tr><td>${escapeText(record.customerName)}<br><small>${escapeText(record.invoiceNumber||'—')}</small></td><td>${dateLabel(record.date)}</td><td>${Number(record.units||0).toLocaleString('sw-TZ')} m³</td><td>${money(record.total)}</td><td>${money(remaining)}</td><td><span class="admin-status ${status.className}">${status.label}</span></td><td><button type="button" class="admin-button" data-record-detail="${record._id}">Details</button> ${markPaid}<button type="button" class="admin-button" data-edit-record="${record._id}">Hariri</button><button type="button" class="admin-button danger" data-delete-record="${record._id}">Futa</button><button type="button" class="admin-button" data-sms-record="${record._id}">SMS</button><button type="button" class="admin-button" data-whatsapp-record="${record._id}">WhatsApp</button></td></tr>`; }).join('')}</tbody></table></div>`;
  }

  function renderRecords(content) {
    content.innerHTML=`<section class="admin-panel"><div class="admin-panel-head"><div><h2>Records kwa mwezi</h2><p id="adminRecordCount">0 bili</p></div></div><div class="admin-filters"><input class="admin-search" id="adminRecordSearch" type="search" placeholder="Tafuta mteja, simu au invoice"><input class="admin-month" id="adminRecordMonth" type="month"><select class="admin-select" id="adminRecordStatus"><option value="all">Hali zote</option><option value="paid">Imelipwa</option><option value="partial">Imelipwa sehemu</option><option value="unpaid">Haijalipwa</option></select></div><div id="adminRecordTable">${recordTable(records)}</div></section>`;
    const filter=()=>{
      const search=document.getElementById('adminRecordSearch')?.value.trim().toLowerCase()||'';
      const month=document.getElementById('adminRecordMonth')?.value||'';
      const status=document.getElementById('adminRecordStatus')?.value||'all';
      const visible=records.filter(record=>(!month||String(record.date||'').slice(0,7)===month)&&(status==='all'||recordStatus(record).className===status)&&`${record.customerName||''} ${record.phone||''} ${record.invoiceNumber||''}`.toLowerCase().includes(search)).sort((a,b)=>new Date(b.date||0)-new Date(a.date||0));
      const groups=new Map(); visible.forEach(record=>{const key=String(record.date||'').slice(0,7)||'Haijulikani';if(!groups.has(key))groups.set(key,[]);groups.get(key).push(record)});
      const groupedHtml=[...groups.entries()].sort((a,b)=>b[0].localeCompare(a[0])).map(([key,items])=>{const label=key==='Haijulikani'?'Tarehe haijulikani':new Date(key+'-01T12:00:00').toLocaleDateString('sw-TZ',{month:'long',year:'numeric'});const units=items.reduce((sum,record)=>sum+Number(record.units||0),0);const billed=items.reduce((sum,record)=>sum+Number(record.total||0),0);const paid=items.reduce((sum,record)=>sum+approved(record),0);return `<section class="admin-panel" style="margin-bottom:10px"><div class="admin-panel-head"><div><h2>${escapeText(label)}</h2><p>${items.length} bili · ${units.toLocaleString('sw-TZ')} m³ · Bili ${money(billed)} · Imelipwa ${money(paid)} · Salio ${money(Math.max(0,billed-paid))}</p></div></div>${recordTable(items)}</section>`}).join('');
      document.getElementById('adminRecordCount').textContent=`${visible.length} bili`;
      document.getElementById('adminRecordTable').innerHTML=groupedHtml||'<div class="admin-empty">Hakuna records zilizolingana.</div>';
    }; ['adminRecordSearch','adminRecordMonth','adminRecordStatus'].forEach(id=>document.getElementById(id)?.addEventListener(id==='adminRecordSearch'?'input':'change',filter)); filter();
  }

  function renderCustomers(content) {
    content.innerHTML=`<section class="admin-grid"><section class="admin-panel"><div class="admin-panel-head"><div><h2>Wateja</h2><p>Ongeza au hariri wateja</p></div></div><form class="admin-form-grid" id="adminCustomerForm"><input type="hidden" id="adminCustomerId"><label>Jina<input id="adminCustomerName" required minlength="2"></label><label>Namba ya simu<input id="adminCustomerPhone" type="tel" placeholder="2557XX XXX XXX" required></label><label>Salio la mwanzo<input id="adminCustomerBalance" type="number" min="0" value="0" required></label><div class="admin-form-actions"><button type="reset" class="admin-button">Futa</button><button type="submit" class="admin-button primary">Hifadhi</button></div></form><div class="admin-list">${customers.map(customer=>`<article class="admin-list-row"><div><strong>${escapeText(customer.name)} ${customer.active===false?'(imezimwa)':''}</strong><small>${escapeText(customer.phone)} · ${money(customer.openingBalance)}</small></div><div class="admin-list-actions"><button type="button" class="admin-button" data-edit-customer="${customer._id}">Hariri</button><button type="button" class="admin-button danger" data-toggle-customer="${customer._id}">${customer.active===false?'Washa':'Zima'}</button></div></article>`).join('')||'<div class="admin-empty">Hakuna wateja</div>'}</div></section><section class="admin-panel"><div class="admin-panel-head"><div><h2>Staff / watumiaji</h2><p>Akaunti za staff</p></div></div><form class="admin-form-grid" id="adminUserForm"><input type="hidden" id="adminUserId"><label>Jina<input id="adminUserName" required minlength="2"></label><label>Email<input id="adminUserEmail" type="email" required></label><label>Nywila<input id="adminUserPassword" type="password" minlength="8" autocomplete="new-password"></label><div class="admin-form-actions"><button type="reset" class="admin-button">Futa</button><button type="submit" class="admin-button primary">Hifadhi</button></div></form><div class="admin-list">${users.map(userItem=>`<article class="admin-list-row"><div><strong>${escapeText(userItem.name)} ${userItem.active===false?'(imezimwa)':''}</strong><small>${escapeText(userItem.email)}</small></div><div class="admin-list-actions"><button type="button" class="admin-button" data-edit-user="${userItem._id}">Hariri</button><button type="button" class="admin-button danger" data-toggle-user="${userItem._id}">${userItem.active===false?'Washa':'Zima'}</button><button type="button" class="admin-button danger" data-delete-user="${userItem._id}">Futa</button></div></article>`).join('')||'<div class="admin-empty">Hakuna staff</div>'}</div></section></section>`;
    document.getElementById('adminCustomerForm').onsubmit=async event=>{event.preventDefault();const id=document.getElementById('adminCustomerId').value;const body={name:document.getElementById('adminCustomerName').value.trim(),phone:document.getElementById('adminCustomerPhone').value.trim(),openingBalance:Number(document.getElementById('adminCustomerBalance').value||0)};try{await api(id?'/api/admin/customers/'+id:'/api/admin/customers',{method:id?'PATCH':'POST',body:JSON.stringify(body)});showAdminToast('Mteja amehifadhiwa');await loadAll();}catch(error){showAdminToast(error.message)}};
    document.getElementById('adminUserForm').onsubmit=async event=>{event.preventDefault();const id=document.getElementById('adminUserId').value;const body={name:document.getElementById('adminUserName').value.trim(),email:document.getElementById('adminUserEmail').value.trim(),password:document.getElementById('adminUserPassword').value};try{await api(id?'/api/admin/users/'+id:'/api/admin/users',{method:id?'PATCH':'POST',body:JSON.stringify(body)});showAdminToast('Staff amehifadhiwa');await loadAll();}catch(error){showAdminToast(error.message)}};
  }

  function renderReceipts(content) {
    content.innerHTML = `<section class="admin-panel"><div class="admin-panel-head"><div><h2>Risiti na bili</h2><p>Bili zilizolipwa, zilizolipwa sehemu na zisizolipwa</p></div><button type="button" class="admin-button primary" id="printAllAdminReceipts">Chapisha zote za mwezi (A4)</button></div><div class="admin-filters"><input class="admin-search" id="adminReceiptSearch" type="search" placeholder="Tafuta mteja, simu au invoice"><input class="admin-month" id="adminReceiptMonth" type="month" aria-label="Chagua mwezi wa kuchapisha"></div><div id="adminReceiptTable"></div></section>`;
    const render = () => {
      const search = document.getElementById('adminReceiptSearch')?.value.trim().toLowerCase() || '';
      const month = document.getElementById('adminReceiptMonth')?.value || '';
      const visible = records.map(billSummaryEntry).filter(({ record, payment }) => (
        (!month || String(record.date || '').slice(0, 7) === month) &&
        `${record.customerName || ''} ${record.phone || ''} ${record.invoiceNumber || ''} ${payment?.receiptNumber || ''}`.toLowerCase().includes(search)
      )).sort((a, b) => new Date(b.record.date) - new Date(a.record.date));
      document.getElementById('adminReceiptTable').innerHTML = `<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Invoice / Risiti</th><th>Mteja</th><th>Tarehe</th><th>Jumla</th><th>Imelipwa</th><th>Salio</th><th>Hali</th><th></th></tr></thead><tbody>${visible.map(({ record, payment, paidTotal, balanceAfter, status }) => `<tr><td>${escapeText(payment?.receiptNumber || record.invoiceNumber || 'Bili')}</td><td>${escapeText(record.customerName)}<br><small>${escapeText(record.phone)}</small></td><td>${dateLabel(record.date)}</td><td>${money(record.total)}</td><td>${money(paidTotal)}</td><td>${money(balanceAfter)}</td><td><span class="admin-status ${status === 'Imelipwa' ? 'paid' : status === 'Imelipwa sehemu' ? 'partial' : 'unpaid'}">${status}</span></td><td><button type="button" class="admin-button" data-print-bill="${record._id}">Chapisha</button></td></tr>`).join('') || '<tr><td colspan="8"><div class="admin-empty">Hakuna bili za kuonyesha</div></td></tr>'}</tbody></table></div>`;
      document.getElementById('printAllAdminReceipts').onclick = async event => {
        const selectedMonth = document.getElementById('adminReceiptMonth').value;
        if (!selectedMonth) return showAdminToast('Chagua mwezi kwanza ili kuchapisha risiti zake zote');
        const button = event.currentTarget;
        const originalLabel = button.textContent;
        button.disabled = true;
        button.textContent = 'Inakusanya bili na risiti...';
        try {
          const receipts = await api(`/api/records/receipts?month=${encodeURIComponent(selectedMonth)}`);
          if (!receipts.length) return showAdminToast('Hakuna bili za mwezi uliochagua');
          if (!window.MickeyReceiptPrinter.printMany(receipts)) showAdminToast('Ruhusu dirisha la kuchapisha');
        } catch (error) {
          showAdminToast(error.message);
        } finally {
          button.disabled = false;
          button.textContent = originalLabel;
        }
      };
    };
    render();
    ['adminReceiptSearch', 'adminReceiptMonth'].forEach(id => document.getElementById(id).addEventListener(id === 'adminReceiptSearch' ? 'input' : 'change', render));
  }

  function renderSystem(content) {
    content.innerHTML=`<section class="admin-panel"><div class="admin-panel-head"><div><h2>Hali ya huduma</h2><p>Data ya live API, database na SMS</p></div><button type="button" class="admin-button" id="refreshHealth">Refresh</button></div><div class="admin-health-grid">${healthItem('API',health?.api)}${healthItem('Database',health?.database)}${healthItem('SMS',health?.sms)}</div></section>`;
    document.getElementById('refreshHealth').onclick=async()=>{try{health=await api('/api/health');renderSystem(content)}catch(error){showAdminToast(error.message)}};
  }
  function healthItem(name,status){return `<div class="admin-health-item"><small>${name}</small><strong><span class="admin-status ${status?.online?'online':'offline'}">${status?.online?'ONLINE':'OFFLINE'}</span>${status?.balance!=null?' · '+status.balance+' SMS':''}</strong></div>`}

  function renderAudit(content) {
    content.innerHTML=`<section class="admin-panel"><div class="admin-panel-head"><div><h2>Audit trail</h2><p>100 mabadiliko ya karibuni</p></div><button type="button" class="admin-button" id="refreshAudit">Refresh</button></div>${auditLogs.length?auditLogs.map(log=>`<article class="admin-audit-row"><div><strong>${escapeText(String(log.action||'').replaceAll('_',' '))}</strong></div><div>${escapeText(log.userId?.name||log.userId?.email||'—')}</div><div>${new Date(log.createdAt).toLocaleString('sw-TZ')}</div><details><summary>Maelezo</summary><pre>${escapeText(JSON.stringify(log.metadata||{},null,2))}</pre></details></article>`).join(''):'<div class="admin-empty">Hakuna audit logs</div>'}</section>`;
    document.getElementById('refreshAudit').onclick=async()=>{auditLogs=await api('/api/admin/audit-logs');renderAudit(content)};
  }

  function showAdminToast(message) { const toast=document.createElement('div'); toast.style.cssText='position:fixed;right:18px;bottom:18px;z-index:1200;max-width:min(360px,calc(100vw - 36px));padding:12px 14px;border-radius:7px;background:#17324a;color:#fff;font:700 .72rem Arial,sans-serif'; toast.textContent=message; document.body.append(toast); setTimeout(()=>toast.remove(),3000); }

  app.addEventListener('click',async event=>{
    const nav=event.target.closest('[data-admin-page]'); if(nav)setPage(nav.dataset.adminPage);
    const go=event.target.closest('[data-go-page]'); if(go)setPage(go.dataset.goPage);
    const detail=event.target.closest('[data-record-detail]'); if(detail){const record=records.find(item=>item._id===detail.dataset.recordDetail);if(record){const paid=approved(record);const remaining=Math.max(0,Number(record.total||0)-paid);document.getElementById('adminModalContent').innerHTML=`<p class="admin-kicker">Record details</p><h2>${escapeText(record.customerName)}</h2><div class="admin-form-grid"><div><small>Invoice</small><strong>${escapeText(record.invoiceNumber||'—')}</strong></div><div><small>Tarehe</small><strong>${dateLabel(record.date)}</strong></div><div><small>Usomaji wa nyuma</small><strong>${record.prevReading||0} m³</strong></div><div><small>Usomaji wa sasa</small><strong>${record.currReading||0} m³</strong></div><div><small>Units</small><strong>${record.units||0} m³</strong></div><div><small>Jumla</small><strong>${money(record.total)}</strong></div><div><small>Imelipwa</small><strong>${money(paid)}</strong></div><div><small>Salio</small><strong>${money(remaining)}</strong></div></div>`;document.getElementById('adminModal').classList.add('show')}}
    const approve=event.target.closest('[data-approve-record]'); if(approve){approve.disabled=true;try{await api(`/api/admin/payments/${approve.dataset.approveRecord}/${approve.dataset.approvePayment}/approve`,{method:'PATCH'});showAdminToast('Malipo yamethibitishwa');await loadAll()}catch(error){showAdminToast(error.message)}}
    const reject=event.target.closest('[data-reject-record]'); if(reject){const reason=prompt('Sababu ya kukataa:');if(reason){try{await api(`/api/admin/payments/${reject.dataset.rejectRecord}/${reject.dataset.rejectPayment}/reject`,{method:'PATCH',body:JSON.stringify({reason})});showAdminToast('Malipo yamekataliwa');await loadAll()}catch(error){showAdminToast(error.message)}}}
    const editCustomer=event.target.closest('[data-edit-customer]'); if(editCustomer){const item=customers.find(customer=>customer._id===editCustomer.dataset.editCustomer);if(item){document.getElementById('adminCustomerId').value=item._id;document.getElementById('adminCustomerName').value=item.name;document.getElementById('adminCustomerPhone').value=item.phone;document.getElementById('adminCustomerBalance').value=item.openingBalance||0}}
    const toggleCustomer=event.target.closest('[data-toggle-customer]'); if(toggleCustomer){const item=customers.find(customer=>customer._id===toggleCustomer.dataset.toggleCustomer);if(item){try{await api('/api/admin/customers/'+item._id,{method:item.active===false?'PATCH':'DELETE',body:item.active===false?JSON.stringify({active:true}):undefined});showAdminToast(item.active===false?'Mteja amewashwa':'Mteja amezimwa');await loadAll()}catch(error){showAdminToast(error.message)}}}
    const editUser=event.target.closest('[data-edit-user]'); if(editUser){const item=users.find(userItem=>userItem._id===editUser.dataset.editUser);if(item){document.getElementById('adminUserId').value=item._id;document.getElementById('adminUserName').value=item.name;document.getElementById('adminUserEmail').value=item.email;document.getElementById('adminUserPassword').value=''}}
    const toggleUser=event.target.closest('[data-toggle-user]'); if(toggleUser){const item=users.find(userItem=>userItem._id===toggleUser.dataset.toggleUser);if(item){try{await api('/api/admin/users/'+item._id,{method:'PATCH',body:JSON.stringify({active:item.active===false})});showAdminToast(item.active===false?'Staff amewashwa':'Staff amezimwa');await loadAll()}catch(error){showAdminToast(error.message)}}}
    const deleteUser=event.target.closest('[data-delete-user]'); if(deleteUser){const item=users.find(userItem=>userItem._id===deleteUser.dataset.deleteUser);if(item&&confirm(`Futa staff ${item.name}?`)){try{await api('/api/admin/users/'+item._id,{method:'DELETE'});showAdminToast('Staff amefutwa');await loadAll()}catch(error){showAdminToast(error.message)}}}
    const markPaid=event.target.closest('[data-mark-paid]'); if(markPaid){const record=records.find(item=>item._id===markPaid.dataset.markPaid);if(record){const paid=approved(record);const remaining=Math.max(0,Number(record.total||0)-paid);const amount=prompt(`Weka kiasi kilicholipwa (salio ${money(remaining)}):`,String(remaining));if(amount!==null){const value=Number(amount);if(!Number.isFinite(value)||value<=0||value>remaining)return showAdminToast(`Weka kiasi kati ya TZS 1 na ${money(remaining)}`);const reference=prompt('Rejea ya malipo (hiari):','')||'';try{await api(`/api/records/${record._id}/mark-paid`,{method:'POST',body:JSON.stringify({amount:value,reference,note:'Malipo yamethibitishwa na admin'})});showAdminToast('Malipo yamethibitishwa');await loadAll()}catch(error){showAdminToast(error.message)}}}}
    const editRecord=event.target.closest('[data-edit-record]'); if(editRecord){const record=records.find(item=>item._id===editRecord.dataset.editRecord);if(record){editingRecordId=record._id;setPage('billing');setTimeout(()=>{const option=[...document.querySelectorAll('#adminBillingCustomer option')].find(item=>String(item.value)===(String(record.customerId||'')));if(option)document.getElementById('adminBillingCustomer').value=option.value;document.getElementById('adminPrevReading').value=record.prevReading||0;document.getElementById('adminCurrReading').value=record.currReading||0;document.getElementById('adminPrice').value=record.pricePerUnit||0;document.getElementById('adminArrears').value=record.previousDebt||0;document.getElementById('adminBillingDate').value=String(record.date).slice(0,10);showAdminToast('Hariri fomu kisha bofya Hifadhi bili')},0)}}
    const deleteRecord=event.target.closest('[data-delete-record]'); if(deleteRecord){const record=records.find(item=>item._id===deleteRecord.dataset.deleteRecord);if(record&&confirm(`Futa bili ya ${record.customerName}?`)){try{await api(`/api/records/${record._id}`,{method:'DELETE'});showAdminToast('Bili imefutwa');await loadAll()}catch(error){showAdminToast(error.message)}}}
    const smsRecord=event.target.closest('[data-sms-record]'); if(smsRecord){const record=records.find(item=>item._id===smsRecord.dataset.smsRecord);if(record){try{await api(`/api/records/${record._id}/messages`,{method:'POST',body:JSON.stringify({messageType:'bill'})});showAdminToast('SMS ya bill imetumwa')}catch(error){showAdminToast(error.message)}}}
    const whatsappRecord=event.target.closest('[data-whatsapp-record]'); if(whatsappRecord){const record=records.find(item=>item._id===whatsappRecord.dataset.whatsappRecord);if(record){const digits=String(record.phone||'').replace(/\D/g,'');const phone=digits.startsWith('255')?digits:'255'+digits.replace(/^0/,'');const text=`WATER BILLING SYSTEM\nNdugu ${record.customerName.toUpperCase()},\nInvoice: ${record.invoiceNumber||''}\nJumla: ${money(record.total)}\nHali: ${record.status||recordStatus(record).label}\nMickey Water`;window.open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`,'_blank','noopener')}}
    const printBill=event.target.closest('[data-print-bill]'); if(printBill){const record=records.find(item=>item._id===printBill.dataset.printBill);if(!record||!window.MickeyReceiptPrinter.print(billSummaryEntry(record)))showAdminToast('Ruhusu dirisha la kuchapisha');}
  });

  document.getElementById('adminMobileMenu').onclick=()=>{document.getElementById('adminSidebar').classList.toggle('open');document.getElementById('adminBackdrop').classList.toggle('show')};
  document.getElementById('adminBackdrop').onclick=()=>{document.getElementById('adminSidebar').classList.remove('open');document.getElementById('adminBackdrop').classList.remove('show')};
  document.getElementById('adminModalClose').onclick=()=>document.getElementById('adminModal').classList.remove('show');
  document.getElementById('adminModal').onclick=event=>{if(event.target.id==='adminModal')document.getElementById('adminModal').classList.remove('show')};
  document.getElementById('adminRefresh').onclick=loadAll;
  document.getElementById('adminLogout').onclick=()=>{localStorage.clear();location.href='index.html'};
  document.getElementById('adminThemeButton').onclick=()=>{document.documentElement.dataset.theme=document.documentElement.dataset.theme==='dark'?'light':'dark';localStorage.setItem('mickey_theme',document.documentElement.dataset.theme);document.getElementById('adminThemeButton').textContent=document.documentElement.dataset.theme==='dark'?'Light':'Dark'};
  document.getElementById('adminThemeButton').textContent=document.documentElement.dataset.theme==='dark'?'Light':'Dark';
  loadAll();
})();
