'use strict';
const router = require('express').Router();
const { requireAny } = require('../middleware/auth');
const { kbArticles, tickets } = require('../data/store');
const logger = require('../utils/logger');

const ANTHROPIC_KEY = () => process.env.ANTHROPIC_API_KEY;

async function callClaude(systemPrompt, userMessage, maxTokens = 800) {
  const key = ANTHROPIC_KEY();
  if (!key || key.startsWith('sk-ant-your')) {
    return null; // AI not configured
  }
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify({
      model: 'claude-sonnet-4-20250514',
      max_tokens: maxTokens,
      system: systemPrompt,
      messages: [{ role: 'user', content: userMessage }]
    })
  });
  if (!res.ok) { logger.error('[AI] API error: ' + res.status); return null; }
  const data = await res.json();
  return data.content?.[0]?.text || null;
}

// POST /api/ai/categorize
// Given title + description, suggest category, priority, and a short summary
router.post('/categorize', requireAny, async (req, res) => {
  const { title, description } = req.body;
  if (!title || !description) return res.status(422).json({ error: 'title and description required' });

  const system = `You are an IT help desk classifier. Given a ticket title and description, respond ONLY with a JSON object (no markdown) with these exact keys:
{
  "category": one of ["Hardware","Software","Network","Accounts","Security"],
  "priority": one of ["Low","Medium","High","Critical"],
  "summary": a one-sentence plain-English summary of the issue (max 120 chars),
  "confidence": a number 0-100
}`;

  const text = await callClaude(system, `Title: ${title}\nDescription: ${description}`);

  if (!text) {
    // Fallback heuristic
    const lower = (title + description).toLowerCase();
    let category = 'Software';
    if (lower.includes('printer') || lower.includes('monitor') || lower.includes('keyboard') || lower.includes('hardware')) category = 'Hardware';
    else if (lower.includes('network') || lower.includes('wifi') || lower.includes('internet') || lower.includes('vpn')) category = 'Network';
    else if (lower.includes('password') || lower.includes('login') || lower.includes('account') || lower.includes('access')) category = 'Accounts';
    else if (lower.includes('virus') || lower.includes('malware') || lower.includes('security') || lower.includes('hack')) category = 'Security';
    let priority = 'Medium';
    if (lower.includes('urgent') || lower.includes('critical') || lower.includes('down') || lower.includes('not working')) priority = 'High';
    return res.json({ category, priority, summary: title.slice(0,120), confidence: 60, source: 'heuristic' });
  }

  try {
    const clean = text.replace(/```json|```/g, '').trim();
    const parsed = JSON.parse(clean);
    res.json({ ...parsed, source: 'ai' });
  } catch {
    res.json({ category: 'Software', priority: 'Medium', summary: title.slice(0,120), confidence: 50, source: 'fallback' });
  }
});

// POST /api/ai/suggest
// Given ticket details, suggest solutions from KB or generate suggestions
router.post('/suggest', requireAny, async (req, res) => {
  const { title, description, category } = req.body;
  if (!title) return res.status(422).json({ error: 'title required' });

  // First try to find relevant KB articles
  const lower = (title + ' ' + description).toLowerCase();
  const kbMatches = kbArticles.filter(a =>
    lower.split(' ').some(word => word.length > 3 && (a.title.toLowerCase().includes(word) || a.body.toLowerCase().includes(word)))
  ).slice(0, 3);

  const system = `You are an expert IT support engineer. Given a help desk ticket, provide 3 concise troubleshooting steps the user can try before escalating. Be practical and specific. Respond ONLY with a JSON array of objects: [{"step": "step title", "detail": "what to do"}]. No markdown, no preamble.`;

  const text = await callClaude(system, `Ticket: ${title}\nDescription: ${description}\nCategory: ${category || 'Software'}`);

  let suggestions = [];
  if (text) {
    try {
      const clean = text.replace(/```json|```/g, '').trim();
      suggestions = JSON.parse(clean);
    } catch { suggestions = []; }
  }

  if (!suggestions.length) {
    suggestions = [
      { step: 'Restart the device', detail: 'Turn off the device completely, wait 30 seconds, then turn it back on.' },
      { step: 'Check connections', detail: 'Ensure all cables and power connections are secure.' },
      { step: 'Check for updates', detail: 'Make sure your software and OS are up to date.' }
    ];
  }

  res.json({ suggestions, kbArticles: kbMatches.map(a => ({ id: a.id, title: a.title, category: a.category })) });
});

// POST /api/ai/chat — chatbot assistant
router.post('/chat', requireAny, async (req, res) => {
  const { message, history } = req.body;
  if (!message) return res.status(422).json({ error: 'message required' });

  const system = `You are an enterprise IT help desk assistant. You help employees troubleshoot technical issues, explain how to submit tickets, and provide quick solutions. Be concise, friendly, and professional. If you cannot solve an issue, guide the user to create a support ticket. Do not make up information.`;

  const messages = [
    ...(history || []).slice(-6).map(m => ({ role: m.role, content: m.content })),
    { role: 'user', content: message }
  ];

  const key = ANTHROPIC_KEY();
  if (!key || key.startsWith('sk-ant-your')) {
    // Simple fallback chatbot
    const lower = message.toLowerCase();
    let reply = "I'm here to help! Please describe your issue and I'll do my best to assist, or you can create a support ticket.";
    if (lower.includes('password')) reply = "For password issues, click 'Forgot Password' on the login screen. You'll receive a reset email. If the issue persists, contact your admin.";
    else if (lower.includes('slow') || lower.includes('performance')) reply = "Try restarting your device first. Close unused applications and check if other devices on the same network are affected.";
    else if (lower.includes('internet') || lower.includes('wifi')) reply = "Check your Wi-Fi connection is enabled. Try disconnecting and reconnecting. If the issue continues, create a Network ticket and our team will assist.";
    else if (lower.includes('ticket')) reply = "To create a ticket, click '+ New Ticket' in the menu. Fill in the title, description, category and priority. Our team will respond based on SLA timelines.";
    return res.json({ reply, source: 'fallback' });
  }

  const apiRes = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: 'claude-sonnet-4-20250514', max_tokens: 400, system, messages })
  });

  if (!apiRes.ok) return res.json({ reply: "I'm having trouble connecting. Please create a support ticket and our team will help you.", source: 'error' });
  const data = await apiRes.json();
  res.json({ reply: data.content?.[0]?.text || "I couldn't process that. Please try again.", source: 'ai' });
});

module.exports = router;
