// Donna for iPhone. Talks only to the private GitHub sync repo, so it works while the laptop is off.
// Reads state.json (written by the laptop) and queues changes as GitHub issues, which the laptop
// applies and interprets when it is next online. Changes show immediately as "pending".
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LS = { get: (k, d) => { try { return JSON.parse(localStorage.getItem('donna.' + k)) ?? d; } catch { return d; } }, set: (k, v) => localStorage.setItem('donna.' + k, JSON.stringify(v)) };

let cfg = LS.get('cfg', { repo: '', token: '' });
let state = LS.get('state', null);
let remoteOps = LS.get('remoteOps', []);   // open issues (sent, not yet applied by the laptop)
let outbox = LS.get('outbox', []);          // not yet sent (offline)
let tab = 'today';

function toast(m) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = m; document.body.appendChild(t); setTimeout(() => t.remove(), 2200); }

async function gh(method, path, body, raw) {
  const r = await fetch(`https://api.github.com/repos/${cfg.repo}${path}`, {
    method, cache: 'no-store',
    headers: { Authorization: 'Bearer ' + cfg.token, Accept: raw ? 'application/vnd.github.raw' : 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`${r.status}`);
  return raw ? r.text() : r.json();
}

async function refresh() {
  if (!cfg.repo || !cfg.token) return render();
  try {
    await flush();
    const [txt, issues] = await Promise.all([gh('GET', '/contents/state.json', null, true), gh('GET', '/issues?state=open&per_page=100')]);
    state = JSON.parse(txt); LS.set('state', state);
    remoteOps = issues.filter((i) => !i.pull_request).flatMap((i) => { try { const j = JSON.parse(i.body); return Array.isArray(j) ? j : [j]; } catch { return [{ op: 'note', text: i.body || i.title }]; } });
    LS.set('remoteOps', remoteOps);
  } catch (e) { toast(navigator.onLine ? 'Sync error ' + e.message : 'Offline — showing saved data'); }
  render();
}

async function flush() {
  while (outbox.length) {
    const op = outbox[0];
    if (op.op === 'image') await gh('PUT', `/contents/inbox/${op.name}`, { message: 'donna: shared image', content: op.data });
    else await gh('POST', '/issues', { title: op.op === 'note' ? 'note' : 'op:' + op.op, body: JSON.stringify(op) });
    if (op.op !== 'image') remoteOps.push(op);
    outbox.shift(); LS.set('outbox', outbox); LS.set('remoteOps', remoteOps);
  }
}

function queue(op) {
  op.at = new Date().toISOString();
  outbox.push(op); LS.set('outbox', outbox);
  render();
  flush().then(render).catch(() => toast('Saved offline — will send when online'));
}

// Apply queued changes on top of the laptop's last state.
function view() {
  const s = state || { tasks: [], events: [], notes: [], classes: [] };
  const tasks = s.tasks.map((t) => ({ ...t }));
  const notes = [...s.notes];
  for (const op of [...remoteOps, ...outbox]) {
    const t = tasks.find((x) => x.id === op.id);
    if (op.op === 'complete' && t) { t.status = 'done'; t.pending = true; }
    if (op.op === 'reopen' && t) { t.status = 'pending'; t.pending = true; }
    if (op.op === 'add_task') tasks.unshift({ id: 'local', title: op.title, status: 'pending', due: op.due || null, pending: true, kind: 'task' });
    if (op.op === 'note') notes.unshift({ text: op.text, created: op.at, pending: true });
    if (op.op === 'image') notes.unshift({ text: 'Photo ' + op.name, created: op.at, pending: true });
  }
  return { ...s, tasks, notes };
}

const until = (d) => { const ms = new Date(d) - Date.now(), a = Math.abs(ms), s = ms < 0 ? '−' : ''; return a < 3600e3 ? s + Math.max(1, Math.round(a / 6e4)) + 'm' : a < 172800e3 ? s + Math.round(a / 3600e3) + 'h' : s + Math.round(a / 864e5) + 'd'; };
const dcls = (d) => { if (!d) return ''; const h = (new Date(d) - Date.now()) / 3600e3; return h < 0 ? 'over' : h < 24 ? 'hot' : h < 72 ? 'warm' : ''; };
const day = (d) => new Date(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const tm = (d) => new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const dayLabel = (d) => { const n = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5); return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : day(d); };
const when = (d) => dayLabel(d) + ' ' + tm(d);

// Same outline icon set and provider marks as the desktop app.
const IC = {
  today: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  tasks: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M3.5 6l1.3 1.3L7 5M3.5 12l1.3 1.3L7 11M3.5 18l1.3 1.3L7 17"/>',
  agenda: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  ai: '<path d="M4 15a8 8 0 1 1 16 0"/><path d="M12 15l4-5"/><circle cx="12" cy="15" r="1.4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  class: '<path d="M2.5 9.5L12 5l9.5 4.5L12 14z"/><path d="M6.5 11.5v4.2c3.2 2.4 7.8 2.4 11 0v-4.2"/>',
  exam: '<path d="M14.5 3.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14.5 3.5V8H19"/><path d="M9 14l2 2 4-4"/>',
  deadline: '<circle cx="12" cy="13" r="7.5"/><path d="M12 9.5V13l2.2 1.6M9 2.8h6"/>',
  branch: '<circle cx="6" cy="5.5" r="2.2"/><circle cx="6" cy="18.5" r="2.2"/><circle cx="18" cy="8" r="2.2"/><path d="M6 7.7v8.6M18 10.2c0 4-4 4.3-8.5 6.2"/>',
  gauge: '<path d="M4 15a8 8 0 1 1 16 0"/><path d="M12 15l4-5"/><circle cx="12" cy="15" r="1.4"/>',
  inbox: '<path d="M3.5 13.5l2.6-7.2A2 2 0 0 1 8 5h8a2 2 0 0 1 1.9 1.3l2.6 7.2V18a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/><path d="M3.5 13.5h4.8l1.2 2.5h5l1.2-2.5h4.8"/>',
  session: '<path d="M12 3.5l1.6 4.4L18 9.5l-4.4 1.6L12 15.5l-1.6-4.4L6 9.5l4.4-1.6z"/>',
  camera: '<path d="M4 8.5a2 2 0 0 1 2-2h2l1.5-2h5l1.5 2h2a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="3.5"/>',
  bell: '<path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/>',
  note: '<path d="M5 4.5h14v10.5l-5 5H5z"/><path d="M14 20v-5h5"/>',
};
const icon = (k) => `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${IC[k] || IC.note}</svg>`;
const MARK = {
  claude: () => `<g stroke="currentColor" stroke-width="2.3" stroke-linecap="round">${[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((a, i) => { const r2 = i % 3 === 0 ? 10 : i % 3 === 1 ? 8.4 : 9.2, c = Math.cos((a - 90) * Math.PI / 180), s = Math.sin((a - 90) * Math.PI / 180); return `<path d="M${(12 + c * 2.6).toFixed(2)} ${(12 + s * 2.6).toFixed(2)}L${(12 + c * r2).toFixed(2)} ${(12 + s * r2).toFixed(2)}"/>`; }).join('')}</g>`,
  codex: () => `<g fill="none" stroke="currentColor" stroke-width="1.75">${[0, 60, 120, 180, 240, 300].map((a) => `<rect x="9.1" y="2.6" width="5.8" height="11" rx="2.9" transform="rotate(${a} 12 12)"/>`).join('')}</g>`,
  google: () => '<path fill="currentColor" d="M12 1.8c.5 5.5 4.7 9.7 10.2 10.2-5.5.5-9.7 4.7-10.2 10.2-.5-5.5-4.7-9.7-10.2-10.2C7.3 11.5 11.5 7.3 12 1.8z"/>',
};
const PROV = { claude: ['Claude', 'var(--claude)'], codex: ['ChatGPT', 'var(--chatgpt)'], google: ['Gemini', 'var(--google)'] };
const mark = (id) => `<svg class="mk" viewBox="0 0 24 24" style="color:${PROV[id]?.[1]}">${MARK[id] ? MARK[id]() : ''}</svg>`;

function taskRow(t) {
  return `<div class="t ${t.status === 'done' ? 'done' : ''} ${dcls(t.due)}" data-id="${esc(t.id)}"><span class="chk" data-toggle="${esc(t.id)}">${icon('check')}</span>
    <div class="ti"><div class="t1">${esc(t.title)}</div><div class="sub">${esc(t.courseName || t.project || '')}${t.provisional ? ' · <span class="amber">not confirmed</span>' : ''}${t.pending ? ' · <span class="amber">syncing</span>' : ''}</div></div>
    ${t.due ? `<span class="due ${dcls(t.due)}">${until(t.due)}</span>` : ''}</div>`;
}
const card = (title, ic, body, n) => `<section class="card"><div class="ch">${icon(ic)}<span>${title}</span>${n != null ? `<span class="n">${n}</span>` : ''}</div>${body}</section>`;

function render() {
  const v = view();
  const seen = state?.laptopSeen ? `Laptop ${until(state.laptopSeen).replace('−', '')} ago` : '';
  $('#st').innerHTML = `${esc(seen)}${outbox.length ? ` · ${outbox.length} unsent` : remoteOps.length ? ` · ${remoteOps.length} waiting` : ''}`;
  $('#nav').innerHTML = [['today', 'Today'], ['tasks', 'Tasks'], ['capture', 'Capture'], ['agenda', 'Agenda'], ['ai', 'AI']].map(([k, l]) => k === 'capture'
    ? `<button class="capb ${tab === k ? 'on' : ''}" data-tab="capture" aria-label="Capture"><span>${icon('plus')}</span></button>`
    : `<button class="${tab === k ? 'on' : ''}" data-tab="${k}">${icon(k)}<span>${l}</span></button>`).join('');
  $('#m').className = '';
  if (!cfg.repo || !cfg.token || tab === 'setup') return setup();
  $('#title').textContent = { today: new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }), tasks: 'Tasks', capture: 'Capture', agenda: 'Agenda', ai: 'AI usage', notes: 'Notes' }[tab] || 'Donna';
  const pend = v.tasks.filter((t) => t.status !== 'done' && t.status !== 'archived');
  const done = v.tasks.filter((t) => t.status === 'done');
  if (tab === 'today') {
    const next = (v.classes || []).find((c) => new Date(c.end) > Date.now());
    const now = next && new Date(next.start) <= Date.now();
    const ex = (v.exams || [])[0];
    $('#m').innerHTML = pushBanner()
      + ((v.brief || []).length ? `<div class="brief">${v.brief.map((b) => `<div class="bi ${b.tone}">${icon(b.icon)}<span>${esc(b.text)}</span></div>`).join('')}</div>` : '')
      + (next ? `<div class="now ${now ? 'live' : ''}">${icon('class')}<div class="ti"><div class="t1">${esc(next.name)}</div><div class="sub">${now ? 'Now, until ' + tm(next.end) : when(next.start)} · ${esc(next.room)}</div></div></div>` : '')
      + card('Focus', 'today', pend.slice(0, 5).map(taskRow).join('') || '<div class="empty">Nothing pending.</div>', pend.length)
      + (ex ? card('Next exam', 'exam', `<div class="ex"><div class="ti"><div class="t1">${esc(ex.courseName)} — ${esc(ex.title)}</div><div class="sub">${when(ex.due)}${ex.provisional ? ' · not confirmed' : ''}</div>${ex.total ? `<div class="meter"><i style="width:${Math.round(ex.done / ex.total * 100)}%"></i></div><div class="sub">${ex.done} of ${ex.total} topics ready · ${esc(ex.basis || '')}</div>` : `<div class="sub">${esc(ex.basis || '')}</div>`}</div><b class="cd">${until(ex.due)}</b></div>`) : '')
      + ((v.projects || []).length ? card('Development', 'branch', v.projects.slice(0, 3).map((p) => `<div class="t"><span class="dot ${p.state}"></span><div class="ti"><div class="t1">${esc(p.name)}</div><div class="sub">${esc(p.leftOff || '')}</div>${p.pending.length ? `<div class="sub amber">${esc(p.pending[0])}</div>` : ''}</div></div>`).join('')) : '')
      + (v.unresolved ? `<p class="hint">${icon('inbox')} ${v.unresolved} ${v.unresolved === 1 ? 'thing needs' : 'things need'} your answer on the laptop.</p>` : '');
    if ($('#pushon')) $('#pushon').onclick = enablePush;
  } else if (tab === 'capture') {
    $('#m').innerHTML = `<div class="capbox"><textarea id="cap" placeholder="Announcement, deadline, idea… Tap the mic on the keyboard to dictate."></textarea>
      <div class="row"><label class="btn sec">${icon('camera')}<input type="file" accept="image/*" id="img" hidden></label><button class="btn" id="save" style="flex:1">Save</button></div></div>
      <p class="hint">Donna reads it on your laptop and files it as a task, a date or a question.</p>
      ${card('Recent notes', 'note', v.notes.slice(0, 12).map((n) => `<div class="note">${esc(n.text)}<small>${n.pending ? 'syncing · ' : n.status === 'processing' ? 'being read · ' : ''}${n.created ? day(n.created) + ' ' + tm(n.created) : ''}</small></div>`).join('') || '<div class="empty">No notes yet.</div>')}
      <p class="hint"><a href="#" id="su">Sync and Siri settings</a></p>`;
    $('#save').onclick = () => { const t = $('#cap').value.trim(); if (!t) return; queue({ op: 'note', text: t }); $('#cap').value = ''; toast('Saved'); };
    $('#img').onchange = (e) => shareImage(e.target.files[0]);
    $('#su').onclick = (e) => { e.preventDefault(); tab = 'setup'; render(); };
  } else if (tab === 'tasks') {
    $('#m').innerHTML = `<div class="add">${icon('plus')}<input id="nt" placeholder="German homework p.45 for Wednesday" enterkeyhint="done"></div>
      ${['now', 'soon', 'later'].map((b) => { const xs = pend.filter((t) => (t.band || 'soon') === b); return xs.length ? card({ now: 'Now', soon: 'Soon', later: 'Later' }[b], b === 'now' ? 'today' : b === 'soon' ? 'deadline' : 'agenda', xs.map(taskRow).join(''), xs.length) : ''; }).join('')}
      ${done.length ? card('Done today', 'check', done.map(taskRow).join(''), done.length) : ''}`;
    $('#nt').onkeydown = (e) => { if (e.key === 'Enter') { const t = e.target.value.trim(); if (!t) return; queue({ op: 'add_task', title: t }); e.target.value = ''; } };
  } else if (tab === 'agenda') {
    const items = [
      ...(v.classes || []).filter((c) => new Date(c.end) > Date.now()).map((c) => ({ when: c.start, t: c.name, s: c.room, k: 'class' })),
      ...pend.filter((t) => t.due).map((t) => ({ when: t.due, t: t.title, s: t.courseName || '', k: ['exam', 'quiz'].includes(t.kind) ? 'exam' : 'deadline' })),
      ...(v.events || []).filter((e) => new Date(e.start) > Date.now()).map((e) => ({ when: e.start, t: e.title, s: '', k: 'event' })),
    ].sort((a, b) => new Date(a.when) - new Date(b.when));
    const days = {}; for (const x of items) (days[dayLabel(x.when)] = days[dayLabel(x.when)] || []).push(x);
    $('#m').innerHTML = Object.entries(days).slice(0, 14).map(([d, xs]) => `<div class="dh">${esc(d)}</div><section class="card">${xs.map((x) => `<div class="ag ${x.k}"><span class="tm">${tm(x.when)}</span><span class="bar"></span><div class="ti"><div class="t1">${esc(x.t)}</div>${x.s ? `<div class="sub">${esc(x.s)}</div>` : ''}</div></div>`).join('')}</section>`).join('') || '<p class="hint">Nothing coming up.</p>';
  } else if (tab === 'ai') {
    $('#m').innerHTML = (v.quotas || []).map((q) => { let g = null; return `<section class="card"><div class="ch prov">${mark(q.id)}<span>${PROV[q.id]?.[0] || esc(q.name)}</span><span class="n">${esc(q.name)}</span></div>${q.windows.map((w) => { const head = w.group && w.group !== g ? `<div class="qg">${esc(w.group)}</div>` : ''; g = w.group || g; const left = q.id === 'google'; return head + `<div class="q" style="--pc:${PROV[q.id]?.[1]}"><div class="qh"><span>${esc(w.label)}</span><b>${left ? 100 - w.used + '% left' : w.used + '%'}</b></div><div class="qb"><i style="width:${Math.min(100, w.used)}%"></i></div>${w.resetsAt ? `<div class="sub">resets in ${until(w.resetsAt)}</div>` : ''}</div>`; }).join('') || '<div class="empty">No reading yet.</div>'}</section>`; }).join('') || '<p class="hint">AI limits appear after the next laptop sync.</p>';
  }
}
// ---- push reminders (iOS 16.4+, only when installed to the Home Screen)
const standalone = () => window.navigator.standalone || matchMedia('(display-mode: standalone)').matches;
function pushBanner() {
  if (!('PushManager' in window) || !standalone() || !state?.vapidPublic) return '';
  if (Notification.permission === 'granted' && LS.get('pushOn', false)) return '';
  if (Notification.permission === 'denied') return '<p class="hint">Notifications are blocked: Settings → Notifications → Donna.</p>';
  return '<div class="row" style="margin:0 0 10px"><button class="btn sec" id="pushon" style="flex:1">' + icon('bell') + ' Turn on reminders</button></div>';
}
async function enablePush() {
  try {
    if ((await Notification.requestPermission()) !== 'granted') return toast('Notifications not allowed');
    const reg = await navigator.serviceWorker.ready;
    const key = Uint8Array.from(atob(state.vapidPublic.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - state.vapidPublic.length % 4) % 4)), (c) => c.charCodeAt(0));
    const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
    queue({ op: 'push_subscribe', sub: sub.toJSON() });
    LS.set('pushOn', true); toast('Reminders enabled — a test arrives when the laptop syncs'); render();
  } catch (e) { toast('Could not enable: ' + e.message); }
}

function setup() {
  $('#title').textContent = 'Setup'; $('#m').className = 'setup';
  const base = location.origin + location.pathname;
  $('#m').innerHTML = `<p class="hint">Donna syncs through your private GitHub repository. Create a fine-grained token limited to that one repository with <b>Contents</b> and <b>Issues</b> read & write (github.com → Settings → Developer settings → Fine-grained tokens). It is stored only on this phone.</p>
    <input id="repo" placeholder="owner/donna-sync" value="${esc(cfg.repo)}" autocapitalize="off" autocorrect="off"><div style="height:8px"></div>
    <input id="tok" placeholder="github_pat_…" value="${esc(cfg.token)}" type="password" autocapitalize="off"><div class="row"><button class="btn" id="sv">Save</button>${cfg.repo ? '<button class="btn sec" id="bk">Back</button>' : ''}</div>
    <div class="h"><span>Siri & Shortcuts</span></div>
    <ol><li>Shortcuts → New shortcut “Donna note”: <b>Dictate Text</b> → <b>Get Contents of URL</b> <code>https://api.github.com/repos/${esc(cfg.repo || 'owner/donna-sync')}/issues</code>, Method POST, Headers <code>Authorization: Bearer &lt;token&gt;</code>, Request Body JSON: <code>title</code> = note, <code>body</code> = Dictated Text.</li>
    <li>Say “Hey Siri, Donna note”. Works with the laptop off.</li>
    <li>Share sheet: enable “Show in Share Sheet” on a copy of the shortcut with <b>Shortcut Input</b> instead of Dictate Text to send links or text. Screenshots: use the camera button in Capture.</li>
    <li>Fallback without a token in Shortcuts: <b>Open URL</b> <code>${esc(base)}?note=[Dictated Text]</code>.</li></ol>
    <p class="hint">Install: Safari → Share → Add to Home Screen.</p>`;
  $('#sv').onclick = () => { cfg = { repo: $('#repo').value.trim(), token: $('#tok').value.trim() }; LS.set('cfg', cfg); tab = 'today'; refresh(); };
  if ($('#bk')) $('#bk').onclick = () => { tab = 'today'; render(); };
}

function shareImage(file) {
  if (!file) return;
  const img = new Image(); const url = URL.createObjectURL(file);
  img.onload = () => {
    const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = img.width * scale; c.height = img.height * scale;
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const data = c.toDataURL('image/jpeg', 0.85).split(',')[1];
    queue({ op: 'image', name: `${Date.now()}.jpg`, data }); toast('Image queued for the laptop');
  };
  img.src = url;
}

document.addEventListener('click', (e) => {
  const tb = e.target.closest('[data-tab]'); if (tb) { tab = tb.dataset.tab; render(); return; }
  const tg = e.target.closest('[data-toggle]');
  if (tg && tg.dataset.toggle !== 'local') { const t = view().tasks.find((x) => x.id === tg.dataset.toggle); queue({ op: t.status === 'done' ? 'reopen' : 'complete', id: t.id }); }
});

// Siri "Open URL" fallback: ?note=… or ?task=…
const qp = new URLSearchParams(location.search);
if (qp.get('note') || qp.get('task')) {
  if (qp.get('note')) queue({ op: 'note', text: qp.get('note') }); else queue({ op: 'add_task', title: qp.get('task') });
  history.replaceState(null, '', location.pathname); toast('Saved');
}
window.addEventListener('online', refresh);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
render(); refresh();
