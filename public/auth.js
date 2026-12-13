(() => {
  const views = [...document.querySelectorAll('[data-auth-view]')];
  const tabs = [...document.querySelectorAll('[data-auth-tab]')];
  const title = document.getElementById('authTitle');
  const description = document.getElementById('authDescription');
  const authTabs = document.getElementById('authTabs');
  let pendingRegistration = null;

  const copy = {
    login: ['Karibu tena', 'Ingia kwenye akaunti yako kuendelea.'],
    register: ['Fungua akaunti', 'Thibitisha namba ya simu iliyosajiliwa ili kuanza.'],
    verify: ['Thibitisha namba', 'Ingiza OTP tuliyotuma kwenye simu yako.'],
    forgot: ['Badilisha nywila', 'Tutakutumia link salama kwenye email ya akaunti yako.'],
    reset: ['Weka nywila mpya', 'Chagua nywila mpya yenye angalau herufi 8.']
  };

  function showView(name) {
    views.forEach(view => { view.hidden = view.dataset.authView !== name; });
    tabs.forEach(tab => {
      const selected = tab.dataset.authTab === name;
      tab.setAttribute('aria-selected', String(selected));
    });
    authTabs.hidden = !['login', 'register'].includes(name);
    [title.textContent, description.textContent] = copy[name];
    document.querySelector(`[data-auth-view="${name}"] input:not([type="hidden"])`)?.focus({ preventScroll: true });
  }

  function setStatus(form, message, kind = 'error') {
    const status = form.querySelector('.form-status');
    status.textContent = message;
    status.dataset.kind = message ? kind : '';
  }

  async function post(path, body) {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || 'Imeshindikana kutuma ombi. Jaribu tena.');
    return data;
  }

  async function withBusy(form, action) {
    const button = form.querySelector('button[type="submit"]');
    const spinner = button.querySelector('.button-spinner');
    const label = button.querySelector('span:not(.button-spinner)');
    const originalLabel = label.textContent;
    button.disabled = true;
    spinner.hidden = false;
    label.textContent = 'Inashughulikia...';
    setStatus(form, '');
    try {
      await action();
    } catch (error) {
      setStatus(form, error.message || 'Server haipatikani kwa sasa.');
    } finally {
      button.disabled = false;
      spinner.hidden = true;
      label.textContent = originalLabel;
    }
  }

  function saveSession(data) {
    localStorage.setItem('mickey_token', data.token);
    localStorage.setItem('mickey_refresh_token', data.refreshToken);
    localStorage.setItem('mickey_user', JSON.stringify(data.user));
    location.replace(data.user.role === 'admin' ? '/admin-dashboard.html' : '/customer-dashboard.html');
  }

  tabs.forEach(tab => tab.addEventListener('click', () => showView(tab.dataset.authTab)));
  document.querySelectorAll('[data-show-view]').forEach(button => button.addEventListener('click', () => {
    if (button.dataset.showView === 'login' && new URLSearchParams(location.search).has('token')) {
      history.replaceState(null, '', '/login');
      resetForm.reset();
    }
    showView(button.dataset.showView);
  }));

  const loginForm = document.getElementById('loginForm');
  loginForm.addEventListener('submit', event => {
    event.preventDefault();
    withBusy(loginForm, async () => {
      const data = await post('/api/auth/login', {
        email: loginForm.elements.email.value.trim(),
        password: loginForm.elements.password.value
      });
      saveSession(data);
    });
  });

  const registerForm = document.getElementById('registerForm');
  async function requestRegistrationOtp() {
    const data = await post('/api/auth/register/request-otp', {
      name: registerForm.elements.name.value.trim(),
      email: registerForm.elements.email.value.trim(),
      phone: registerForm.elements.phone.value.trim(),
      password: registerForm.elements.password.value
    });
    pendingRegistration = {
      name: registerForm.elements.name.value.trim(),
      email: registerForm.elements.email.value.trim(),
      phone: registerForm.elements.phone.value.trim(),
      password: registerForm.elements.password.value
    };
    document.getElementById('verifyDestination').textContent = data.message;
    showView('verify');
  }
  registerForm.addEventListener('submit', event => {
    event.preventDefault();
    withBusy(registerForm, requestRegistrationOtp);
  });

  const verifyForm = document.getElementById('verifyForm');
  verifyForm.addEventListener('submit', event => {
    event.preventDefault();
    withBusy(verifyForm, async () => {
      if (!pendingRegistration) throw new Error('Taarifa za usajili zimeisha. Anza tena.');
      const data = await post('/api/auth/register/verify-otp', {
        email: pendingRegistration.email,
        otp: verifyForm.elements.otp.value.trim()
      });
      saveSession(data);
    });
  });

  document.getElementById('resendOtp').addEventListener('click', async event => {
    const button = event.currentTarget;
    const statusForm = document.getElementById('verifyForm');
    if (!pendingRegistration) return setStatus(statusForm, 'Anza tena usajili ili kuomba OTP nyingine.');
    button.disabled = true;
    try {
      const data = await post('/api/auth/register/request-otp', pendingRegistration);
      document.getElementById('verifyDestination').textContent = data.message;
      setStatus(statusForm, 'OTP mpya imetumwa.', 'success');
    } catch (error) {
      setStatus(statusForm, error.message);
    } finally {
      button.disabled = false;
    }
  });

  const forgotForm = document.getElementById('forgotForm');
  forgotForm.addEventListener('submit', event => {
    event.preventDefault();
    withBusy(forgotForm, async () => {
      const data = await post('/api/auth/forgot-password', { email: forgotForm.elements.email.value.trim() });
      setStatus(forgotForm, data.message, 'success');
    });
  });

  const resetForm = document.getElementById('resetForm');
  resetForm.addEventListener('submit', event => {
    event.preventDefault();
    withBusy(resetForm, async () => {
      const password = resetForm.elements.password.value;
      if (password !== resetForm.elements.confirmPassword.value) throw new Error('Nywila hazifanani.');
      await post('/api/auth/reset-password', {
        token: resetForm.elements.token.value,
        password
      });
      history.replaceState(null, '', '/login');
      resetForm.reset();
      showView('login');
      setStatus(loginForm, 'Nywila imebadilishwa. Ingia kwa kutumia nywila yako mpya.', 'success');
    });
  });

  const resetToken = new URLSearchParams(location.search).get('token');
  if (resetToken) {
    resetForm.elements.token.value = resetToken;
    showView('reset');
  } else {
    showView('login');
  }
})();