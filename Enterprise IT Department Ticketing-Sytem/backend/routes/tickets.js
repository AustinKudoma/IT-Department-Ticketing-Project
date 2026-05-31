'use strict';
const router  = require('express').Router();
const Joi     = require('joi');
const { v4: uuidv4 } = require('uuid');
const multer  = require('multer');
const path    = require('path');
const fs      = require('fs');

const { tickets, comments, attachments, users, notifications,
        CATEGORIES, PRIORITIES, STATUSES, addAuditLog, addNotification, getSLADeadlines } = require('../data/store');
const { requireAuth, requireAny, requireTech, requireAdmin } = require('../middleware/auth');
const { sendTicketNotification } = require('../utils/email');
const logger = require('../utils/logger');

// ── Multer for file uploads ──────────────────────────────────────────────────
const uploadDir = path.join(__dirname, '..', 'uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (_, __, cb) => cb(null, uploadDir),
  filename   : (_, file, cb) => cb(null, `${uuidv4()}${path.extname(file.originalname)}`)
});
const upload = multer({
  storage,
  limits: { fileSize: (parseInt(process.env.UPLOAD_MAX_MB) || 10) * 1024 * 1024 },
  fileFilter: (_, file, cb) => {
    const allowed = /jpeg|jpg|png|gif|pdf|txt|log|docx|xlsx|zip/;
    cb(null, allowed.test(path.extname(file.originalname).toLowerCase()));
  }
});

function validate(schema) {
  return (req, res, next) => {
    const { error, value } = schema.validate(req.body, { abortEarly: false });
    if (error) return res.status(422).json({ error: 'Validation failed', details: error.details.map(d => d.message) });
    req.body = value; next();
  };
}

// ── Auto-assign: pick technician with fewest open tickets in same dept ────────
function autoAssign(department, category) {
  const techs = users.filter(u => (u.role === 'technician' || u.role === 'admin') && u.status === 'active');
  if (!techs.length) return null;
  const preferred = techs.filter(u => u.department === department);
  const pool = preferred.length ? preferred : techs;
  const withLoad = pool.map(u => ({
    ...u,
    load: tickets.filter(t => t.assignedTo === u.id && !['Resolved','Closed'].includes(t.status)).length
  }));
  withLoad.sort((a, b) => a.load - b.load);
  return withLoad[0].id;
}

// ── Escalation check (called on ticket fetch / cron-like check) ───────────────
function checkEscalation(ticket) {
  if (['Resolved','Closed'].includes(ticket.status)) return;
  const now = Date.now();
  if (!ticket.escalated && ticket.sla?.resolutionDeadline && now > new Date(ticket.sla.resolutionDeadline).getTime()) {
    ticket.escalated = true;
    ticket.escalatedAt = new Date().toISOString();
    // Notify all admins
    users.filter(u => u.role === 'admin').forEach(admin => {
      addNotification(admin.id, 'escalation', `Ticket #${ticket.shortId} (${ticket.title}) has breached SLA and needs attention.`);
    });
    addAuditLog('ESCALATED', null, ticket.id, { reason: 'SLA_BREACH' });
    logger.warn(`[SLA] Ticket ${ticket.shortId} escalated — SLA breached`);
  }
}

// ── Notify helpers ────────────────────────────────────────────────────────────
async function notifyAssignee(ticket, assignee) {
  if (!assignee) return;
  addNotification(assignee.id, 'assigned', `You have been assigned ticket #${ticket.shortId}: ${ticket.title}`);
  await sendTicketNotification(assignee.email, assignee.name,
    `Ticket Assigned: #${ticket.shortId}`,
    `<p style="color:#94a3b8">You have been assigned a new ticket:</p><div style="background:#1c2130;padding:16px;border-radius:8px;margin:12px 0"><b>${ticket.title}</b><br><span style="color:#64748b">Priority: ${ticket.priority} | Category: ${ticket.category}</span></div>`
  );
}

async function notifySubmitter(ticket, submitter, message) {
  if (!submitter) return;
  addNotification(submitter.id, 'update', message);
  await sendTicketNotification(submitter.email, submitter.name,
    `Ticket Update: #${ticket.shortId}`,
    `<p style="color:#94a3b8">${message}</p>`
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// ROUTES
// ─────────────────────────────────────────────────────────────────────────────

// GET /api/tickets
router.get('/', requireAny, (req, res) => {
  let result = [...tickets];

  // Role-based filtering: regular users only see their own
  if (req.user.role === 'user') result = result.filter(t => t.submittedBy === req.user.id);

  // Query filters
  const { status, priority, category, department, assignedTo, q, page = 1, limit = 25 } = req.query;
  if (status)     result = result.filter(t => t.status     === status);
  if (priority)   result = result.filter(t => t.priority   === priority);
  if (category)   result = result.filter(t => t.category   === category);
  if (department) result = result.filter(t => t.department === department);
  if (assignedTo) result = result.filter(t => t.assignedTo === assignedTo);
  if (q) {
    const lq = q.toLowerCase();
    result = result.filter(t => t.title.toLowerCase().includes(lq) || t.description.toLowerCase().includes(lq) || t.shortId.toLowerCase().includes(lq));
  }

  result.forEach(checkEscalation);
  result.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  const total = result.length;
  const start = (Number(page)-1) * Number(limit);
  const items = result.slice(start, start + Number(limit)).map(t => enrichTicket(t));

  res.json({ total, page: Number(page), limit: Number(limit), items });
});

// GET /api/tickets/stats
router.get('/stats', requireAny, (req, res) => {
  let src = req.user.role === 'user' ? tickets.filter(t => t.submittedBy === req.user.id) : [...tickets];
  if (req.user.role === 'technician') src = tickets.filter(t => t.assignedTo === req.user.id);

  const byStatus = {}, byPriority = {}, byCategory = {}, byDept = {};
  let resolvedTotal = 0, resolvedTimeTotal = 0;

  src.forEach(t => {
    byStatus[t.status]     = (byStatus[t.status]     || 0) + 1;
    byPriority[t.priority] = (byPriority[t.priority] || 0) + 1;
    byCategory[t.category] = (byCategory[t.category] || 0) + 1;
    byDept[t.department]   = (byDept[t.department]   || 0) + 1;
    if (t.status === 'Resolved' && t.resolvedAt) {
      resolvedTotal++;
      resolvedTimeTotal += new Date(t.resolvedAt) - new Date(t.createdAt);
    }
  });

  const avgResolutionHours = resolvedTotal ? Math.round(resolvedTimeTotal / resolvedTotal / 3600000 * 10) / 10 : null;
  const slaBreached = src.filter(t => t.escalated).length;

  res.json({ total: src.length, byStatus, byPriority, byCategory, byDept, avgResolutionHours, slaBreached, resolvedTotal });
});

// GET /api/tickets/:id
router.get('/:id', requireAny, (req, res) => {
  const t = tickets.find(x => x.id === req.params.id || x.shortId === req.params.id);
  if (!t) return res.status(404).json({ error: 'Ticket not found' });
  if (req.user.role === 'user' && t.submittedBy !== req.user.id) return res.status(403).json({ error: 'Forbidden' });
  checkEscalation(t);
  const tix = enrichTicket(t);
  // Comments — users only see public ones
  tix.comments = comments.filter(c => c.ticketId === t.id && (req.user.role !== 'user' || !c.isInternal))
    .map(c => ({ ...c, author: userName(c.authorId) }));
  tix.attachments = attachments.filter(a => a.ticketId === t.id);
  tix.activity = buildActivity(t.id);
  res.json(tix);
});

// POST /api/tickets — users + tech + admin
router.post('/', requireAny, validate(Joi.object({
  title       : Joi.string().min(3).max(200).required(),
  description : Joi.string().min(10).max(10000).required(),
  category    : Joi.string().valid(...CATEGORIES).required(),
  priority    : Joi.string().valid(...PRIORITIES).default('Medium'),
  department  : Joi.string().required()
})), async (req, res) => {
  const shortId = 'TKT-' + String(tickets.length + 1).padStart(4, '0');
  const sla = getSLADeadlines(req.body.priority, new Date().toISOString());
  const assignedTo = autoAssign(req.body.department, req.body.category);

  const ticket = {
    id          : uuidv4(),
    shortId,
    ...req.body,
    status      : assignedTo ? 'Assigned' : 'Open',
    submittedBy : req.user.id,
    assignedTo,
    sla,
    escalated   : false,
    escalatedAt : null,
    resolvedAt  : null,
    closedAt    : null,
    rating      : null,
    ratingNote  : null,
    createdAt   : new Date().toISOString(),
    updatedAt   : new Date().toISOString()
  };

  tickets.push(ticket);
  addAuditLog('CREATE_TICKET', req.user.id, ticket.id, { shortId, priority: ticket.priority });

  if (assignedTo) {
    const assignee = users.find(u => u.id === assignedTo);
    await notifyAssignee(ticket, assignee);
    addAuditLog('AUTO_ASSIGNED', req.user.id, ticket.id, { assigneeName: assignee?.name });
  }

  res.status(201).json(enrichTicket(ticket));
});

// PATCH /api/tickets/:id
router.patch('/:id', requireAny, async (req, res) => {
  const t = tickets.find(x => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: 'Ticket not found' });

  // Users can only update their own, and only limited fields
  if (req.user.role === 'user') {
    if (t.submittedBy !== req.user.id) return res.status(403).json({ error: 'Forbidden' });
    const allowed = ['title', 'description', 'priority'];
    Object.keys(req.body).forEach(k => { if (allowed.includes(k)) t[k] = req.body[k]; });
  } else {
    const { status, assignedTo, priority, title, description } = req.body;
    if (title)       t.title       = title;
    if (description) t.description = description;
    if (priority)    t.priority    = priority;

    if (status && status !== t.status) {
      const prev = t.status;
      t.status = status;
      if (status === 'Resolved') t.resolvedAt = new Date().toISOString();
      if (status === 'Closed')   t.closedAt   = new Date().toISOString();
      addAuditLog('STATUS_CHANGE', req.user.id, t.id, { from: prev, to: status });
      const submitter = users.find(u => u.id === t.submittedBy);
      await notifySubmitter(t, submitter, `Your ticket #${t.shortId} status changed from <b>${prev}</b> to <b>${status}</b>.`);
    }

    if (assignedTo !== undefined && assignedTo !== t.assignedTo) {
      t.assignedTo = assignedTo;
      t.status = assignedTo ? 'Assigned' : 'Open';
      addAuditLog('REASSIGNED', req.user.id, t.id, { to: assignedTo });
      if (assignedTo) {
        const assignee = users.find(u => u.id === assignedTo);
        await notifyAssignee(t, assignee);
      }
    }
  }

  t.updatedAt = new Date().toISOString();
  res.json(enrichTicket(t));
});

// DELETE /api/tickets/:id — admin only
router.delete('/:id', requireAdmin, (req, res) => {
  const idx = tickets.findIndex(x => x.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Ticket not found' });
  addAuditLog('DELETE_TICKET', req.user.id, tickets[idx].id, { shortId: tickets[idx].shortId });
  tickets.splice(idx, 1);
  res.status(204).send();
});

// POST /api/tickets/:id/comments
router.post('/:id/comments', requireAny, (req, res) => {
  const t = tickets.find(x => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: 'Ticket not found' });
  if (req.user.role === 'user' && t.submittedBy !== req.user.id) return res.status(403).json({ error: 'Forbidden' });

  const isInternal = req.user.role !== 'user' && req.body.isInternal === true;
  const comment = {
    id: uuidv4(), ticketId: t.id, authorId: req.user.id,
    body: req.body.body || req.body.message || '',
    isInternal, createdAt: new Date().toISOString()
  };
  if (!comment.body) return res.status(422).json({ error: 'Comment body required' });
  comments.push(comment);
  t.updatedAt = new Date().toISOString();
  addAuditLog('ADD_COMMENT', req.user.id, t.id, { isInternal });
  res.status(201).json({ ...comment, author: userName(req.user.id) });
});

// POST /api/tickets/:id/attachments
router.post('/:id/attachments', requireAny, upload.single('file'), (req, res) => {
  const t = tickets.find(x => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: 'Ticket not found' });
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  const att = {
    id: uuidv4(), ticketId: t.id, filename: req.file.filename,
    originalName: req.file.originalname, mimetype: req.file.mimetype,
    size: req.file.size, uploadedBy: req.user.id, uploadedAt: new Date().toISOString()
  };
  attachments.push(att);
  addAuditLog('UPLOAD_ATTACHMENT', req.user.id, t.id, { filename: att.originalName });
  res.status(201).json(att);
});

// POST /api/tickets/:id/rate
router.post('/:id/rate', requireAny, (req, res) => {
  const t = tickets.find(x => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: 'Ticket not found' });
  if (t.submittedBy !== req.user.id) return res.status(403).json({ error: 'Only the submitter can rate' });
  if (!['Resolved','Closed'].includes(t.status)) return res.status(400).json({ error: 'Ticket must be resolved first' });
  const rating = Number(req.body.rating);
  if (rating < 1 || rating > 5) return res.status(422).json({ error: 'Rating must be 1-5' });
  t.rating = rating;
  t.ratingNote = req.body.note || '';
  addAuditLog('RATED', req.user.id, t.id, { rating });
  res.json({ rating: t.rating, note: t.ratingNote });
});

// ── Helpers ──────────────────────────────────────────────────────────────────
function userName(id) {
  const u = users.find(x => x.id === id);
  return u ? u.name : 'Unknown';
}

function enrichTicket(t) {
  return {
    ...t,
    submitterName : userName(t.submittedBy),
    assigneeName  : t.assignedTo ? userName(t.assignedTo) : null,
    slaBreached   : t.sla?.resolutionDeadline ? Date.now() > new Date(t.sla.resolutionDeadline).getTime() && !['Resolved','Closed'].includes(t.status) : false,
    slaResponseBreached: t.sla?.responseDeadline ? Date.now() > new Date(t.sla.responseDeadline).getTime() : false
  };
}

function buildActivity(ticketId) {
  const { auditLogs } = require('../data/store');
  return auditLogs.filter(l => l.ticketId === ticketId)
    .map(l => ({ ...l, userName: userName(l.userId) }))
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
}

module.exports = router;
