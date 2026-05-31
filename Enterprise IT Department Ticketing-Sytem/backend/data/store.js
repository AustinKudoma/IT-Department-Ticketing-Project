'use strict';
const { v4: uuidv4 } = require('uuid');
const bcrypt = require('bcryptjs');

// ─── SLA rules by priority ─────────────────────────────────────────────────
const SLA_RULES = {
  Critical : { responseMinutes: 15,  resolutionMinutes: 240  },
  High     : { responseMinutes: 60,  resolutionMinutes: 480  },
  Medium   : { responseMinutes: 240, resolutionMinutes: 1440 },
  Low      : { responseMinutes: 480, resolutionMinutes: 2880 }
};

const DEPARTMENTS = ['IT', 'HR', 'Finance', 'Operations', 'Security'];
const CATEGORIES  = ['Hardware', 'Software', 'Network', 'Accounts', 'Security'];
const PRIORITIES  = ['Low', 'Medium', 'High', 'Critical'];
const STATUSES    = ['Open', 'Assigned', 'In Progress', 'Pending', 'Resolved', 'Closed', 'Reopened'];
const ROLES       = ['user', 'technician', 'admin'];

// ─── In-memory collections ────────────────────────────────────────────────
let users       = [];
let tickets     = [];
let comments    = [];   // { id, ticketId, authorId, body, isInternal, createdAt }
let attachments = [];   // { id, ticketId, filename, originalName, mimetype, size, uploadedBy, uploadedAt }
let auditLogs   = [];   // { id, action, userId, ticketId, meta, createdAt }
let notifications = []; // { id, userId, type, message, read, createdAt }
let kbArticles  = [];   // { id, title, category, body, tags, authorId, createdAt }
let assets      = [];   // { id, name, type, serial, assignedTo, department, status }
let chatMessages = [];  // { id, ticketId, senderId, body, createdAt }

// ─── Seed default admin ────────────────────────────────────────────────────
async function seedAdmin() {
  const adminEmail = process.env.ADMIN_EMAIL || 'admin@company.com';
  if (users.find(u => u.email === adminEmail)) return;
  const hash = await bcrypt.hash(process.env.ADMIN_PASSWORD || 'Admin@123', 12);
  users.push({
    id           : uuidv4(),
    name         : process.env.ADMIN_NAME || 'System Administrator',
    email        : adminEmail,
    passwordHash : hash,
    role         : 'admin',
    department   : 'IT',
    workerId     : 'ADMIN-001',
    status       : 'active',
    twoFAEnabled : false,
    otpSecret    : null,
    otpExpiry    : null,
    createdAt    : new Date().toISOString(),
    lastLogin    : null
  });

  // Seed a technician
  const techHash = await bcrypt.hash('Tech@123', 12);
  users.push({
    id: uuidv4(), name: 'Jane Smith', email: 'tech@company.com',
    passwordHash: techHash, role: 'technician', department: 'IT',
    workerId: 'TECH-001', status: 'active', twoFAEnabled: false,
    otpSecret: null, otpExpiry: null, createdAt: new Date().toISOString(), lastLogin: null
  });

  // Seed a regular user
  const userHash = await bcrypt.hash('User@123', 12);
  users.push({
    id: uuidv4(), name: 'Bob Jones', email: 'user@company.com',
    passwordHash: userHash, role: 'user', department: 'Finance',
    workerId: 'EMP-001', status: 'active', twoFAEnabled: false,
    otpSecret: null, otpExpiry: null, createdAt: new Date().toISOString(), lastLogin: null
  });

  console.log('[DB] Seeded: admin@company.com / Admin@123, tech@company.com / Tech@123, user@company.com / User@123');
}

function addAuditLog(action, userId, ticketId, meta = {}) {
  auditLogs.push({ id: uuidv4(), action, userId, ticketId: ticketId || null, meta, createdAt: new Date().toISOString() });
}

function addNotification(userId, type, message) {
  notifications.push({ id: uuidv4(), userId, type, message, read: false, createdAt: new Date().toISOString() });
}

function getSLADeadlines(priority, createdAt) {
  const rule = SLA_RULES[priority] || SLA_RULES.Medium;
  const base = new Date(createdAt).getTime();
  return {
    responseDeadline   : new Date(base + rule.responseMinutes   * 60000).toISOString(),
    resolutionDeadline : new Date(base + rule.resolutionMinutes * 60000).toISOString()
  };
}

module.exports = {
  users, tickets, comments, attachments, auditLogs, notifications, kbArticles, assets, chatMessages,
  SLA_RULES, DEPARTMENTS, CATEGORIES, PRIORITIES, STATUSES, ROLES,
  seedAdmin, addAuditLog, addNotification, getSLADeadlines
};
