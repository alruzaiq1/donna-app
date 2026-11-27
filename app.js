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
let tab = 'capture', dueFilter = 'all';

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
    if (op.op === 'image') notes.unshift({ text: '📷 ' + op.name, created: op.at, pending: true });
  }
  return { ...s, tasks, notes };
}

const until = (d) => { const ms = new Date(d) - Date.now(), a = Math.abs(ms), s = ms < 0 ? '−' : ''; return a < 3600e3 ? s + Math.max(1, Math.round(a / 6e4)) + 'm' : a < 172800e3 ? s + Math.round(a / 3600e3) + 'h' : s + Math.round(a / 864e5) + 'd'; };
const dcls = (d) => { if (!d) return ''; const h = (new Date(d) - Date.now()) / 3600e3; return h < 0 ? 'over' : h < 24 ? 'hot' : ''; };
const day = (d) => new Date(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const tm = (d) => new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

function taskRow(t) {
  return `<div class="t ${t.status === 'done' ? 'done' : ''}" data-id="${esc(t.id)}"><span class="chk" data-toggle="${esc(t.id)}"></span>
    <div class="ti">${esc(t.title)}${t.provisional ? ' <span class="pending">provisional</span>' : ''}<div class="sub">${esc(t.courseName || t.project || '')}${t.pending ? ' <span class="pending">pending sync</span>' : ''}</div></div>
    ${t.due ? `<span class="due ${dcls(t.due)}">${until(t.due)}</span>` : ''}</div>`;
}

function render() {
  const v = view();
  const seen = state?.laptopSeen ? `laptop ${until(state.laptopSeen).replace('−', '')} ago` : '';
  $('#st').innerHTML = `${seen}${outbox.length ? `<br>${outbox.length} unsent` : remoteOps.length ? `<br>${remoteOps.length} waiting for laptop` : ''}`;
  $('#nav').innerHTML = [['capture', '＋', 'Capture'], ['tasks', '☰', 'Tasks'], ['due', '◷', 'Deadlines'], ['notes', '✎', 'Notes']].map(([k, i, l]) => `<button class="${tab === k ? 'on' : ''}" data-tab="${k}"><b>${i}</b>${l}</button>`).join('');
  if (!cfg.repo || !cfg.token || tab === 'setup') return setup();
  $('#title').textContent = { capture: 'Capture', tasks: 'Tasks', due: 'Deadlines', notes: 'Notes' }[tab];
  const pend = v.tasks.filter((t) => t.status !== 'done' && t.status !== 'archived');
  const done = v.tasks.filter((t) => t.status === 'done');
  if (tab === 'capture') {
    const next = (v.classes || []).find((c) => new Date(c.end) > Date.now());
    $('#m').innerHTML = pushBanner() + `<textarea id="cap" placeholder="Announcement, deadline, idea… (tap the mic on the keyboard to dictate)"></textarea>
      <div class="row"><button class="btn" id="save" style="flex:1">Save note</button><label class="btn sec" style="width:auto">📷<input type="file" accept="image/*" id="img" hidden></label></div>
      <p class="hint">Donna interprets notes on the laptop (local AI) and turns them into tasks, deadlines or questions.</p>
      ${next ? `<div class="h"><span>Next class</span><span>${until(next.start)}</span></div><div class="card"><div class="t"><div class="ti">${esc(next.name)}<div class="sub">${day(next.start)} ${tm(next.start)}–${tm(next.end)} · ${esc(next.room)}</div></div></div></div>` : ''}
      <div class="h"><span>Top priorities</span><span>${pend.length}</span></div><div class="card">${pend.slice(0, 5).map(taskRow).join('') || '<div class="note">Nothing pending.</div>'}</div>`;
    if ($('#pushon')) $('#pushon').onclick = enablePush;
    $('#save').onclick = () => { const t = $('#cap').value.trim(); if (!t) return; queue({ op: 'note', text: t }); $('#cap').value = ''; toast('Saved'); };
    $('#img').onchange = (e) => shareImage(e.target.files[0]);
  } else if (tab === 'tasks') {
    $('#m').innerHTML = `<div class="row" style="margin:0 0 6px"><input id="nt" placeholder="New task — “German homework p.45 for Wednesday”"><button class="btn" id="add">Add</button></div>
      ${['now', 'soon', 'later'].map((b) => { const xs = pend.filter((t) => (t.band || 'soon') === b); return xs.length ? `<div class="h"><span>${{ now: 'Now', soon: 'Soon', later: 'Later' }[b]}</span><span>${xs.length}</span></div><div class="card">${xs.map(taskRow).join('')}</div>` : ''; }).join('')}
      ${pend.some((t) => !t.band) ? `<div class="card">${pend.filter((t) => !t.band).map(taskRow).join('')}</div>` : ''}
      ${done.length ? `<div class="h"><span>Done today</span><span>${done.length}</span></div><div class="card">${done.map(taskRow).join('')}</div>` : ''}`;
    $('#add').onclick = () => { const t = $('#nt').value.trim(); if (!t) return; queue({ op: 'add_task', title: t }); $('#nt').value = ''; };
  } else if (tab === 'due') {
    const items = [...pend.filter((t) => t.due).map((t) => ({ ...t, when: t.due })), ...(v.events || []).map((e) => ({ ...e, when: e.start, ev: true }))]
      .filter((x) => dueFilter === 'all' || (x.course || '') === dueFilter).sort((a, b) => new Date(a.when) - new Date(b.when));
    const courses = [...new Set(items.map((x) => x.course).filter(Boolean))];
    let last = '';
    $('#m').innerHTML = `<div class="seg"><button class="${dueFilter === 'all' ? 'on' : ''}" data-f="all">All</button>${courses.map((c) => `<button class="${dueFilter === c ? 'on' : ''}" data-f="${esc(c)}">${esc((v.courses || []).find((x) => x.code === c)?.name || c)}</button>`).join('')}</div>` +
      (items.map((x) => { const d = day(x.when); const h = d !== last ? `${last ? '</div>' : ''}<div class="h"><span>${d}</span></div><div class="card">` : ''; last = d; return h + (x.ev ? `<div class="t"><div class="ti">${esc(x.title)}<div class="sub">${tm(x.when)}</div></div></div>` : taskRow(x)); }).join('') + (items.length ? '</div>' : '<p class="hint">No deadlines.</p>'));
  } else if (tab === 'notes') {
    $('#m').innerHTML = `<div class="card">${v.notes.map((n) => `<div class="note">${esc(n.text)}<small>${n.pending ? 'pending sync · ' : n.status === 'processing' ? 'being interpreted · ' : ''}${n.created ? day(n.created) + ' ' + tm(n.created) : ''}</small></div>`).join('') || '<div class="note">No notes.</div>'}</div>
      <p class="hint"><a href="#" id="su" style="color:var(--text2)">Sync settings & Siri setup</a></p>`;
    $('#su').onclick = (e) => { e.preventDefault(); tab = 'setup'; render(); };
  }
}

// ---- push reminders (iOS 16.4+, only when installed to the Home Screen)
const standalone = () => window.navigator.standalone || matchMedia('(display-mode: standalone)').matches;
function pushBanner() {
  if (!('PushManager' in window) || !standalone() || !state?.vapidPublic) return '';
  if (Notification.permission === 'granted' && LS.get('pushOn', false)) return '';
  if (Notification.permission === 'denied') return '<p class="hint">Notifications are blocked: Settings → Notifications → Donna.</p>';
  return '<div class="row" style="margin:0 0 10px"><button class="btn sec" id="pushon" style="flex:1">🔔 Enable reminders on this iPhone</button></div>';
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
  $('#title').textContent = 'Setup';
  const base = location.origin + location.pathname;
  $('#m').innerHTML = `<p class="hint">Donna syncs through your private GitHub repository. Create a fine-grained token limited to that one repository with <b>Contents</b> and <b>Issues</b> read & write (github.com → Settings → Developer settings → Fine-grained tokens). It is stored only on this phone.</p>
    <input id="repo" placeholder="owner/donna-sync" value="${esc(cfg.repo)}" autocapitalize="off" autocorrect="off"><div style="height:8px"></div>
    <input id="tok" placeholder="github_pat_…" value="${esc(cfg.token)}" type="password" autocapitalize="off"><div class="row"><button class="btn" id="sv">Save</button>${cfg.repo ? '<button class="btn sec" id="bk">Back</button>' : ''}</div>
    <div class="h"><span>Siri & Shortcuts</span></div>
    <ol><li>Shortcuts → New shortcut “Donna note”: <b>Dictate Text</b> → <b>Get Contents of URL</b> <code>https://api.github.com/repos/${esc(cfg.repo || 'owner/donna-sync')}/issues</code>, Method POST, Headers <code>Authorization: Bearer &lt;token&gt;</code>, Request Body JSON: <code>title</code> = note, <code>body</code> = Dictated Text.</li>
    <li>Say “Hey Siri, Donna note”. Works with the laptop off.</li>
    <li>Share sheet: enable “Show in Share Sheet” on a copy of the shortcut with <b>Shortcut Input</b> instead of Dictate Text to send links or text. Screenshots: use the 📷 button in Capture.</li>
    <li>Fallback without a token in Shortcuts: <b>Open URL</b> <code>${esc(base)}?note=[Dictated Text]</code>.</li></ol>
    <p class="hint">Install: Safari → Share → Add to Home Screen.</p>`;
  $('#sv').onclick = () => { cfg = { repo: $('#repo').value.trim(), token: $('#tok').value.trim() }; LS.set('cfg', cfg); tab = 'capture'; refresh(); };
  if ($('#bk')) $('#bk').onclick = () => { tab = 'capture'; render(); };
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
  const f = e.target.closest('[data-f]'); if (f) { dueFilter = f.dataset.f; render(); return; }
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
