const path = require('path');
const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const dotenv = require('dotenv');
dotenv.config();
const { connectDB, databaseStatus } = require('./config/db');
const { adminMiddleware } = require('./middleware/auth');
const { smsStatus } = require('./services/sms');
const User = require('./models/User');
const Customer = require('./models/Customer');
const Record = require('./models/Record');
const authRoutes = require('./routes/auth');
const recordRoutes = require('./routes/records');
const adminRoutes = require('./routes/admin');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || process.env.jwt_secret || 'change_this_secret';
if (!process.env.JWT_SECRET && !process.env.jwt_secret) {
  console.warn('WARNING: JWT_SECRET si imewekwa. Tumia .env kwa usalama au weka environment variable kwenye deployment.');
}
if (process.env.NODE_ENV === 'production' && JWT_SECRET === 'change_this_secret') {
  throw new Error('JWT_SECRET lazima iwekwe kwenye production');
}

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false });
const allowedOrigins = process.env.CLIENT_ORIGIN ? process.env.CLIENT_ORIGIN.split(',').map(origin => origin.trim()) : true;

async function ensureAdmin() {
  const email = 'mickidadyhamza@gmail.com';
  const existing = await User.findOne({ email });
  if (existing) {
    if (existing.role !== 'admin') {
      throw new Error('Email ya admin ipo kwenye akaunti isiyo admin. Rekebisha akaunti kwa mkono kabla ya kuanza server.');
    }
    return;
  }
  if (!process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD.length < 12) {
    throw new Error('Weka ADMIN_PASSWORD yenye angalau herufi 12 kabla ya kuunda admin wa kwanza.');
  }
  await User.create({ name: 'Administrator', email, password: await bcrypt.hash(process.env.ADMIN_PASSWORD, 12), role: 'admin' });
  console.log(`Admin account imeandaliwa: ${email}`);
}

app.use(cors({ origin: allowedOrigins }));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', adminMiddleware, async (req, res) => {
  const sms = await smsStatus();
  const database = databaseStatus();
  res.json({
    api: { online: true, message: 'API iko online' },
    database: { ...database, online: database.connected, message: database.connected ? 'Database iko online' : 'Database iko offline' },
    sms: { ...sms, online: sms.configured && sms.online }
  });
});

app.get('/api/public/bill/:meterNumber', async (req, res) => {
  try {
    await connectDB();
    const meterNumber = String(req.params.meterNumber || '').trim().toUpperCase();
    if (!/^[A-Z0-9-]{4,30}$/.test(meterNumber)) {
      return res.status(400).json({ message: 'Namba ya mita si sahihi' });
    }
    const customer = await Customer.findOne({ meterNumber, active: true }).lean();
    if (!customer) return res.status(404).json({ message: 'Mita hii haijapatikana' });
    const records = await Record.find({ $or: [{ customerId: customer._id }, { phone: customer.phone }] }).sort({ date: -1, createdAt: -1 }).lean();
    const latest = records[0];
    if (!latest) return res.json({ meterNumber, customerName: customer.name, balance: customer.openingBalance || 0, status: 'Hakuna bili', invoiceNumber: null });
    const balance = records.reduce((sum, record) => {
      const approved = (record.payments || []).filter(payment => payment.status === 'approved').reduce((paid, payment) => paid + Number(payment.amount || 0), 0);
      return sum + Math.max(0, Number(record.total || 0) - approved);
    }, 0);
    const latestApproved = (latest.payments || []).filter(payment => payment.status === 'approved').reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
    res.json({
      meterNumber,
      customerName: latest.customerName,
      balance,
      status: balance <= 0 ? 'Imelipwa' : latestApproved > 0 ? 'Imelipwa nusu' : 'Haijalipwa',
      invoiceNumber: latest.invoiceNumber || null,
      date: latest.date,
      units: latest.units
    });
  } catch (error) {
    res.status(500).json({ message: 'Ukaguzi wa bili umeshindikana' });
  }
});

app.use('/api', async (req, res, next) => {
  try {
    await connectDB();
    next();
  } catch (error) {
    console.error('MongoDB haipatikani:', error.message);
    res.status(503).json({ message: 'Database haipatikani. Hakikisha MONGODB_URI na MongoDB Atlas Network Access viko sahihi.' });
  }
});

app.use('/api/auth', authLimiter, authRoutes);
app.use('/api/records', recordRoutes);
app.use('/api/admin', adminRoutes);

app.get('/api/ping', (req, res) => res.json({ message: 'pong', database: databaseStatus() }));

app.use('/api', (req, res) => res.status(404).json({ message: 'API endpoint haipo' }));

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use((error, req, res, next) => {
  console.error('Hitilafu ya request:', error.message);
  if (res.headersSent) return next(error);
  res.status(500).json({ message: 'Hitilafu ya server' });
});

if (require.main === module) {
  connectDB()
    .then(ensureAdmin)
    .then(() => app.listen(PORT, () => {
      console.log(`Server inaendesha kwenye http://localhost:${PORT}`);
    }))
    .catch(error => {
      console.error('Server haikuweza kuanza:', error.message);
      process.exitCode = 1;
    });
}

async function shutdown(signal) {
  console.log(`${signal}: server inazima...`);
  const mongoose = require('mongoose');
  await mongoose.connection.close();
  process.exit(0);
}

process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));

module.exports = app;
