'use strict';
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const Joi    = require('joi');
const { v4: uuidv4 } = require('uuid');
const { users, tickets, auditLogs, DEPARTMENTS, ROLES, addAuditLog } = require('../data/store');
const { requireAdmin, requireAny } = require('../middleware/auth');

function validate(schema) {
  return (req, res, next) => {
    const { error, value } = schema.validate(req.body, { abortEarly: false });
    if (error) return res.status(422).json({ error: 'Validation failed', details: error.details.map(d => d.message) });
    req.body = value; next();
  };
}

const safeUser = u => ({ id: u.id, name: u.name, email: u.email, role: u.role, department: u.department, workerId: u.workerId, status: u.status, twoFAEnabled: u.twoFAEnabled, createdAt: u.createdAt, lastLogin: u.lastLogin });

// GET /api/users/me
router.get('/me', requireAny, (req, res) => res.json(safeUser(req.user)));

// GET /api/users — admin only
router.get('/', requireAdmin, (req, res) => {
  let result = users.map(safeUser);
  if (req.query.role)       result = result.filter(u => u.role === req.query.role);
  if (req.query.department) result = result.filter(u => u.department === req.query.department);
  if (req.query.status)     result = result.filter(u => u.status === req.query.status);
  res.json(result);
});

// POST /api/users — admin creates user
router.post('/', requireAdmin, validate(Joi.object({
  name       : Joi.string().min(2).max(100).required(),
  email      : Joi.string().email().required(),
  password   : Joi.string().min(8).required(),
  role       : Joi.string().valid(...ROLES).required(),
  department : Joi.string().valid(...DEPARTMENTS).required(),
  workerId   : Joi.string().min(2).max(30).required()
})), async (req, res) => {
  if (users.find(u => u.email === req.body.email))    return res.status(409).json({ error: 'Email already exists' });
  if (users.find(u => u.workerId === req.body.workerId)) return res.status(409).json({ error: 'Worker ID already exists' });
  const hash = await bcrypt.hash(req.body.password, 12);
  const user = { id: uuidv4(), ...req.body, passwordHash: hash, status: 'active', twoFAEnabled: false, otpSecret: null, otpExpiry: null, createdAt: new Date().toISOString(), lastLogin: null };
  delete user.password;
  users.push(user);
  addAuditLog('CREATE_USER', req.user.id, null, { targetUserId: user.id });
  res.status(201).json(safeUser(user));
});

// PATCH /api/users/:id — admin updates user
router.patch('/:id', requireAdmin, (req, res) => {
  const user = users.find(u => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  const allowed = ['name', 'role', 'department', 'status'];
  allowed.forEach(k => { if (req.body[k] !== undefined) user[k] = req.body[k]; });
  addAuditLog('UPDATE_USER', req.user.id, null, { targetUserId: user.id });
  res.json(safeUser(user));
});

// DELETE /api/users/:id
router.delete('/:id', requireAdmin, (req, res) => {
  const idx = users.findIndex(u => u.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'User not found' });
  if (users[idx].role === 'admin') return res.status(403).json({ error: 'Cannot delete admin accounts' });
  addAuditLog('DELETE_USER', req.user.id, null, { targetUserId: req.params.id });
  users.splice(idx, 1);
  res.status(204).send();
});

// GET /api/users/technicians — for assignment dropdowns
router.get('/technicians/list', requireAny, (req, res) => {
  const techs = users.filter(u => (u.role === 'technician' || u.role === 'admin') && u.status === 'active')
    .map(u => ({ id: u.id, name: u.name, department: u.department, workerId: u.workerId,
      assignedCount: tickets.filter(t => t.assignedTo === u.id && !['Resolved','Closed'].includes(t.status)).length
    }));
  res.json(techs);
});

// GET /api/users/audit-logs
router.get('/audit-logs', requireAdmin, (req, res) => {
  let logs = [...auditLogs].reverse();
  if (req.query.userId) logs = logs.filter(l => l.userId === req.query.userId);
  res.json(logs.slice(0, 200));
});

module.exports = router;
