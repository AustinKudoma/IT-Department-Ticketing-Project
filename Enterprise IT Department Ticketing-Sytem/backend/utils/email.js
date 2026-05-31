'use strict';
const nodemailer = require('nodemailer');
const logger = require('./logger');

let transporter = null;

function getTransporter() {
  if (!transporter && process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD) {
    transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD }
    });
  }
  return transporter;
}

const BRAND = `<div style="font-family:Calibri,sans-serif;margin-top:24px;padding-top:16px;border-top:1px solid #252b3b;font-size:11px;color:#64748b">HelpDesk Enterprise · Built by Austin Kudoma</div>`;

async function sendMail({ to, subject, html }) {
  const t = getTransporter();
  if (!t) {
    logger.warn(`[EMAIL] Not configured. Would send to ${to}: ${subject}`);
    return false;
  }
  try {
    await t.sendMail({ from: `"HelpDesk Enterprise" <${process.env.GMAIL_USER}>`, to, subject, html: html + BRAND });
    logger.info(`[EMAIL] Sent to ${to}: ${subject}`);
    return true;
  } catch (err) {
    logger.error(`[EMAIL] Failed: ${err.message}`);
    return false;
  }
}

const wrap = (body) => `<div style="font-family:Calibri,sans-serif;max-width:520px;margin:auto;background:#0d0f12;color:#e2e8f0;padding:32px;border-radius:12px">${body}</div>`;

async function sendOTP(email, otp, name) {
  return sendMail({
    to: email, subject: 'Your HelpDesk Login Code',
    html: wrap(`<h2 style="color:#60a5fa">HelpDesk Enterprise</h2><p style="color:#94a3b8">Hi ${name},</p><p style="color:#94a3b8">Your one-time login code:</p><div style="font-size:42px;font-weight:700;letter-spacing:12px;text-align:center;padding:24px;background:#1c2130;border-radius:8px;margin:20px 0;color:#fff">${otp}</div><p style="color:#64748b;font-size:13px">Expires in <b style="color:#94a3b8">10 minutes</b>. Do not share this code.</p>`)
  });
}

async function sendPasswordReset(email, name, resetLink) {
  return sendMail({
    to: email, subject: 'Reset Your HelpDesk Password',
    html: wrap(`<h2 style="color:#60a5fa">Password Reset</h2><p style="color:#94a3b8">Hi ${name}, you requested a password reset.</p><a href="${resetLink}" style="display:inline-block;margin:20px 0;padding:12px 24px;background:#3b82f6;color:#fff;border-radius:8px;text-decoration:none;font-weight:600">Reset Password</a><p style="color:#64748b;font-size:12px">Link expires in 1 hour. Ignore if you didn't request this.</p>`)
  });
}

async function sendTicketNotification(email, name, subject, body) {
  return sendMail({ to: email, subject, html: wrap(`<h2 style="color:#60a5fa">Ticket Update</h2><p style="color:#94a3b8">Hi ${name},</p>${body}`) });
}

module.exports = { sendOTP, sendPasswordReset, sendTicketNotification };
