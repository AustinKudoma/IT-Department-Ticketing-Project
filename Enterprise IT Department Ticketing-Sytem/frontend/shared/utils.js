// ─── Config ───────────────────────────────────────────────────────────────────
const API = 'http://localhost:3000/api';

// ─── State ────────────────────────────────────────────────────────────────────
let _token = null;
let _user  = null;

function setSession(token, user) { _token = token; _user = user; sessionStorage.setItem('hd_token', token); sessionStorage.setItem('hd_user', JSON.stringify(user)); }
function loadSession() { _token = sessionStorage.getItem('hd_token'); try { _user = JSON.parse(sessionStorage.getItem('hd_user')); } catch { _user = null; } }
function clearSession() { _token = null; _user = null; sessionStorage.clear(); }
function getToken() { return _token; }
function getUser() { return _user; }

// ─── API calls ────────────────────────────────────────────────────────────────
async function apiFetch(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (_token) headers['Authorization'] = 'Bearer ' + _token;
  const res = await fetch(API + path, { ...opts, headers });
  if (res.status === 401) { clearSession(); window.location.href = '../login.html'; return null; }
  return res;
}

async function apiGet(path) {
  const res = await apiFetch(path);
  if (!res) return null;
  return res.ok ? res.json() : null;
}

async function apiPost(path, body) {
  const res = await apiFetch(path, { method: 'POST', body: JSON.stringify(body) });
  return res;
}

async function apiPatch(path, body) {
  const res = await apiFetch(path, { method: 'PATCH', body: JSON.stringify(body) });
  return res;
}

async function apiDelete(path) {
  const res = await apiFetch(path, { method: 'DELETE' });
  return res;
}

// ─── OTP input helpers ────────────────────────────────────────────────────────
function otpInput(el, idx) {
  el.value = el.value.replace(/\D/g, '');
  if (el.value) {
    const digits = el.closest('.otp-row').querySelectorAll('.otp-digit');
    if (idx < digits.length - 1) digits[idx + 1].focus();
  }
}
function otpKey(e, idx) {
  if (e.key === 'Backspace') {
    const digits = e.target.closest('.otp-row').querySelectorAll('.otp-digit');
    if (!digits[idx].value && idx > 0) digits[idx - 1].focus();
  }
}
function getOTPValue(container) {
  return [...(container || document).querySelectorAll('.otp-digit')].map(d => d.value).join('');
}
function clearOTP(container) {
  (container || document).querySelectorAll('.otp-digit').forEach(d => d.value = '');
}

// ─── OTP countdown ────────────────────────────────────────────────────────────
let _timerInterval = null;
function startCountdown(elId, seconds = 600, onExpire) {
  clearInterval(_timerInterval);
  const el = document.getElementById(elId);
  _timerInterval = setInterval(() => {
    seconds--;
    if (seconds <= 0) { clearInterval(_timerInterval); if (el) el.textContent = 'Expired'; if (onExpire) onExpire(); return; }
    if (el) el.textContent = `${String(Math.floor(seconds/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`;
  }, 1000);
}

// ─── Toast ────────────────────────────────────────────────────────────────────
function toast(msg, type = 'success') {
  let container = document.getElementById('toasts');
  if (!container) { container = document.createElement('div'); container.id = 'toasts'; container.className = 'toast-container'; document.body.appendChild(container); }
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `<span>${type==='success'?'✓':type==='info'?'ℹ':'✕'}</span><span>${esc(msg)}</span>`;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

// ─── HTML escape ──────────────────────────────────────────────────────────────
function esc(s) { return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

// ─── Time helpers ─────────────────────────────────────────────────────────────
function timeAgo(iso) {
  if (!iso) return '—';
  const m = Math.floor((Date.now() - new Date(iso)) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return m + 'm ago';
  const h = Math.floor(m / 60);
  if (h < 24) return h + 'h ago';
  return Math.floor(h / 24) + 'd ago';
}
function fmtDate(iso) { if (!iso) return '—'; return new Date(iso).toLocaleString(); }
function slaPercent(deadline, created) {
  const now = Date.now(), start = new Date(created).getTime(), end = new Date(deadline).getTime();
  return Math.min(100, Math.max(0, Math.round((now - start) / (end - start) * 100)));
}
function slaColor(pct) { return pct < 60 ? 'var(--success)' : pct < 85 ? 'var(--warn)' : 'var(--danger)'; }

// ─── Pill renderer ────────────────────────────────────────────────────────────
function pill(text, cls) { return `<span class="pill ${cls||'p-'+text.replace(' ','-')}">${esc(text)}</span>`; }
function statusPill(s)   { return pill(s); }
function priorityPill(p) { return pill(p); }
function typePill(t)     { return pill(t, 'p-type'); }

// ─── Show/hide steps ──────────────────────────────────────────────────────────
function showStep(id, container) {
  (container || document).querySelectorAll('.auth-step').forEach(s => s.classList.remove('active'));
  const el = document.getElementById(id);
  if (el) el.classList.add('active');
}

// ─── Socket.IO loader ─────────────────────────────────────────────────────────
let _socket = null;
function connectSocket() {
  if (!_token || _socket) return;
  _socket = io('http://localhost:3000', { auth: { token: _token } });
  _socket.on('connect', () => console.log('[WS] Connected'));
  _socket.on('disconnect', () => console.log('[WS] Disconnected'));
  return _socket;
}
function getSocket() { return _socket; }
