(() => {
  const path = location.pathname.toLowerCase();
  const user = JSON.parse(localStorage.getItem('mickey_user') || '{}');

  if (path.endsWith('/admin.html') || path === '/admin') return;

  if (path.endsWith('/admin.html') || path === '/admin') {
    document.body.classList.add('admin-dashboard-layout');

    const backdrop = document.createElement('div');
    backdrop.className = 'app-sidebar-backdrop';
    document.body.append(backdrop);

    const sidebar = document.createElement('aside');
    sidebar.className = 'app-sidebar';
    sidebar.innerHTML = `
      <div class="app-sidebar-brand"><span>MW</span><div>Mickey Water<small>Admin workspace</small></div></div>
      <nav class="app-sidebar-nav" aria-label="Admin navigation">
        <button type="button" class="active" data-section="overview"><i>⌂</i><span>Overview</span></button>
        <button type="button" data-section="billing"><i>▤</i><span>Bili na mita</span></button>
        <button type="button" data-section="payments"><i>✓</i><span>Malipo</span></button>
        <button type="button" data-section="management"><i>◎</i><span>Wateja / Staff</span></button>
        <button type="button" data-section="records"><i>▦</i><span>Records / history</span></button>
        <button type="button" data-section="receipts"><i>▧</i><span>Risiti</span></button>
        <button type="button" data-section="system"><i>◉</i><span>Hali ya mfumo</span></button>
        <button type="button" data-section="audit"><i>◷</i><span>Audit trail</span></button>
      </nav>
      <div class="app-sidebar-user"><strong id="appSidebarName">Admin</strong><small id="appSidebarEmail">Akaunti ya msimamizi</small><div class="app-sidebar-actions"><a href="dashboard.html">Dashboard</a><button type="button" id="appSidebarTheme">Dark</button><button type="button" id="appSidebarLogout">Toka</button></div></div>`;
    document.body.prepend(sidebar);

    const shell = document.querySelector('.shell');
    const top = document.querySelector('.top');
    if (top) {
      top.style.display = 'flex';
      top.innerHTML = '<div class="brand">Mickey Water / Admin</div><button type="button" class="button" id="adminMobileMenu">☰ Menu</button>';
    }

    document.getElementById('appSidebarName').textContent = user.name || 'Admin';
    document.getElementById('appSidebarEmail').textContent = user.email || 'Akaunti ya msimamizi';

    const sectionMap = {
      overview: () => shell?.querySelector('.stats'),
      billing: () => shell?.querySelector('.admin-billing-panel'),
      payments: () => [...shell?.querySelectorAll('.panel') || []].find(panel => panel.querySelector('#payments')),
      management: () => shell?.querySelector('.management-panel'),
      records: () => shell?.querySelector('.admin-existing-bills'),
      receipts: () => shell?.querySelector('.admin-receipts-panel'),
      system: () => shell?.querySelector('.health-panel'),
      audit: () => shell?.querySelector('.audit-panel')
    };

    function closeSidebar() {
      sidebar.classList.remove('open');
      backdrop.classList.remove('show');
    }

    sidebar.addEventListener('click', event => {
      const button = event.target.closest('[data-section]');
      if (!button) return;
      sidebar.querySelectorAll('[data-section]').forEach(item => item.classList.toggle('active', item === button));
      const target = sectionMap[button.dataset.section]?.();
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      closeSidebar();
    });

    document.getElementById('adminMobileMenu')?.addEventListener('click', () => {
      sidebar.classList.toggle('open');
      backdrop.classList.toggle('show', sidebar.classList.contains('open'));
    });
    backdrop.addEventListener('click', closeSidebar);

    document.getElementById('appSidebarLogout')?.addEventListener('click', () => {
      localStorage.clear();
      location.href = 'index.html';
    });

    const themeButton = document.getElementById('appSidebarTheme');
    function updateTheme() {
      const dark = document.documentElement.dataset.theme === 'dark';
      themeButton.textContent = dark ? 'Light' : 'Dark';
    }
    themeButton?.addEventListener('click', () => {
      document.documentElement.dataset.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      localStorage.setItem('mickey_theme', document.documentElement.dataset.theme);
      updateTheme();
    });
    updateTheme();
  }

  if (path.endsWith('/dashboard.html') || path === '/dashboard') {
    document.body.classList.add('customer-dashboard-layout');

    const navLabels = {
      overview: 'Overview',
      bills: 'Bili Zangu',
      payments: 'Malipo & Risiti'
    };
    document.querySelectorAll('.customer-nav button[data-nav]').forEach(button => {
      const label = button.querySelector('span:last-child');
      if (label && navLabels[button.dataset.nav]) label.textContent = navLabels[button.dataset.nav];
    });

    const mobileMenu = document.getElementById('customerMobileMenu');
    const sidebar = document.getElementById('customerSidebar');
    mobileMenu?.addEventListener('click', () => sidebar?.classList.toggle('open'));

    if (user.role !== 'admin') {
      document.querySelectorAll('[data-view="newBillPanel"], [data-view="billPanel"], .modern-dashboard-quick').forEach(element => element.remove());
      const billForm = document.getElementById('billForm');
      if (billForm) {
        billForm.hidden = true;
        billForm.addEventListener('submit', event => {
          event.preventDefault();
          event.stopImmediatePropagation();
        }, true);
      }

      document.querySelectorAll('[data-view="historyPanel"]').forEach(tab => {
        tab.textContent = 'Historia ya bili';
      });
      document.querySelectorAll('[data-view="receiptsPanel"]').forEach(tab => {
        tab.onclick = () => {
          document.querySelector('[data-activity-view="receipts"]')?.click();
          document.querySelector('.workspace')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        };
      });
    }
  }
})();
