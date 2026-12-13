const express = require('express');
const Record = require('../models/Record');
const Customer = require('../models/Customer');
const AuditLog = require('../models/AuditLog');
const { authMiddleware, adminMiddleware } = require('../middleware/auth');
const { sendSMS, smsErrorStatus } = require('../services/sms');

const router = express.Router();

function createInvoiceNumber() {
  return `MW-${new Date().getFullYear()}-${Date.now().toString(36).toUpperCase()}`;
}

function canonicalPhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  return digits.startsWith('0') ? `255${digits.slice(1)}` : digits;
}

function validCustomerPhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  return /^255\d{9}$/.test(digits) || /^0\d{9}$/.test(digits);
}

function recordSnapshot(record) {
  return {
    customerName: record.customerName,
    phone: record.phone,
    prevReading: record.prevReading,
    currReading: record.currReading,
    units: record.units,
    pricePerUnit: record.pricePerUnit,
    currentBill: record.currentBill,
    previousDebt: record.previousDebt,
    total: record.total,
    status: record.status,
    date: record.date
  };
}

function phoneQuery(value) {
  const canonical = canonicalPhone(value);
  const local = canonical.startsWith('255') ? `0${canonical.slice(3)}` : canonical;
  return { $or: [canonical, local].map(number => ({ phone: new RegExp(`^\\D*${number.split('').join('\\D*')}\\D*$`) })) };
}

function audit(req, action, recordId, metadata = {}) {
  return AuditLog.create({ userId: req.user.userId, action, recordId, metadata }).catch(error => {
    console.error(`Audit log failed (${action}):`, error.message);
  });
}

function recalculateRecordStatus(record) {
  const approvedTotal = (record.payments || [])
    .filter(payment => payment.status === 'approved')
    .reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
  record.status = approvedTotal >= Number(record.total || 0) ? 'Imelipwa' : approvedTotal > 0 ? 'Imelipwa nusu' : 'Haijalipwa';
  return record.status;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function csvValue(value) {
  return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

function recordsCsv(records) {
  const header = ['Invoice', 'Mteja', 'Simu', 'Units', 'Deni la nyuma', 'Jumla', 'Hali', 'Tarehe'];
  const rows = records.map(record => [
    record.invoiceNumber || '',
    record.customerName,
    record.phone,
    record.units,
    record.previousDebt || 0,
    record.total,
    record.status,
    new Date(record.date).toISOString().slice(0, 10)
  ]);
  return [header, ...rows].map(row => row.map(csvValue).join(',')).join('\n');
}

function smsDate(value) {
  const date = new Date(value);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Dar_es_Salaam',
    year: 'numeric',
    month: 'numeric',
    day: '2-digit'
  }).formatToParts(date);
  const part = type => parts.find(item => item.type === type)?.value || '';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${part('day')} ${months[Number(part('month')) - 1]} ${part('year')}`;
}

function smsMoney(value) {
  return `TZS ${Number(value || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
}

function billSms(record) {
  return `WATER BILLING SYSTEM\nNdugu ${String(record.customerName).toUpperCase()},\nTarehe: ${smsDate(record.date)}\n\nMaelezo ya Bili:\nUsomaji wa Nyuma: ${record.prevReading} Units\nUsomaji wa Sasa: ${record.currReading} Units\nMatumizi Halisi: ${record.units} Units\nGharama kwa Unit: ${smsMoney(record.pricePerUnit)}\nMwezi uliopita: ${smsMoney(record.previousDebt)}\nJumla ya Bili: ${smsMoney(record.total)}\nHali: ${record.status}\n\nAsante kwa ushirikiano wako.\nMickey Water`;
}

function receiptSms(record) {
  const approved = record.payments.filter(payment => payment.status === 'approved')
    .sort((a, b) => new Date(a.approvedAt || a.submittedAt) - new Date(b.approvedAt || b.submittedAt));
  const payment = approved[approved.length - 1];
  if (!payment) return null;
  const approvedTotal = approved.reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const remaining = Math.max(0, Number(record.total || 0) - approvedTotal);
  const partial = remaining > 0;
  return `MICKEY WATER | RISITI YA MALIPO\nNdugu ${String(record.customerName).toUpperCase()},\nNamba ya risiti: ${payment.receiptNumber || `MW-${String(record._id).slice(-8).toUpperCase()}`}\nTarehe ya malipo: ${smsDate(payment.approvedAt || payment.submittedAt)}\nKiasi kilicholipwa: ${smsMoney(payment.amount)}${partial ? `\nDeni lililobaki: ${smsMoney(remaining)}` : ''}\nRejea: ${payment.reference || 'Haijawekwa'}\n${partial ? 'Malipo yamepokelewa kwa sehemu. Deni lililobaki limeonyeshwa hapo juu.' : 'Malipo yamepokelewa. Hii ni risiti yako.'}\nAsante, Mickey Water.`;
}

router.use(authMiddleware);

router.get('/customers', async (req, res) => {
  try {
    const [customers, records] = await Promise.all([
      Customer.find().sort({ name: 1 }).lean(),
      Record.find().select('customerName phone previousDebt date createdBy').sort({ date: 1, createdAt: 1 }).lean()
    ]);
    const existingPhones = new Set(customers.map(customer => canonicalPhone(customer.phone)));
    const legacyCustomers = new Map();
    records.forEach(record => {
      const phone = canonicalPhone(record.phone);
      if (phone && !existingPhones.has(phone) && !legacyCustomers.has(phone)) legacyCustomers.set(phone, record);
    });
    for (const [phone, record] of legacyCustomers) {
      try {
        const customer = await Customer.create({
          name: String(record.customerName || 'Mteja').trim(),
          phone,
          openingBalance: Math.max(0, Number(record.previousDebt || 0)),
          createdBy: record.createdBy || req.user.userId
        });
        customers.push(customer.toObject());
      } catch (error) {
        if (error.code !== 11000) throw error;
      }
    }
    if (req.user.role !== 'admin') {
      const ownName = String(req.user.name || '').trim().toLowerCase();
      const ownCustomer = ownName
        ? customers.find(customer => String(customer.name || '').trim().toLowerCase() === ownName)
        : null;
      return res.json(ownCustomer ? [{ ...ownCustomer, registered: true }] : []);
    }

    for (const customer of customers) {
      await Record.updateMany(
        { $and: [phoneQuery(customer.phone), { $or: [{ customerId: { $exists: false } }, { customerId: null }] }] },
        { $set: { customerId: customer._id } }
      );
    }
    const byPhone = new Map();
    customers.forEach(customer => {
      const phone = canonicalPhone(customer.phone);
      byPhone.set(phone, { ...customer, registered: true });
    });
    res.json([...byPhone.values()].sort((a, b) => a.name.localeCompare(b.name)));
  } catch (error) {
    res.status(500).json({ message: 'Imeshindikana kupata wateja' });
  }
});

router.post('/send-csv', adminMiddleware, async (req, res) => {
  try {
    const { phone, recordIds } = req.body;
    if (!phone || !String(phone).trim()) {
      return res.status(400).json({ message: 'Weka namba ya simu ya kutuma CSV' });
    }

    const query = {};
    if (Array.isArray(recordIds)) query._id = { $in: recordIds };
    const records = await Record.find(query)
      .select('invoiceNumber customerName phone units previousDebt total status date')
      .sort({ date: -1 })
      .lean();
    const csv = recordsCsv(records);

    const result = await sendSMS(phone, csv);
    audit(req, 'sms_sent', undefined, { messageId: result.messageId || result.sid, type: 'csv', to: result.to });
    res.json({ message: 'CSV imetumwa kwa SMS', result });
  } catch (error) {
    console.error('CSV SMS send failed:', error.message);
    res.status(smsErrorStatus(error)).json({ message: error.message });
  }
});

router.post('/', adminMiddleware, async (req, res) => {
  try {
    const { customerName, phone, customerId, prevReading, currReading, pricePerUnit, previousDebt, date } = req.body;
    let customer;
    if (customerId) customer = await Customer.findById(customerId);
    if (customerId && !customer) return res.status(404).json({ message: 'Mteja hapatikani' });
    if (customer?.active === false) return res.status(409).json({ message: 'Mteja huyu amezimwa' });
    const resolvedName = customer?.name || customerName;
    const resolvedPhone = customer?.phone || phone;
    if (!resolvedName || !resolvedPhone || prevReading == null || currReading == null || pricePerUnit == null || !date) {
      return res.status(400).json({ message: 'Jaza maeneo yote' });
    }
    if (String(resolvedName).trim().length < 2 || String(resolvedName).trim().length > 100 || !validCustomerPhone(resolvedPhone)) {
      return res.status(400).json({ message: 'Jina au namba ya mteja si sahihi' });
    }
    const customerRecords = await Record.find(phoneQuery(resolvedPhone))
      .select('date previousDebt currentBill total payments')
      .sort({ date: 1, createdAt: 1 })
      .lean();
    const firstRecord = customerRecords[0];
    const approvedPayments = customerRecords.flatMap(record => record.payments || [])
      .filter(payment => payment.status === 'approved')
      .reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
    const accruedBills = customerRecords.reduce((sum, record) => sum + Number(record.currentBill || Math.max(0, Number(record.total || 0) - Number(record.previousDebt || 0))), 0);
    const arrears = customerRecords.length
      ? Math.max(0, Number(firstRecord?.previousDebt || 0) + accruedBills - approvedPayments)
      : Number(customer?.openingBalance || 0);
    const submittedDebt = arrears;

    const units = Number(currReading) - Number(prevReading);
    if (![prevReading, currReading, pricePerUnit, submittedDebt].every(value => Number.isFinite(Number(value))) || Number(prevReading) < 0 || Number(currReading) < 0 || Number(pricePerUnit) < 0 || Number(submittedDebt) < 0) {
      return res.status(400).json({ message: 'Weka readings na bei sahihi' });
    }
    if (units < 0) return res.status(400).json({ message: 'Usomaji wa sasa ni lazima uwe juu ya wa nyuma' });
    if (Number.isNaN(new Date(date).getTime())) return res.status(400).json({ message: 'Tarehe si sahihi' });

    const currentBill = units * Number(pricePerUnit);
    const total = currentBill + submittedDebt;
    if (!Number.isFinite(currentBill) || !Number.isFinite(total)) return res.status(400).json({ message: 'Jumla ya bili imezidi kiwango kinachoruhusiwa' });
    const record = new Record({
      invoiceNumber: createInvoiceNumber(),
      customerName: resolvedName,
      customerId: customer?._id,
      phone: resolvedPhone,
      meterNumber: customer?.meterNumber,
      zone: customer?.zone || 'Unassigned',
      category: customer?.category || 'Domestic',
      dueDate: new Date(new Date(date).getTime() + 21 * 24 * 60 * 60 * 1000),
      prevReading,
      currReading,
      units,
      pricePerUnit,
      previousDebt: submittedDebt,
      currentBill,
      total,
      status: total === 0 ? 'Imelipwa' : 'Haijalipwa',
      date: new Date(date),
      createdBy: req.user.userId
    });

    await record.save();
    audit(req, 'record_created', record._id, { before: null, after: recordSnapshot(record) });
    res.status(201).json(record);
  } catch (error) {
    console.error('Record create failed:', error.message);
    res.status(500).json({ message: 'Hitilafu ya server' });
  }
});

router.get('/', async (req, res) => {
  try {
    const { search, month, year } = req.query;
    const query = {};

    if (search) {
      query.$or = [
        { customerName: new RegExp(escapeRegExp(search), 'i') },
        { phone: new RegExp(escapeRegExp(search), 'i') }
      ];
    }

    const expr = [];
    if (month && Number.isInteger(Number(month)) && Number(month) >= 1 && Number(month) <= 12) expr.push({ $eq: [{ $month: '$date' }, Number(month)] });
    if (year && Number.isInteger(Number(year)) && Number(year) >= 2000 && Number(year) <= 2100) expr.push({ $eq: [{ $year: '$date' }, Number(year)] });

    if (expr.length) {
      query.$expr = expr.length === 1 ? expr[0] : { $and: expr };
    }

    const recordsQuery = Record.find(query).sort({ date: -1, createdAt: -1 });
    if (req.user.role !== 'admin') {
      recordsQuery.select('invoiceNumber customerName phone prevReading currReading units pricePerUnit previousDebt currentBill total status payments.amount payments.method payments.reference payments.status payments.receiptNumber payments.submittedAt payments.approvedAt date');
    }
    const records = await recordsQuery;
    res.json(records);
  } catch (error) {
    console.error('Record list failed:', error.message);
    res.status(500).json({ message: 'Hitilafu ya server' });
  }
});

router.get('/receipts', adminMiddleware, async (req, res) => {
  try {
    const month = String(req.query.month || '');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      return res.status(400).json({ message: 'Chagua mwezi sahihi wa risiti.' });
    }

    const [year, monthNumber] = month.split('-').map(Number);
    const start = new Date(Date.UTC(year, monthNumber - 1, 1));
    const end = new Date(Date.UTC(year, monthNumber, 1));
    const records = await Record.find({ date: { $gte: start, $lt: end } })
      .select('invoiceNumber customerName phone total date dueDate prevReading currReading units pricePerUnit previousDebt currentBill payments')
      .lean();
    const monthlyBills = records.map(record => {
      const approvedPayments = (record.payments || [])
        .filter(payment => payment.status === 'approved')
        .sort((a, b) => new Date(a.approvedAt || a.submittedAt || record.date) - new Date(b.approvedAt || b.submittedAt || record.date));
      const paidTotal = approvedPayments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
      const balanceAfter = Math.max(0, Number(record.total || 0) - paidTotal);

      return {
        record: {
          _id: record._id,
          invoiceNumber: record.invoiceNumber,
          customerName: record.customerName,
          phone: record.phone,
          total: record.total,
          date: record.date,
          dueDate: record.dueDate,
          prevReading: record.prevReading,
          currReading: record.currReading,
          units: record.units,
          pricePerUnit: record.pricePerUnit,
          previousDebt: record.previousDebt,
          currentBill: record.currentBill
        },
        payment: approvedPayments[approvedPayments.length - 1] || null,
        paidTotal,
        balanceAfter,
        status: balanceAfter === 0 ? 'Imelipwa' : paidTotal > 0 ? 'Imelipwa sehemu' : 'Haijalipwa'
      };
    }).sort((a, b) => new Date(a.record.date) - new Date(b.record.date));

    res.json(monthlyBills);
  } catch (error) {
    console.error('Receipt lookup failed:', error.message);
    res.status(500).json({ message: 'Imeshindikana kupata risiti za mwezi huu.' });
  }
});

router.put('/:id', adminMiddleware, async (req, res) => {
  try {
    const { customerName, phone, customerId, prevReading, currReading, pricePerUnit, previousDebt = 0, date } = req.body;
    const record = await Record.findById(req.params.id);
    if (!record) return res.status(404).json({ message: 'Rekodi haipo' });
    const customer = customerId ? await Customer.findById(customerId) : await Customer.findOne(phoneQuery(phone));
    if (customerId && !customer) return res.status(404).json({ message: 'Mteja hapatikani' });
    const before = recordSnapshot(record);
    if (String(customerName || '').trim().length < 2 || String(customerName || '').trim().length > 100 || !validCustomerPhone(phone)) {
      return res.status(400).json({ message: 'Jina au namba ya mteja si sahihi' });
    }
    const units = Number(currReading) - Number(prevReading);
    if (![prevReading, currReading, pricePerUnit, previousDebt].every(value => Number.isFinite(Number(value))) || Number(prevReading) < 0 || Number(currReading) < 0 || Number(pricePerUnit) < 0 || Number(previousDebt) < 0) {
      return res.status(400).json({ message: 'Weka readings na bei sahihi' });
    }
    if (units < 0) return res.status(400).json({ message: 'Usomaji wa sasa ni lazima uwe juu ya wa nyuma' });

    const currentBill = units * Number(pricePerUnit);
    const total = currentBill + Number(previousDebt);
    if (!Number.isFinite(currentBill) || !Number.isFinite(total)) return res.status(400).json({ message: 'Jumla ya bili imezidi kiwango kinachoruhusiwa' });
    if (Number.isNaN(new Date(date).getTime())) return res.status(400).json({ message: 'Tarehe si sahihi' });
    record.customerName = String(customerName).trim();
    record.customerId = customer?._id;
    record.phone = String(phone).trim();
    record.prevReading = Number(prevReading);
    record.currReading = Number(currReading);
    record.units = units;
    record.pricePerUnit = Number(pricePerUnit);
    record.previousDebt = Number(previousDebt);
    record.currentBill = currentBill;
    record.total = total;
    record.date = new Date(date);
    const approvedTotal = record.payments.filter(payment => payment.status === 'approved').reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
    record.status = approvedTotal >= record.total ? 'Imelipwa' : approvedTotal > 0 ? 'Imelipwa nusu' : 'Haijalipwa';
    await record.save();
    audit(req, 'record_updated', record._id, { before, after: recordSnapshot(record) });
    res.json(record);
  } catch (error) {
    console.error('Record update failed:', error.message);
    res.status(500).json({ message: 'Hitilafu ya server' });
  }
});

router.post('/:id/messages', async (req, res) => {
  try {
    const { message, phone, messageType } = req.body;
    const record = await Record.findById(req.params.id);
    if (!record) return res.status(404).json({ message: 'Bill haipo' });
    const smsBody = messageType === 'bill' ? billSms(record) : messageType === 'receipt' ? receiptSms(record) : String(message || '').trim();
    if (messageType === 'receipt' && !smsBody) return res.status(409).json({ message: 'Risiti hutumwa baada ya malipo kuidhinishwa' });
    if (!smsBody) return res.status(400).json({ message: 'Weka ujumbe wa SMS' });
    const recipientPhone = phone && String(phone).trim() ? phone : record.phone;
    const result = await sendSMS(recipientPhone, smsBody);
    audit(req, 'sms_sent', record._id, { messageId: result.messageId, to: result.to, type: messageType || 'custom' });
    res.json({ message: 'Ujumbe umetumwa', result });
  } catch (error) {
    console.error('SMS send failed:', error.message);
    res.status(smsErrorStatus(error)).json({ message: error.message });
  }
});

router.post('/:id/payments', async (req, res) => {
  try {
    const { amount, reference, note } = req.body;
    const record = await Record.findById(req.params.id);
    if (!record) return res.status(404).json({ message: 'Bill haipo' });
    if (req.user.role !== 'admin' && String(record.customerName).trim().toLowerCase() !== String(req.user.name || '').trim().toLowerCase()) {
      return res.status(403).json({ message: 'Bili hii haipo kwenye akaunti yako' });
    }
    const paymentAmount = Number(amount);
    if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
      return res.status(400).json({ message: 'Weka kiasi sahihi cha malipo' });
    }
    if (reference && record.payments.some(payment => payment.reference === String(reference).trim())) {
      return res.status(409).json({ message: 'Reference hii imetumika tayari kwenye bill hii' });
    }
    const submittedTotal = record.payments
      .filter(payment => payment.status === 'pending' || payment.status === 'approved')
      .reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
    const remainingDebt = Math.max(0, Number(record.total || 0) - submittedTotal);
    const duplicatePending = record.payments.some(payment => (
      payment.status === 'pending' && Number(payment.amount || 0) === paymentAmount
    ));
    if (duplicatePending) {
      return res.status(409).json({ message: `Malipo ya TZS ${paymentAmount.toLocaleString('sw-TZ')} tayari yanasubiri idhini ya admin. Deni lililobaki ni TZS ${remainingDebt.toLocaleString('sw-TZ')}.` });
    }
    if (paymentAmount > remainingDebt) {
      return res.status(400).json({ message: `Kiasi kinazidi deni lililobaki. Deni lililobaki ni TZS ${remainingDebt.toLocaleString('sw-TZ')}` });
    }
    const payment = {
      amount: paymentAmount,
      reference,
      note,
      method: 'Manual',
      status: 'pending'
    };
    const before = { status: record.status, payments: record.payments.map(item => ({ amount: item.amount, status: item.status, reference: item.reference })) };
    record.payments.push(payment);
    recalculateRecordStatus(record);
    await record.save();
    audit(req, 'payment_created', record._id, { before, after: { status: record.status, payments: record.payments.map(item => ({ amount: item.amount, status: item.status, reference: item.reference })) } });
    res.status(201).json({ message: 'Malipo yamewasilishwa. Yanasubiri idhini ya admin.', record });
  } catch (error) {
    console.error('Payment create failed:', error.message);
    res.status(500).json({ message: 'Hitilafu ya server' });
  }
});

router.delete('/:id/payments/:paymentId', async (req, res) => {
  try {
    if (req.user.role !== 'admin') {
      return res.status(403).json({ message: 'Hii hatua inahitaji admin' });
    }
    const record = await Record.findById(req.params.id);
    if (!record) return res.status(404).json({ message: 'Bill haipo' });
    const payment = record.payments.id(req.params.paymentId);
    if (!payment) return res.status(404).json({ message: 'Malipo hayapo' });

    const before = {
      status: record.status,
      payments: record.payments.map(item => ({ amount: item.amount, status: item.status, reference: item.reference }))
    };
    record.payments.pull({ _id: payment._id });
    recalculateRecordStatus(record);
    await record.save();
    audit(req, 'payment_reverted', record._id, {
      before,
      after: { status: record.status, payments: record.payments.map(item => ({ amount: item.amount, status: item.status, reference: item.reference })) }
    });
    res.json({ message: 'Malipo yameondolewa na bill imebadilishwa kuwa hali sahihi', record });
  } catch (error) {
    console.error('Payment revert failed:', error.message);
    res.status(500).json({ message: 'Imeshindikana kurejesha malipo' });
  }
});

router.post('/:id/mark-paid', adminMiddleware, async (req, res) => {
  try {
    const record = await Record.findById(req.params.id);
    if (!record) return res.status(404).json({ message: 'Bill haipo' });
    if (record.payments.some(payment => payment.status === 'pending')) {
      return res.status(409).json({ message: 'Kuna malipo yanayosubiri idhini. Yaidhinishe au yakatae kwanza.' });
    }
    const approvedTotal = record.payments.filter(payment => payment.status === 'approved')
      .reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
    const remaining = Math.max(0, Number(record.total || 0) - approvedTotal);
    if (remaining <= 0) return res.status(409).json({ message: 'Bill hii tayari imelipwa kikamilifu' });
    const requestedAmount = req.body.amount == null ? remaining : Number(req.body.amount);
    if (!Number.isFinite(requestedAmount) || requestedAmount <= 0) {
      return res.status(400).json({ message: 'Weka kiasi sahihi cha malipo' });
    }
    if (requestedAmount > remaining) {
      return res.status(400).json({ message: `Kiasi kinazidi deni lililobaki. Deni ni TZS ${remaining.toLocaleString('sw-TZ')}` });
    }
    const before = { status: record.status, total: record.total, approvedTotal };
    const payment = {
      amount: requestedAmount,
      method: 'Manual',
      reference: String(req.body.reference || '').trim() || `ADMIN-${Date.now()}`,
      note: String(req.body.note || 'Malipo yamethibitishwa na admin').trim(),
      status: 'approved',
      approvedAt: new Date(),
      approvedBy: req.user.userId,
      receiptNumber: `MW-${Date.now().toString(36).toUpperCase()}`
    };
    record.payments.push(payment);
    const newApprovedTotal = approvedTotal + requestedAmount;
    record.status = newApprovedTotal >= Number(record.total || 0) ? 'Imelipwa' : newApprovedTotal > 0 ? 'Imelipwa nusu' : 'Haijalipwa';
    await record.save();
    audit(req, 'payment_approved', record._id, {
      before,
      after: { status: record.status, total: record.total, approvedTotal: newApprovedTotal, payment: { amount: requestedAmount, reference: payment.reference, receiptNumber: payment.receiptNumber } }
    });
    res.json({ message: record.status === 'Imelipwa' ? 'Bill imelipwa kikamilifu na risiti imetengenezwa' : 'Malipo ya nusu yameidhinishwa', record, payment });
  } catch (error) {
    console.error('Mark-paid action failed:', error.message);
    res.status(500).json({ message: 'Imeshindikana kuweka bill imelipwa' });
  }
});

router.delete('/:id', adminMiddleware, async (req, res) => {
  try {
    const deleted = await Record.findByIdAndDelete(req.params.id);
    if (!deleted) return res.status(404).json({ message: 'Rekodi haipo' });
    audit(req, 'record_deleted', deleted._id, { before: recordSnapshot(deleted), after: null });
    res.json({ message: 'Rekodi imefutwa' });
  } catch (error) {
    console.error('Record delete failed:', error.message);
    res.status(500).json({ message: 'Hitilafu ya server' });
  }
});

module.exports = router;
