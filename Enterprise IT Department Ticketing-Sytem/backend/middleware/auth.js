'use strict';
const jwt = require('jsonwebtoken');
const { users } = require('../data/store');

const JWT_SECRET = () => process.env.JWT_SECRET || 'dev-secret';

function signToken(payload, expiresIn = '8h') {
  return jwt.sign(payload, JWT_SECRET(), { expiresIn });
}

function requireAuth(req, res, next) {
  const auth = req.headers.authorization;
  if (!auth?.startsWith('Bearer ')) return res.status(401).json({ error: 'Unauthorised' });
  try {
    const payload = jwt.verify(auth.slice(7), JWT_SECRET());
    const user = users.find(u => u.id === payload.id && u.status === 'active');
    if (!user) return res.status(401).json({ error: 'User not found or inactive' });
    req.user = user;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Unauthorised' });
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'Forbidden — insufficient role' });
    next();
  };
}

// Convenience combiners
const requireAdmin      = [requireAuth, requireRole('admin')];
const requireTech       = [requireAuth, requireRole('admin', 'technician')];
const requireAny        = [requireAuth];

module.exports = { signToken, requireAuth, requireRole, requireAdmin, requireTech, requireAny };
