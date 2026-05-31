'use strict';
const router  = require('express').Router();
const bcrypt  = require('bcryptjs');
const Joi     = require('joi');
const { v4: uuidv4 } = require('uuid');
const rateLimit = require('express-rate-limit');
const { users, addAuditLog, addNotification } = require('../data/store');
const { signToken } = require('../middleware/auth');
const { sendOTP, sendPasswordReset } = require('../utils/email');
const logger  = require('../utils/logger');

const otpLimiter = rateLimit({ windowMs: 15*60*1000, max: 10 });

// In-memory OTP + reset token stores
const otpStore   = {}; // workerId/email -> { code, expires, attempts }
const resetStore = {}; // token -> { userId, expires }

function validate(schema) {
  return (req, res, next) => {
    const { error, value } = schema.validate(req.body, { abortEarly: false });
    if (error) return res.status(422).json({ error: 'Validation failed', details: error.details.map(d => d.message) });
    req.body = value;
    next();
  };
}

// ── Step 1: identify (email + password) → if 2FA enabled send OTP, else token
router.post('/login', validate(Joi.object({
  email    : Joi.string().email().required(),
  password : Joi.string().required()
})), async (req, res) => {
  const user = users.find(u => u.email === req.body.email);
  if (!user) return res.status(401).json({ error: 'Invalid email or password' });
  if (user.status !== 'active') return res.status(403).json({ error: 'Account is inactive. Contact admin.' });

  const match = await bcrypt.compare(req.body.password, user.passwordHash);
  if (!match) return res.status(401).json({ error: 'Invalid email or password' });

  user.lastLogin = new Date().toISOString();

  if (user.twoFAEnabled) {
    const otp = String(Math.floor(100000 + Math.random() * 900000));
    otpStore[user.id] = { code: otp, expires: Date.now() + 10*60*1000, attempts: 0 };
    await sendOTP(user.email, otp, user.name);
    logger.info(`[AUTH] OTP issued for ${user.email}: ${otp}`);
    return res.json({ requires2FA: true, userId: user.id, message: 'OTP sent to your email.' });
  }

  addAuditLog('LOGIN', user.id, null, { email: user.email });
  const token = signToken({ id: user.id, role: user.role });
  res.json({ token, user: { id: user.id, name: user.name, email: user.email, role: user.role, department: user.department, workerId: user.workerId } });
});

// ── Step 2: verify OTP (if 2FA enabled)
router.post('/verify-otp', otpLimiter, validate(Joi.object({
  userId : Joi.string().required(),
  otp    : Joi.string().length(6).required()
})), (req, res) => {
  const { userId, otp } = req.body;
  const record = otpStore[userId];
  if (!record) return res.status(400).json({ error: 'No OTP pending for this user' });
  if (Date.now() > record.expires) { delete otpStore[userId]; return res.status(400).json({ error: 'OTP expired. Please log in again.' }); }
  record.attempts++;
  if (record.attempts > 5) { delete otpStore[userId]; return res.status(429).json({ error: 'Too many attempts. Log in again.' }); }
  if (record.code !== otp) return res.status(400).json({ error: `Incorrect code. ${5-record.attempts} attempts left.` });
  delete otpStore[userId];
  const user = users.find(u => u.id === userId);
  addAuditLog('LOGIN_2FA', user.id, null);
  const token = signToken({ id: user.id, role: user.role });
  res.json({ token, user: { id: user.id, name: user.name, email: user.email, role: user.role, department: user.department, workerId: user.workerId } });
});

// ── Forgot password
router.post('/forgot-password', otpLimiter, validate(Joi.object({ email: Joi.string().email().required() })), async (req, res) => {
  const user = users.find(u => u.email === req.body.email);
  // Always respond OK to prevent email enumeration
  if (user) {
    const token = uuidv4();
    resetStore[token] = { userId: user.id, expires: Date.now() + 60*60*1000 };
    const link = `${process.env.RESET_URL || 'http://localhost:5500/reset.html'}?token=${token}`;
    await sendPasswordReset(user.email, user.name, link);
    logger.info(`[AUTH] Password reset link for ${user.email}: ${link}`);
  }
  res.json({ message: 'If that email exists, a reset link has been sent.' });
});

// ── Reset password
router.post('/reset-password', validate(Joi.object({
  token    : Joi.string().required(),
  password : Joi.string().min(8).required()
})), async (req, res) => {
  const record = resetStore[req.body.token];
  if (!record || Date.now() > record.expires) return res.status(400).json({ error: 'Reset link is invalid or expired.' });
  const user = users.find(u => u.id === record.userId);
  if (!user) return res.status(404).json({ error: 'User not found' });
  user.passwordHash = await bcrypt.hash(req.body.password, 12);
  delete resetStore[req.body.token];
  addAuditLog('PASSWORD_RESET', user.id, null);
  res.json({ message: 'Password reset successfully. You can now log in.' });
});

// ── Toggle 2FA
router.post('/toggle-2fa', require('../middleware/auth').requireAuth, (req, res) => {
  req.user.twoFAEnabled = !req.user.twoFAEnabled;
  addAuditLog('TOGGLE_2FA', req.user.id, null, { enabled: req.user.twoFAEnabled });
  res.json({ twoFAEnabled: req.user.twoFAEnabled });
});

// ── Change password
router.post('/change-password', require('../middleware/auth').requireAuth, validate(Joi.object({
  currentPassword : Joi.string().required(),
  newPassword     : Joi.string().min(8).required()
})), async (req, res) => {
  const match = await bcrypt.compare(req.body.currentPassword, req.user.passwordHash);
  if (!match) return res.status(400).json({ error: 'Current password is incorrect' });
  req.user.passwordHash = await bcrypt.hash(req.body.newPassword, 12);
  addAuditLog('CHANGE_PASSWORD', req.user.id, null);
  res.json({ message: 'Password changed successfully' });
});

module.exports = router;
