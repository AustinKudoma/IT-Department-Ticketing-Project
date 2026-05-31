'use strict';
const router = require('express').Router();
const { v4: uuidv4 } = require('uuid');
const { kbArticles, assets, notifications, users, CATEGORIES, DEPARTMENTS, addAuditLog } = require('../data/store');
const { requireAny, requireTech, requireAdmin } = require('../middleware/auth');

// ═══════════════════════════════════════════════════
//  KNOWLEDGE BASE
// ═══════════════════════════════════════════════════
const kbRouter = require('express').Router();

kbRouter.get('/', requireAny, (req, res) => {
  let result = [...kbArticles];
  if (req.query.category) result = result.filter(a => a.category === req.query.category);
  if (req.query.q) { const lq = req.query.q.toLowerCase(); result = result.filter(a => a.title.toLowerCase().includes(lq) || a.body.toLowerCase().includes(lq)); }
  res.json(result.sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt)));
});

kbRouter.get('/:id', requireAny, (req, res) => {
  const a = kbArticles.find(x => x.id === req.params.id);
  if (!a) return res.status(404).json({ error: 'Article not found' });
  res.json(a);
});

kbRouter.post('/', requireTech, (req, res) => {
  const { title, category, body, tags } = req.body;
  if (!title || !body) return res.status(422).json({ error: 'title and body required' });
  const article = { id: uuidv4(), title, category: category || 'General', body, tags: tags || [], authorId: req.user.id, authorName: req.user.name, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  kbArticles.push(article);
  res.status(201).json(article);
});

kbRouter.patch('/:id', requireTech, (req, res) => {
  const a = kbArticles.find(x => x.id === req.params.id);
  if (!a) return res.status(404).json({ error: 'Article not found' });
  ['title','category','body','tags'].forEach(k => { if (req.body[k] !== undefined) a[k] = req.body[k]; });
  a.updatedAt = new Date().toISOString();
  res.json(a);
});

kbRouter.delete('/:id', requireAdmin, (req, res) => {
  const idx = kbArticles.findIndex(x => x.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Article not found' });
  kbArticles.splice(idx, 1);
  res.status(204).send();
});

// ═══════════════════════════════════════════════════
//  ASSETS
// ═══════════════════════════════════════════════════
const assetRouter = require('express').Router();

assetRouter.get('/', requireAny, (req, res) => {
  let result = [...assets];
  if (req.query.department) result = result.filter(a => a.department === req.query.department);
  if (req.query.assignedTo) result = result.filter(a => a.assignedTo === req.query.assignedTo);
  if (req.query.type) result = result.filter(a => a.type === req.query.type);
  res.json(result);
});

assetRouter.post('/', requireAdmin, (req, res) => {
  const { name, type, serial, department, assignedTo } = req.body;
  if (!name || !type) return res.status(422).json({ error: 'name and type required' });
  const asset = {
    id: uuidv4(), name, type, serial: serial || '', department: department || 'IT',
    assignedTo: assignedTo || null,
    assignedName: assignedTo ? (users.find(u => u.id === assignedTo)?.name || null) : null,
    status: 'active', qrCode: `ASSET-${uuidv4().slice(0,8).toUpperCase()}`,
    createdAt: new Date().toISOString()
  };
  assets.push(asset);
  addAuditLog('CREATE_ASSET', req.user.id, null, { assetId: asset.id, name });
  res.status(201).json(asset);
});

assetRouter.patch('/:id', requireAdmin, (req, res) => {
  const a = assets.find(x => x.id === req.params.id);
  if (!a) return res.status(404).json({ error: 'Asset not found' });
  ['name','type','serial','department','status','assignedTo'].forEach(k => { if (req.body[k] !== undefined) a[k] = req.body[k]; });
  if (req.body.assignedTo) a.assignedName = users.find(u => u.id === req.body.assignedTo)?.name || null;
  addAuditLog('UPDATE_ASSET', req.user.id, null, { assetId: a.id });
  res.json(a);
});

assetRouter.delete('/:id', requireAdmin, (req, res) => {
  const idx = assets.findIndex(x => x.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Asset not found' });
  assets.splice(idx, 1);
  res.status(204).send();
});

// ═══════════════════════════════════════════════════
//  NOTIFICATIONS
// ═══════════════════════════════════════════════════
const notifRouter = require('express').Router();

notifRouter.get('/', requireAny, (req, res) => {
  const mine = notifications.filter(n => n.userId === req.user.id).sort((a,b) => new Date(b.createdAt)-new Date(a.createdAt));
  res.json(mine.slice(0, 50));
});

notifRouter.patch('/read-all', requireAny, (req, res) => {
  notifications.filter(n => n.userId === req.user.id).forEach(n => n.read = true);
  res.json({ ok: true });
});

notifRouter.patch('/:id/read', requireAny, (req, res) => {
  const n = notifications.find(x => x.id === req.params.id && x.userId === req.user.id);
  if (!n) return res.status(404).json({ error: 'Not found' });
  n.read = true;
  res.json(n);
});

module.exports = { kbRouter, assetRouter, notifRouter };
