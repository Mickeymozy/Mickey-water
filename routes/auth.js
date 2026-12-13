const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Customer = require('../models/Customer');
const Record = require('../models/Record');
const { authMiddleware, adminMiddleware } = require('../middleware/auth');
const AuditLog = require('../models/AuditLog');
const RefreshToken = require('../models/RefreshToken');
const RegistrationOTP = require('../models/RegistrationOTP');
const { sendSMS } = require('../services/sms');
const crypto = require('crypto');
const nodemailer = require('nodemailer');

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET || process.env.jwt_secret || 'change_this_secret';
const ADMIN_EMAIL = 'mickidadyhamza@gmail.com';

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function hashOtp(otp) {
  return crypto.createHmac('sha256', JWT_SECRET).update(otp).digest('hex');
}

function normalizePhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('255')) return digits;
  if (digits.startsWith('0')) return `255${digits.slice(1)}`;
  return digits;
}

function matchesAdminBootstrapPassword(password) {
  const configured = String(process.env.ADMIN_PASSWORD || '');
  const supplied = Buffer.from(String(password || ''));
  const expected = Buffer.from(configured);
  return configured.length >= 12 && supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
}

function createAccessToken(user) {
  return jwt.sign({ userId: user._id, email: user.email, role: user.role, type: 'access' }, JWT_SECRET, { expiresIn: '15m' });
}

async function createRefreshToken(user) {
  const token = crypto.randomBytes(48).toString('hex');
  await RefreshToken.create({ userId: user._id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) });
  return token;
}

function mailer() {
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) return null;
  return nodemailer.createTransport({ host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: process.env.SMTP_SECURE === 'true', auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } });
}

router.post('/login', async (req, res) => {
  try {
    const emailValue = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    if (!emailValue || !password) return res.status(400).json({ message: 'Email na password yanahitajika' });

    let user = await User.findOne({ email: emailValue });
    if (!user && emailValue === ADMIN_EMAIL && matchesAdminBootstrapPassword(password)) {
      user = await User.create({ name: 'Administrator', email: ADMIN_EMAIL, password: await bcrypt.hash(password, 12), role: 'admin' });
    }
    if (!user) return res.status(401).json({ message: 'Taarifa zisizofaa' });
    if (user.active === false) return res.status(403).json({ message: 'Akaunti hii imezimwa. Wasiliana na admin.' });
    if (emailValue === ADMIN_EMAIL && user.role !== 'admin') {
      return res.status(403).json({ message: 'Akaunti hii bado haijaandaliwa kama admin' });
    }
    if (user.role === 'admin' && emailValue !== ADMIN_EMAIL) {
      return res.status(403).json({ message: 'Admin anaruhusiwa kutumia email maalum pekee' });
    }

    const isMatch = await bcrypt.compare(password, user.password) || (emailValue === ADMIN_EMAIL && matchesAdminBootstrapPassword(password));
    if (!isMatch) return res.status(401).json({ message: 'Taarifa zisizofaa' });

    const token = createAccessToken(user);
    const refreshToken = await createRefreshToken(user);
    res.json({ token, refreshToken, user: { name: user.name, email: user.email, role: user.role } });
  } catch (error) {
    res.status(500).json({ message: 'Hitilafu ya server' });
  }
});

router.post('/refresh', async (req, res) => {
  try {
    const refreshToken = String(req.body.refreshToken || '');
    const saved = await RefreshToken.findOne({ tokenHash: hashToken(refreshToken), expiresAt: { $gt: new Date() } });
    if (!saved) return res.status(401).json({ message: 'Refresh token si sahihi au imekwisha muda' });
    const user = await User.findById(saved.userId);
    if (!user) return res.status(401).json({ message: 'Akaunti haipatikani' });
    if (user.active === false) return res.status(403).json({ message: 'Akaunti hii imezimwa. Wasiliana na admin.' });
    await RefreshToken.deleteOne({ _id: saved._id });
    res.json({ token: createAccessToken(user), refreshToken: await createRefreshToken(user) });
  } catch (error) {
    res.status(500).json({ message: 'Imeshindikana kuhuisha session' });
  }
});

router.post('/forgot-password', async (req, res) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ message: 'Weka email sahihi' });
    const transport = mailer();
    if (!transport) return res.status(503).json({ message: 'Huduma ya email ya kubadilisha nywila haijawekwa.' });
    const user = await User.findOne({ email }).select('+resetTokenHash');
    if (user) {
      const resetToken = crypto.randomBytes(32).toString('hex');
      user.resetTokenHash = hashToken(resetToken);
      user.resetTokenExpiresAt = new Date(Date.now() + 30 * 60 * 1000);
      await user.save();
      const origin = (process.env.CLIENT_ORIGIN?.split(',')[0] || 'http://localhost:3000').replace(/\/$/, '');
      await transport.sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER, to: user.email, subject: 'Mickey Water - Badilisha nywila', text: `Fungua link hii kubadilisha nywila: ${origin}/login?token=${resetToken}` });
    }
    res.json({ message: 'Kama email ipo, ujumbe wa kubadilisha nywila umetumwa.' });
  } catch (error) {
    res.status(500).json({ message: 'Imeshindikana kutuma ujumbe' });
  }
});

router.post('/reset-password', async (req, res) => {
  try {
    const token = String(req.body.token || '');
    const password = String(req.body.password || '');
    if (password.length < 8) return res.status(400).json({ message: 'Nywila iwe na angalau herufi 8' });
    const user = await User.findOne({ resetTokenHash: hashToken(token), resetTokenExpiresAt: { $gt: new Date() } }).select('+resetTokenHash');
    if (!user) return res.status(400).json({ message: 'Link ya kubadilisha nywila si sahihi au imekwisha muda' });
    user.password = await bcrypt.hash(password, 12);
    user.resetTokenHash = undefined;
    user.resetTokenExpiresAt = undefined;
    await user.save();
    await RefreshToken.deleteMany({ userId: user._id });
    res.json({ message: 'Nywila imebadilishwa. Ingia tena.' });
  } catch (error) {
    res.status(500).json({ message: 'Imeshindikana kubadilisha nywila' });
  }
});

router.post('/register/request-otp', async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const phone = normalizePhone(req.body.phone);
    const password = String(req.body.password || '');
    if (name.length < 2 || name.length > 100 || !/^\S+@\S+\.\S+$/.test(email) || password.length < 8 || !/^255\d{9}$/.test(phone)) {
      return res.status(400).json({ message: 'Weka jina, email, namba ya Tanzania na nywila sahihi (angalau herufi 8).' });
    }
    if (email === ADMIN_EMAIL) return res.status(403).json({ message: 'Email hii imetengwa kwa admin.' });
    if (await User.exists({ email })) return res.status(400).json({ message: 'Taarifa hazijathibitishwa au akaunti tayari ipo.' });

    const customer = await Customer.findOne({ phone, active: { $ne: false } }).select('name phone');
    if (!customer || customer.name.trim().toLowerCase() !== name.toLowerCase()) {
      return res.status(400).json({ message: 'Taarifa hazijathibitishwa au akaunti tayari ipo. Hakikisha jina na namba, au wasiliana na huduma kwa wateja.' });
    }

    const recentRequest = await RegistrationOTP.exists({
      $or: [{ email }, { phone }],
      createdAt: { $gt: new Date(Date.now() - 60 * 1000) },
      expiresAt: { $gt: new Date() }
    });
    if (recentRequest) return res.status(429).json({ message: 'Subiri dakika moja kabla ya kuomba OTP nyingine.' });

    const otp = String(crypto.randomInt(100000, 1000000));
    const challenge = await RegistrationOTP.create({
      name: customer.name,
      email,
      phone,
      passwordHash: await bcrypt.hash(password, 12),
      otpHash: hashOtp(otp),
      expiresAt: new Date(Date.now() + 5 * 60 * 1000)
    });

    try {
      await sendSMS(phone, `Mickey Water: Namba yako ya uthibitisho ni ${otp}. Inaisha baada ya dakika 5.`);
    } catch (error) {
      await RegistrationOTP.deleteOne({ _id: challenge._id });
      const status = error.code === 'SMS_NOT_CONFIGURED' ? 503 : error.status === 429 ? 429 : 503;
      return res.status(status).json({ message: error.message || 'Imeshindikana kutuma OTP kwa sasa.' });
    }

    res.status(202).json({ message: `OTP imetumwa kwenye namba inayoishia ${phone.slice(-3)}. Itumie ndani ya dakika 5.` });
  } catch (error) {
    console.error('Registration OTP request failed:', error.message);
    res.status(500).json({ message: 'Imeshindikana kuanzisha usajili.' });
  }
});

router.post('/register/verify-otp', async (req, res) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const otp = String(req.body.otp || '').trim();
    if (!/^\S+@\S+\.\S+$/.test(email) || !/^\d{6}$/.test(otp)) {
      return res.status(400).json({ message: 'Weka email na OTP yenye tarakimu 6.' });
    }

    const challenge = await RegistrationOTP.findOne({ email, expiresAt: { $gt: new Date() } }).sort({ createdAt: -1 });
    if (!challenge) return res.status(400).json({ message: 'OTP imeisha muda au haipo. Omba nyingine.' });
    if (challenge.attempts >= 5) {
      await RegistrationOTP.deleteOne({ _id: challenge._id });
      return res.status(429).json({ message: 'Majaribio yamezidi. Omba OTP nyingine.' });
    }

    const suppliedHash = Buffer.from(hashOtp(otp));
    const savedHash = Buffer.from(challenge.otpHash);
    if (suppliedHash.length !== savedHash.length || !crypto.timingSafeEqual(suppliedHash, savedHash)) {
      challenge.attempts += 1;
      await challenge.save();
      return res.status(400).json({ message: 'OTP si sahihi.' });
    }

    const customer = await Customer.findOne({ phone: challenge.phone, active: { $ne: false } }).select('name');
    if (!customer || customer.name.trim().toLowerCase() !== challenge.name.toLowerCase()) {
      await RegistrationOTP.deleteOne({ _id: challenge._id });
      return res.status(409).json({ message: 'Taarifa za mteja zimebadilika. Wasiliana na huduma kwa wateja.' });
    }
    const consumed = await RegistrationOTP.findOneAndDelete({ _id: challenge._id, otpHash: challenge.otpHash });
    if (!consumed) return res.status(400).json({ message: 'OTP tayari imetumika. Ingia au omba nyingine.' });
    if (await User.exists({ email })) return res.status(409).json({ message: 'Email hii tayari imesajiliwa.' });

    const user = await User.create({ name: customer.name, email, password: challenge.passwordHash, role: 'user', active: true });
    const token = createAccessToken(user);
    const refreshToken = await createRefreshToken(user);
    res.status(201).json({ token, refreshToken, user: { name: user.name, email: user.email, role: user.role } });
  } catch (error) {
    console.error('Registration OTP verification failed:', error.message);
    res.status(500).json({ message: 'Imeshindikana kuthibitisha usajili.' });
  }
});

router.post('/register', adminMiddleware, async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    if (!name || !email || !password) return res.status(400).json({ message: 'Jaza maeneo yote' });
    if (email === ADMIN_EMAIL) return res.status(403).json({ message: 'Email hii imetengwa kwa admin' });
    if (name.length < 2 || name.length > 100) return res.status(400).json({ message: 'Jina si sahihi' });
    if (password.length < 8) return res.status(400).json({ message: 'Nywila iwe na angalau herufi 8' });

    const existing = await User.findOne({ email });
    if (existing) return res.status(400).json({ message: 'Email tayari imetumika' });

    const hash = await bcrypt.hash(password, 10);
    const user = new User({ name, email, password: hash });
    await user.save();

    res.status(201).json({ message: 'Mtumiaji ameundwa. Ingia sasa.' });
  } catch (error) {
    res.status(500).json({ message: 'Hitilafu ya server' });
  }
});

router.delete('/me', authMiddleware, async (req, res) => {
  try {
    if (req.user.role === 'admin') return res.status(403).json({ message: 'Akaunti ya admin haiwezi kujifuta yenyewe' });
    const user = await User.findById(req.user.userId);
    if (!user) return res.status(404).json({ message: 'Akaunti haipatikani' });

    const admin = await User.findOne({ role: 'admin' }).select('_id');
    if (!admin) return res.status(409).json({ message: 'Akaunti haiwezi kufutwa kwa sasa bila kupoteza rekodi' });
    await Record.updateMany({ createdBy: user._id }, { createdBy: admin._id });
    await RefreshToken.deleteMany({ userId: user._id });
    await User.deleteOne({ _id: user._id });
    await AuditLog.create({ userId: user._id, action: 'account_deleted', metadata: { email: user.email } }).catch(error => {
      console.error('Audit log failed (account_deleted):', error.message);
    });
    res.json({ message: 'Akaunti imefutwa; rekodi zake zimehifadhiwa' });
  } catch (error) {
    res.status(500).json({ message: 'Akaunti haikuweza kufutwa' });
  }
});

module.exports = router;
