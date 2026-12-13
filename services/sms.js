function normalizePhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('255')) return `+${digits}`;
  if (digits.startsWith('0')) return `+255${digits.slice(1)}`;
  return `+${digits}`;
}

function smsConfigured() {
  return Boolean(tapsaApiKey() || (
    process.env.TWILIO_ACCOUNT_SID &&
    process.env.TWILIO_AUTH_TOKEN &&
    process.env.TWILIO_PHONE_NUMBER
  ));
}

function tapsaConfigured() {
  return Boolean(tapsaApiKey());
}

function tapsaApiKey() {
  return String(process.env.TAPSA_API_KEY || process.env.TAPSA_API_TOKEN || '').trim();
}

function tapsaBaseUrl() {
  return String(process.env.TAPSA_BASE_URL || 'https://api.smstapsa.my.id').replace(/\/+$/, '');
}

function smsErrorStatus(error) {
  if (error.code === 'SMS_NOT_CONFIGURED') return 503;
  const status = Number(error.status);
  if ([400, 401, 402, 409, 429].includes(status)) return status;
  if (status >= 500 && status <= 599) return status;
  return error.code === 'SMS_PROVIDER_ERROR' ? 502 : 400;
}

async function sendWithTapsa(phoneNumbers, body) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  const senderId = String(process.env.TAPSA_SENDER_ID || '').trim().toUpperCase();
  const payload = {
    phoneNumbers: phoneNumbers.map(phone => phone.replace(/^\+/, '')),
    message: String(body)
  };

  if (senderId) {
    if (!/^[A-Z0-9_]{3,11}$/.test(senderId)) {
      clearTimeout(timeout);
      const error = new Error('TAPSA_SENDER_ID lazima iwe herufi kubwa, namba au underscore 3 hadi 11.');
      error.code = 'INVALID_SENDER_ID';
      throw error;
    }
    payload.senderId = senderId;
  }

  try {
    const response = await fetch(`${tapsaBaseUrl()}/v1/sms/send`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': tapsaApiKey()
      },
      body: JSON.stringify(payload)
    });

    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.success === false) {
      const error = new Error(result.message || `SMSTAPSA imekataa ombi (${response.status}).`);
      error.code = 'SMS_PROVIDER_ERROR';
      error.status = response.status;
      throw error;
    }

    const recipients = Array.isArray(result.recipients) ? result.recipients : [];
    const successfulRecipients = recipients.filter(item => String(item.status || '').toLowerCase() === 'success');
    const failedRecipients = recipients.filter(item => String(item.status || '').toLowerCase() !== 'success');
    if ((recipients.length && !successfulRecipients.length) || (!recipients.length && result.success !== true)) {
      const error = new Error(failedRecipients[0]?.message || result.message || 'SMSTAPSA haikufikisha SMS kwa mpokeaji yeyote.');
      error.code = 'SMS_PROVIDER_ERROR';
      error.status = 502;
      throw error;
    }

    return {
      messageId: successfulRecipients.map(item => item.messageId).filter(Boolean),
      to: successfulRecipients.map(item => item.number).filter(Boolean),
      successful: successfulRecipients.length,
      failed: failedRecipients,
      senderId: result.senderId || senderId || 'TAPSA',
      deducted: result.deducted,
      remainingBalance: result.remainingBalance
    };
  } catch (cause) {
    if (cause.name === 'AbortError') {
      const error = new Error('SMSTAPSA imezidi muda wa kusubiri.');
      error.code = 'SMS_PROVIDER_ERROR';
      throw error;
    }
    const error = new Error(cause?.message || 'TAPSA imeshindwa kutuma SMS.');
    error.code = cause.code || 'SMS_PROVIDER_ERROR';
    error.status = cause.status;
    error.cause = cause;
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function twilioConfigured() {
  return Boolean(
    process.env.TWILIO_ACCOUNT_SID &&
    process.env.TWILIO_AUTH_TOKEN &&
    process.env.TWILIO_PHONE_NUMBER
  );
}

async function smsStatus() {
  const provider = tapsaConfigured() ? 'TAPSA' : twilioConfigured() ? 'Twilio' : null;
  if (!provider) return { provider: null, configured: false, online: false, message: 'SMS API haijawekwa' };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    if (provider === 'TAPSA') {
      const response = await fetch(`${tapsaBaseUrl()}/v1/account/balance`, {
        headers: { 'X-API-Key': tapsaApiKey() },
        signal: controller.signal
      });
      const balance = await response.json().catch(() => ({}));
      if (!response.ok || balance.success === false) {
        return { provider, configured: true, online: false, message: balance.message || `TAPSA imekataa API key (${response.status})`, status: response.status };
      }
      return { provider, configured: true, online: true, message: 'TAPSA inapatikana', balance: balance.balance, currency: balance.currency };
    }
    const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(process.env.TWILIO_ACCOUNT_SID)}.json`;
    const options = { method: 'GET', signal: controller.signal };
    if (provider === 'Twilio') {
      options.headers = {
        Authorization: `Basic ${Buffer.from(`${process.env.TWILIO_ACCOUNT_SID}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64')}`
      };
    }
    const response = await fetch(url, options);
    const online = response.ok;
    return {
      provider,
      configured: true,
      online,
      message: online ? `${provider} inapatikana` : `${provider} imekataa API key (${response.status})`,
      status: response.status
    };
  } catch (error) {
    return { provider, configured: true, online: false, message: `${provider} haipatikani` };
  } finally {
    clearTimeout(timeout);
  }
}

async function sendSMS(phone, body) {
  const phoneInputs = Array.isArray(phone) ? phone : String(phone || '').split(',');
  const recipients = phoneInputs.map(normalizePhone);
  if (!recipients.length || recipients.some(to => !to || !/^\+\d{10,15}$/.test(to))) {
    const error = new Error('Namba ya simu si sahihi. Tumia mfano 0712345678.');
    error.code = 'INVALID_PHONE';
    throw error;
  }
  if (!String(body || '').trim()) {
    const error = new Error('Weka ujumbe wa SMS.');
    error.code = 'INVALID_MESSAGE';
    throw error;
  }

  if (tapsaConfigured()) return sendWithTapsa(recipients, body);

  if (!twilioConfigured()) {
    const error = new Error('SMS API haijawekwa.');
    error.code = 'SMS_NOT_CONFIGURED';
    throw error;
  }

  const credentials = Buffer.from(
    `${process.env.TWILIO_ACCOUNT_SID}:${process.env.TWILIO_AUTH_TOKEN}`
  ).toString('base64');
  const results = [];
  for (const to of recipients) {
    const params = new URLSearchParams({ To: to, From: process.env.TWILIO_PHONE_NUMBER, Body: String(body) });
    const response = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(process.env.TWILIO_ACCOUNT_SID)}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${credentials}`,
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: params
      }
    );
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.message || 'Twilio imeshindwa kutuma SMS.');
      error.code = 'SMS_PROVIDER_ERROR';
      error.status = response.status;
      throw error;
    }
    results.push({ sid: data.sid, to });
  }

  return results.length === 1 ? results[0] : { recipients: results, successful: results.length };
}

module.exports = { sendSMS, normalizePhone, smsConfigured, smsStatus, smsErrorStatus };
