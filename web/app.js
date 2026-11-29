const $ = (id) => document.getElementById(id);
// ?token=… on first open: keep it, then drop it from the address bar.
{
  const u = new URL(location.href);
  const t = u.searchParams.get('token');
  if (t) { localStorage.setItem('bl_token', t); u.searchParams.delete('token'); history.replaceState({}, '', u); }
}
let bots = [];
let harnesses = [];
let current = null;
let busy = false;

const authHeaders = () => {
  const t = localStorage.getItem('bl_token');
  return t ? { Authorization: `Bearer ${t}` } : {};
};

const api = async (url, opts = {}) => {
  const r = await fetch(url, {
    ...opts,
    headers: { Accept: 'application/json', ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...authHeaders(), ...(opts.headers || {}) },
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || `request failed (${r.status})`);
  return body;
};

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

/** A bot's portrait: the one picked in settings, else a steady default from its id. */
const PORTRAITS = 35;
function avatarSrc(b) {
  const n = b?.avatar?.startsWith('preset:') ? Number(b.avatar.slice(7)) : [...(b?.id || 'x')].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % PORTRAITS;
  return `/portraits/${n}.webp`;
}

let workspace = localStorage.getItem('bl_ws') || 'All';
function drawWorkspaces() {
  const names = [...new Set(bots.map((b) => b.workspace || 'General'))].sort();
  if (workspace !== 'All' && !names.includes(workspace)) workspace = 'All';
  $('ws-filter').innerHTML = ['All', ...names].map((n) => `<option${n === workspace ? ' selected' : ''}>${esc(n)}</option>`).join('');
}
$('ws-filter').onchange = (e) => { workspace = e.target.value; localStorage.setItem('bl_ws', workspace); drawBots(); };

function drawBots() {
  const ul = $('bots');
  ul.innerHTML = '';
  drawWorkspaces();
  for (const b of bots.filter((x) => workspace === 'All' || (x.workspace || 'General') === workspace)) {
    const li = el('li', b.id === current?.id ? 'on' : '');
    const img = el('img', 'avatar xs');
    img.src = avatarSrc(b);
    img.alt = '';
    const who = el('span', 'who');
    who.append(el('span', 'name', b.name));
    if (b.label) who.append(el('span', 'label small muted', b.label));
    li.append(img, who);
    const x = el('button', 'ghost small', '×');
    x.title = 'Delete bot';
    x.onclick = async (e) => {
      e.stopPropagation();
      if (!confirm(`Delete ${b.name}? Its transcript goes with it.`)) return;
      await api(`/api/bots/${b.id}`, { method: 'DELETE' });
      if (current?.id === b.id) { current = null; $('log').innerHTML = ''; $('say').hidden = true; setHead(); drawEngine(); }
      await loadBots();
    };
    li.append(x);
    li.onclick = () => open(b);
    ul.append(li);
  }
  $('harnesses').textContent = harnesses.length
    ? harnesses.map((h) => `${h.name}${h.installed ? '' : ' (not installed)'}`).join(' · ')
    : '';
}


// ---- setup: try it offline, then add a key when you have one ----

async function loadSetup() {
  const s = await api('/api/setup');
  $('data-dir').textContent = s.dataDir;
  const box = $('providers');
  box.innerHTML = '';
  let group = '';
  const sorted = [...s.providers].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'subscription' ? -1 : 1));
  for (const p of sorted) {
    if (p.kind !== group) {
      group = p.kind;
      box.append(el('div', 'provider-group', group === 'subscription' ? 'Subscription (OAuth) · use a plan you already pay for' : 'API keys · pay per token'));
    }
    const row = el('div', 'provider');
    const left = el('div');
    left.append(el('strong', '', p.label));
    left.append(el('span', 'small muted', p.set ? `saved · ${p.masked}` : p.hint));
    row.append(left);
    if (p.set) {
      const rm = el('button', 'ghost small', 'Remove');
      rm.onclick = async () => {
        await api(`/api/keys/${p.name}`, { method: 'DELETE' });
        await loadSetup();
        await refreshHarnesses();
      };
      row.append(rm);
    } else {
      const form = el('form', 'key-form');
      const input = el('input');
      input.type = 'password';
      input.placeholder = `${p.name}`;
      input.autocomplete = 'off';
      const save = el('button', 'small', 'Save');
      form.append(input, save);
      form.onsubmit = async (e) => {
        e.preventDefault();
        if (!input.value.trim()) return;
        try {
          await api('/api/keys', { method: 'POST', body: JSON.stringify({ name: p.name, value: input.value.trim() }) });
          await loadSetup();
          await refreshHarnesses();
        } catch (err) {
          input.value = '';
          input.placeholder = err.message;
        }
      };
      row.append(form);
    }
    box.append(row);
  }
  const any = s.providers.some((p) => p.set);
  $('demo-line').textContent = any
    ? 'A key is saved. The demo bot keeps working, and so do harnesses that use it.'
    : 'No key saved yet: that is fine for a look around.';
  return s;
}

function openSetup() {
  $('setup').showModal();
  loadSetup().catch(() => {});
}

$('setup-open').onclick = openSetup;

$('demo-start').onclick = async () => {
  $('demo-start').disabled = true;
  try {
    const bot = (
      await api('/api/bots', { method: 'POST', body: JSON.stringify({ name: 'Demo', harness: 'demo' }) })
    ).bot;
    $('setup').close();
    await loadBots();
    open(bot);
  } catch (e) {
    $('demo-line').textContent = e.message;
  } finally {
    $('demo-start').disabled = false;
  }
};

async function refreshHarnesses() {
  harnesses = (await api('/api/harnesses')).harnesses;
  modelCache.clear();
  drawBots();
  drawMakeForm();
  drawEngine();
}

async function loadBots() {
  bots = (await api('/api/bots')).bots;
  drawBots();
}

function addRow(role, kind, text) {
  const n = el('div', `msg ${kind === 'tool' ? 'tool' : role === 'user' ? 'user' : 'bot'}`, text);
  $('log').append(n);
  $('log').scrollTop = $('log').scrollHeight;
  return n;
}

async function open(bot) {
  current = bot;
  drawBots();
  setHead();
  drawEngine();
  $('say').hidden = false;
  $('log').innerHTML = '';
  const { rows } = await api(`/api/bots/${bot.id}/rows`);
  for (const r of rows) addRow(r.role, r.kind, r.text);
  $('input').focus();
  pollApprovals();
}

async function pollApprovals() {
  if (!current) return;
  try {
    const { approvals } = await api(`/api/bots/${current.id}/approvals`);
    for (const a of approvals) showApproval(a);
  } catch { /* the bot was deleted */ }
}

function showApproval(a) {
  if (document.querySelector(`[data-approval="${a.id}"]`)) return;
  const box = el('div', 'approval');
  box.dataset.approval = a.id;
  box.append(el('strong', '', 'Needs your approval'));
  box.append(el('span', 'small', a.title));
  const row = el('div', 'row');
  const answer = async (decision) => {
    await api(`/api/approvals/${a.id}`, { method: 'POST', body: JSON.stringify({ decision }) });
    box.remove();
  };
  const allow = el('button', '', 'Allow');
  allow.onclick = () => answer('allow');
  const always = el('button', 'ghost', 'Always');
  always.onclick = () => answer('always');
  const deny = el('button', 'ghost', 'Deny');
  deny.onclick = () => answer('deny');
  row.append(allow, always, deny);
  box.append(row);
  $('log').append(box);
  $('log').scrollTop = $('log').scrollHeight;
}

async function send(text) {
  if (!current || busy || !text.trim()) return;
  busy = true;
  $('send').disabled = true;
  addRow('user', 'message', text);
  const live = el('div', 'msg bot', '');
  $('log').append(live);
  const timer = setInterval(pollApprovals, 1500);
  try {
    const r = await fetch(`/api/bots/${current.id}/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...authHeaders() },
      body: JSON.stringify({ input: text }),
    });
    if (!r.ok || !r.body) {
      const b = await r.json().catch(() => ({}));
      throw new Error(b.error || `turn failed (${r.status})`);
    }
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let cut;
      while ((cut = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, cut);
        buf = buf.slice(cut + 2);
        const line = chunk.split('\n').find((l) => l.startsWith('data: '));
        if (!line) continue;
        const ev = JSON.parse(line.slice(6));
        if (ev.type === 'delta') live.textContent += ev.text;
        else if (ev.type === 'tool') {
          addRow('assistant', 'tool', ev.text);
          $('log').append(live);
        } else if (ev.type === 'error') live.textContent += `\n[${ev.error}]`;
        $('log').scrollTop = $('log').scrollHeight;
      }
    }
  } catch (e) {
    live.textContent += `\n[${e.message}]`;
  } finally {
    clearInterval(timer);
    busy = false;
    $('send').disabled = false;
  }
}

$('say').onsubmit = (e) => {
  e.preventDefault();
  const text = $('input').value;
  $('input').value = '';
  send(text);
};
$('input').onkeydown = (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    $('say').requestSubmit();
  }
};

// ---- right panel: the open bot's engine, and a new-bot form ----

const modelCache = new Map();
async function modelsFor(id) {
  if (id === 'demo') return { models: [], current: null };
  if (!modelCache.has(id)) {
    const p = api(`/api/harnesses/${id}/models`);
    modelCache.set(id, p);
    p.catch(() => modelCache.delete(id));
  }
  return modelCache.get(id);
}

const harnessDef = (id) => harnesses.find((h) => h.id === id);
const harnessOptions = (selected) =>
  harnesses
    .map((h) => `<option value="${h.id}"${h.id === selected ? ' selected' : ''}${h.installed || h.id === selected ? '' : ' disabled'}>${h.name}${h.installed ? '' : ' (not installed)'}</option>`)
    .join('');
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** Fill a model <select> for a harness; returns the line that goes under it. */
async function fillModels(select, harness, selected) {
  const def = harnessDef(harness);
  if (harness === 'demo') {
    select.innerHTML = '<option value="">Canned replies</option>';
    select.disabled = true;
    return 'No model: offline demo, nothing is charged';
  }
  select.disabled = true;
  select.innerHTML = '<option>Loading…</option>';
  try {
    const { models, current } = await modelsFor(harness);
    const list = selected && !models.some((m) => m.value === selected) ? [{ value: selected, name: selected }, ...models] : models;
    select.innerHTML =
      // Show the default by its name: some harnesses (DeepSeek) use structured ids like ["route","model"].
      `<option value="">${current ? `Default (${esc(models.find((m) => m.value === current)?.name ?? current)})` : 'Harness default'}</option>` +
      list.map((m) => `<option value="${esc(m.value)}"${m.value === selected ? ' selected' : ''}>${esc(m.name)}</option>`).join('');
    select.disabled = false;
    return `${models.length} model${models.length === 1 ? '' : 's'} on ${def?.name ?? harness} (${def?.subscription ?? 'its own sign-in'})`;
  } catch (e) {
    select.innerHTML = '<option value="">Harness default</option>';
    return e.message;
  }
}

async function drawEngine() {
  drawBridge();
  const box = $('engine');
  $('engine-bot').textContent = current ? current.name : '';
  if (!current) {
    box.innerHTML = '<p class="small muted">Pick a bot to see its harness and model.</p>';
    return;
  }
  const bot = current;
  box.innerHTML = `
    <div class="setting"><span>Harness</span><select id="eng-harness">${harnessOptions(bot.harness)}</select></div>
    <div class="conn small muted" id="eng-sub"></div>
    <div class="setting"><span>Model</span><select id="eng-model"></select></div>
    <div class="conn small muted" id="eng-conn"></div>
    <div id="eng-auth" class="eng-auth"></div>
    <div class="actions"><button type="button" class="ghost small" id="eng-test">Test</button><span class="small muted" id="eng-note"></span></div>
    <div class="status small" id="eng-status"></div>`;
  const def = harnessDef(bot.harness);
  $('eng-sub').textContent = def ? `Runs on: ${def.subscription}` : `Unknown harness ${bot.harness}`;
  const ok = bot.harness === 'demo' || def?.installed;
  $('eng-status').innerHTML = `<span class="dot ${ok ? 'ok' : 'bad'}"></span>${esc(def?.name ?? bot.harness)} · ${esc(bot.id)} · ${ok ? 'ready' : 'not installed'}`;
  drawAuth(); // first: sign-in is what to fix when the model list will not load
  const line = await fillModels($('eng-model'), bot.harness, bot.model);
  if (current?.id !== bot.id) return;
  $('eng-conn').textContent = line;

  $('eng-harness').onchange = (e) => patchBot({ harness: e.target.value }, 'Harness changed · new conversation');
  $('eng-model').onchange = (e) => patchBot({ model: e.target.value || null }, 'Model saved · next turn uses it');
  $('eng-test').onclick = async () => {
    const note = $('eng-note');
    if (current.harness === 'demo') { note.textContent = 'Demo is always ready'; return; }
    note.textContent = 'Testing…';
    modelCache.delete(current.harness);
    try {
      const { models } = await modelsFor(current.harness);
      note.textContent = `OK · ${models.length} models listed`;
    } catch (err) {
      note.textContent = err.message;
    }
  };
}

async function patchBot(change, done) {
  if (!current) return;
  try {
    const { bot } = await api(`/api/bots/${current.id}`, { method: 'PATCH', body: JSON.stringify(change) });
    bots = bots.map((b) => (b.id === bot.id ? bot : b));
    current = bot;
    setHead();
    drawBots();
    await drawEngine();
    $('eng-note').textContent = done;
  } catch (e) {
    $('eng-note').textContent = e.message;
  }
}

async function drawBridge() {
  const box = $('bridge');
  let b;
  try {
    b = await api(`/api/bridge${current ? `?bot=${current.id}` : ''}`);
  } catch (e) {
    box.innerHTML = `<p class="small muted">${esc(e.message)}</p>`;
    return;
  }
  const on = (ok, yes, no) => `<span class="dot ${ok ? 'ok' : 'bad'}"></span>${ok ? yes : no}`;
  const jobs = (b.jobs || [])
    .map((j) => `<div class="job"><span class="pill ${j.status}">${esc(j.status)}</span> ${esc(j.title)}${j.end_reason ? `<div class="small muted">${esc(j.end_reason)}</div>` : ''}</div>`)
    .join('');
  const pending = b.outbox?.pending ?? 0;
  const dead = b.outbox?.dead ?? 0;
  box.innerHTML = `
    <div class="status small">${on(b.listener, `Listening on ${esc(b.listener)}`, 'Listener off (set GROK_BRIDGE_PORT)')}</div>
    <div class="status small">${on(b.keySet, 'Bridge key set', 'No bridge key (GROK_INTEGRATION_KEY_SHA256)')}</div>
    <div class="status small">${on(b.callbacks, 'Replies delivered to Grok Bot', 'Replies held in outbox (GROK_CALLBACK_ENABLED=1 to send)')}</div>
    ${current ? `<div class="status small">${on(b.allowed, 'Grok Bot may send this bot work', 'Not on GROK_INTEGRATION_BOT_IDS')}</div>` : ''}
    <div class="conn small muted">Outbox: ${pending} waiting${dead ? ` · ${dead} dead` : ''}</div>
    ${jobs ? `<div class="jobs">${jobs}</div>` : current ? '<div class="small muted">No jobs from Grok Bot yet.</div>' : ''}
    ${current ? `<form class="send-grok" id="send-grok"><input id="grok-note" maxlength="400" placeholder="Note to Grok Bot…" autocomplete="off" /><button class="ghost small" type="submit">Send</button></form><div class="small muted" id="grok-note-line"></div>` : ''}`;
  if (current) {
    $('send-grok').onsubmit = async (e) => {
      e.preventDefault();
      const text = $('grok-note').value.trim();
      if (!text) return;
      try {
        const r = await api(`/api/bots/${current.id}/send-to-grok`, { method: 'POST', body: JSON.stringify({ text }) });
        $('grok-note').value = '';
        addRow('assistant', 'tool', `send_to_grok_bot · ${text.slice(0, 80)}`);
        await drawBridge();
        $('grok-note-line').textContent = r.delivering ? 'Queued for delivery' : 'Queued; held until callbacks are enabled';
      } catch (err) {
        $('grok-note-line').textContent = err.message;
      }
    };
  }
}
// Refresh job status, but never while a note is being typed: a redraw would wipe it.
setInterval(() => {
  const note = $('grok-note');
  if (document.hidden || (note && (document.activeElement === note || note.value))) return;
  drawBridge().catch(() => {});
}, 5000);

function setHead() {
  $('head').textContent = current ? `${current.name}${current.label ? ` · ${current.label}` : ''} · ${harnessDef(current.harness)?.name ?? current.harness}${current.model ? ` · ${current.model}` : ''}` : 'Pick a bot';
  $('head-avatar').hidden = !current;
  $('open-settings').hidden = !current;
  if (current) $('head-avatar').src = avatarSrc(current);
}

function drawMakeForm() {
  const sel = $('harness-select');
  const keep = sel.value;
  sel.innerHTML = harnessOptions(keep && harnessDef(keep)?.installed ? keep : harnesses.find((h) => h.installed)?.id);
  sel.onchange();
}

$('harness-select').onchange = async () => {
  const id = $('harness-select').value;
  $('make-conn').textContent = await fillModels($('model-select'), id, null);
};

$('add').onclick = () => $('make-name').focus();

$('make-form').onsubmit = async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  try {
    const bot = (
      await api('/api/bots', {
        method: 'POST',
        body: JSON.stringify({ name: f.get('name'), harness: f.get('harness'), model: f.get('model') || null }),
      })
    ).bot;
    $('make-name').value = '';
    await loadBots();
    open(bot);
  } catch (err) {
    $('make-conn').textContent = err.message;
  }
};

// ---- bot settings: look, profile, skills, memories, routines (shaped after Bot HQ's) ----

let bs = null; // { bot, tab, data, picking }
let portraitGroups = null;

async function openSettings(bot, tab = 'general') {
  bs = { bot, tab, data: null, picking: false };
  $('bs-head-name').textContent = bot.name;
  $('bs-head-avatar').src = avatarSrc(bot);
  $('bot-settings').showModal();
  await reloadSettings();
}

async function reloadSettings() {
  if (!bs) return;
  bs.data = await api(`/api/bots/${bs.bot.id}/profile`);
  bs.bot = bs.data.bot;
  $('bs-head-name').textContent = bs.bot.name;
  $('bs-head-avatar').src = avatarSrc(bs.bot);
  $('bs-count-skills').textContent = bs.data.skills.length || '';
  $('bs-count-memories').textContent = bs.data.memories.length || '';
  $('bs-count-routines').textContent = bs.data.routines.length || '';
  drawSettings();
}

/** Keep the rest of the page in step after an edit. */
function syncBot(bot) {
  bots = bots.map((b) => (b.id === bot.id ? { ...b, ...bot } : b));
  if (current?.id === bot.id) current = { ...current, ...bot };
  drawBots();
  setHead();
}

$('bs-close').onclick = () => $('bot-settings').close();
$('bot-settings').addEventListener('close', () => { bs = null; });
$('open-settings').onclick = () => current && openSettings(current);
$('head-avatar').onclick = () => current && openSettings(current);
for (const b of $('bs-nav').querySelectorAll('button')) {
  b.onclick = () => { if (bs) { bs.tab = b.dataset.tab; bs.picking = false; drawSettings(); } };
}

function drawSettings() {
  for (const b of $('bs-nav').querySelectorAll('button')) b.classList.toggle('on', b.dataset.tab === bs.tab);
  const pane = $('bs-pane');
  pane.innerHTML = '';
  ({ general: drawGeneral, skills: drawSkills, memories: drawMemories, routines: drawRoutines })[bs.tab](pane);
}

const flash = (where, text) => {
  if (!where) return;
  where.textContent = text;
  clearTimeout(where._t);
  where._t = setTimeout(() => { where.textContent = ''; }, 2500);
};

const button = (cls, text, onclick) => {
  const b = el('button', cls, text);
  b.type = 'button';
  b.onclick = onclick;
  return b;
};

// General

const EFFORTS = [['', 'Default'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']];

async function drawGeneral(pane) {
  const b = bs.bot;
  const top = el('div', 'bs-identity');
  const big = el('img', 'avatar lg');
  big.src = avatarSrc(b);
  big.alt = '';
  const side = el('div', 'bs-identity-side');
  side.append(el('strong', 'bs-name', b.name));
  side.append(button('ghost small', bs.picking ? 'Done' : 'Change look', () => { bs.picking = !bs.picking; drawSettings(); }));
  top.append(big, side);
  pane.append(top);

  if (bs.picking) {
    if (!portraitGroups) portraitGroups = (await api('/api/portraits')).groups;
    for (const g of portraitGroups) {
      pane.append(el('div', 'bs-group-title', g.name));
      const grid = el('div', 'portrait-grid');
      grid.setAttribute('role', 'radiogroup');
      grid.setAttribute('aria-label', `${g.name} portraits`);
      for (const p of g.portraits) {
        const picked = p.id === b.avatar;
        const cell = button(`portrait${picked ? ' on' : ''}`, null, async () => {
          const { bot } = await api(`/api/bots/${b.id}`, { method: 'PATCH', body: JSON.stringify({ avatar: p.id }) });
          syncBot(bot);
          await reloadSettings();
        });
        cell.title = p.name;
        cell.setAttribute('role', 'radio');
        cell.setAttribute('aria-checked', String(picked));
        const img = el('img');
        img.src = p.src;
        img.alt = p.name;
        img.loading = 'lazy';
        cell.append(img);
        grid.append(cell);
      }
      pane.append(grid);
    }
    return;
  }

  const form = el('form', 'bs-form');
  const workspaces = (bs.data.workspaces || []).map((w) => `<option value="${esc(w)}">`).join('');
  const efforts = EFFORTS.map(([v, l]) => `<label><input type="radio" name="effort" value="${v}"${(b.effort || '') === v ? ' checked' : ''} /><span>${l}</span></label>`).join('');
  form.innerHTML = `
    <div class="bs-two">
      <label>Name<input name="name" maxlength="60" required value="${esc(b.name)}" /></label>
      <label>Label<input name="label" maxlength="40" value="${esc(b.label || '')}" placeholder="Research" /><span class="hint">Shown next to the name, like “Research” or “Inbox”.</span></label>
    </div>
    <label>Workspace<input name="workspace" maxlength="40" list="bs-ws" value="${esc(b.workspace || 'General')}" />
      <datalist id="bs-ws">${workspaces}</datalist>
      <span class="hint">The business or project it belongs to. The bot list can be filtered by workspace.</span></label>
    <label>About<textarea name="about" rows="2" maxlength="1000" placeholder="Marketing agent for …">${esc(b.about || '')}</textarea></label>
    <label>Instructions<textarea name="instructions" rows="9" maxlength="8000" placeholder="You are … Find … Always …">${esc(b.instructions || '')}</textarea>
      <span class="hint">Standing guidance ${esc(b.name)} always follows, like tone, priorities or things to avoid. Its skills and memories are added to it.</span></label>
    <div class="bs-field"><span class="bs-field-label">Thinking effort</span>
      <div class="segmented" role="radiogroup" aria-label="Thinking effort">${efforts}</div>
      <span class="hint">How long the harness thinks before answering, where it offers a choice.</span></div>
    <div class="bs-actions"><button type="submit">Save</button><span class="small muted" id="bs-flash"></span></div>
    <hr />
    <div class="bs-danger">
      <div><strong>Start fresh</strong><span class="hint">A new conversation; the old messages stay in the transcript.</span></div>
      <button type="button" class="ghost small" id="bs-fresh">Start fresh</button>
    </div>
    <div class="bs-danger">
      <div><strong>Delete ${esc(b.name)}</strong><span class="hint">Removes the bot, its transcript, skills, memories and routines.</span></div>
      <button type="button" class="ghost small danger" id="bs-delete">Delete</button>
    </div>`;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    try {
      const { bot } = await api(`/api/bots/${b.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: f.get('name'), label: f.get('label'), workspace: f.get('workspace'),
          about: f.get('about'), instructions: f.get('instructions'), effort: f.get('effort') || null,
        }),
      });
      syncBot(bot);
      bs.bot = bot;
      $('bs-head-name').textContent = bot.name;
      flash($('bs-flash'), 'Saved · the next turn uses it');
    } catch (err) {
      flash($('bs-flash'), err.message);
    }
  };
  pane.append(form);
  $('bs-fresh').onclick = async () => {
    if (!confirm(`Start a new conversation with ${b.name}?`)) return;
    await api(`/api/bots/${b.id}/new-chat`, { method: 'POST' });
    flash($('bs-flash'), 'Started a new conversation');
    const fresh = (await api('/api/bots')).bots.find((x) => x.id === b.id);
    if (fresh) syncBot(fresh);
  };
  $('bs-delete').onclick = async () => {
    if (!confirm(`Delete ${b.name}? Its transcript, skills, memories and routines go with it.`)) return;
    await api(`/api/bots/${b.id}`, { method: 'DELETE' });
    $('bot-settings').close();
    if (current?.id === b.id) { current = null; $('log').innerHTML = ''; $('say').hidden = true; setHead(); drawEngine(); }
    await loadBots();
  };
}

// Skills

function drawSkills(pane) {
  pane.append(el('p', 'small muted', `Step-by-step instructions ${bs.bot.name} follows when a request matches. They are added to its standing instructions.`));
  const list = el('div', 'bs-list');
  for (const sk of bs.data.skills) {
    const item = el('div', 'bs-item');
    const text = el('div', 'bs-item-text');
    text.append(el('strong', '', sk.name));
    if (sk.description) text.append(el('span', 'small muted', sk.description));
    item.append(
      text,
      button('ghost small', 'Edit', () => skillForm(pane, sk)),
      button('ghost small danger', 'Delete', async () => {
        if (!confirm(`Delete the skill “${sk.name}”?`)) return;
        await api(`/api/skills/${sk.id}`, { method: 'DELETE' });
        reloadSettings();
      }),
    );
    list.append(item);
  }
  if (!bs.data.skills.length) list.append(el('p', 'small muted', 'No skills yet.'));
  pane.append(list, button('small', 'New skill', () => skillForm(pane, null)));
}

function skillForm(pane, sk) {
  pane.querySelector('.bs-skill-form')?.remove();
  const form = el('form', 'bs-form bs-skill-form');
  form.innerHTML = `
    <input name="name" maxlength="80" required placeholder="Skill name, e.g. Weekly report" value="${esc(sk?.name || '')}" />
    <input name="description" maxlength="300" placeholder="When to use it (optional)" value="${esc(sk?.description || '')}" />
    <textarea name="body" rows="8" required placeholder="Write the steps to follow:&#10;1. …&#10;2. …">${esc(sk?.body || '')}</textarea>
    <div class="bs-actions"><button type="submit">${sk ? 'Save skill' : 'Add skill'}</button><button type="button" class="ghost small" data-cancel>Cancel</button><span class="small muted" data-flash></span></div>`;
  form.querySelector('[data-cancel]').onclick = () => form.remove();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(form));
    try {
      if (sk) await api(`/api/skills/${sk.id}`, { method: 'PATCH', body: JSON.stringify(f) });
      else await api(`/api/bots/${bs.bot.id}/skills`, { method: 'POST', body: JSON.stringify(f) });
      reloadSettings();
    } catch (err) {
      flash(form.querySelector('[data-flash]'), err.message);
    }
  };
  pane.append(form);
  form.querySelector('input').focus();
}

// Memories

function drawMemories(pane) {
  pane.append(el('p', 'small muted', `Facts ${bs.bot.name} should keep in mind: names, preferences, decisions. They are added to its standing instructions.`));
  const add = el('form', 'bs-inline');
  add.innerHTML = '<input name="text" maxlength="500" placeholder="Something to remember…" autocomplete="off" /><button type="submit" class="small">Remember</button>';
  add.onsubmit = async (e) => {
    e.preventDefault();
    const text = add.elements.text.value.trim();
    if (!text) return;
    await api(`/api/bots/${bs.bot.id}/memories`, { method: 'POST', body: JSON.stringify({ text }) });
    reloadSettings();
  };
  const search = el('input', 'bs-search');
  search.placeholder = 'Search memories';
  const list = el('div', 'bs-list');
  const draw = () => {
    list.innerHTML = '';
    const q = search.value.trim().toLowerCase();
    const shown = bs.data.memories.filter((m) => !q || m.text.toLowerCase().includes(q));
    for (const m of shown) {
      const item = el('div', 'bs-item');
      const text = el('div', 'bs-item-text');
      text.append(el('span', '', m.text), el('span', 'small muted', new Date(m.created_at).toLocaleDateString()));
      item.append(text, button('ghost small', 'Forget', async () => {
        await api(`/api/memories/${m.id}`, { method: 'DELETE' });
        reloadSettings();
      }));
      list.append(item);
    }
    if (!shown.length) list.append(el('p', 'small muted', bs.data.memories.length ? 'Nothing matches.' : 'No memories yet.'));
  };
  search.oninput = draw;
  draw();
  pane.append(add, search, list);
}

// Routines

const schedLabel = (r) =>
  r.kind === 'daily' ? `Daily at ${r.at_time}` : r.every_minutes % 60 === 0 ? `Every ${r.every_minutes / 60} h` : `Every ${r.every_minutes} min`;

function drawRoutines(pane) {
  pane.append(el('p', 'small muted', `Work ${bs.bot.name} does on a schedule. Each run is an ordinary turn on its harness and shows up in the chat.`));
  const list = el('div', 'bs-list');
  for (const r of bs.data.routines) {
    const item = el('div', 'bs-item');
    const text = el('div', 'bs-item-text');
    text.append(el('strong', '', r.name));
    const next = r.enabled && r.next_run_at
      ? ` · next ${new Date(r.next_run_at).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`
      : '';
    text.append(el('span', 'small muted', r.enabled ? `${schedLabel(r)}${next}` : 'Paused'));
    if (r.last_status) text.append(el('span', 'small muted', `Last run: ${r.last_status}`));
    const sw = button(`switch${r.enabled ? ' on' : ''}`, null, async () => {
      await api(`/api/routines/${r.id}`, { method: 'PATCH', body: JSON.stringify({ enabled: !r.enabled }) });
      reloadSettings();
    });
    sw.setAttribute('role', 'switch');
    sw.setAttribute('aria-checked', String(!!r.enabled));
    sw.setAttribute('aria-label', `${r.name} ${r.enabled ? 'on' : 'paused'}`);
    item.append(
      text,
      button('ghost small', 'Run now', async () => {
        await api(`/api/routines/${r.id}/run`, { method: 'POST' });
        setTimeout(reloadSettings, 800);
      }),
      sw,
      button('ghost small danger', 'Delete', async () => {
        if (!confirm(`Delete the routine “${r.name}”?`)) return;
        await api(`/api/routines/${r.id}`, { method: 'DELETE' });
        reloadSettings();
      }),
    );
    list.append(item);
  }
  if (!bs.data.routines.length) list.append(el('p', 'small muted', 'No routines yet.'));
  pane.append(list);

  const form = el('form', 'bs-form');
  form.innerHTML = `
    <strong class="small">New routine</strong>
    <input name="name" maxlength="80" required placeholder="Name, e.g. Lead follow-up" />
    <textarea name="prompt" rows="3" maxlength="4000" required placeholder="What to do each time"></textarea>
    <div class="bs-sched">
      <select name="kind" aria-label="Schedule"><option value="every">Every</option><option value="daily">Daily at</option></select>
      <input name="n" type="number" min="1" value="1" aria-label="How often" />
      <select name="unit" aria-label="Unit"><option value="1">minutes</option><option value="60" selected>hours</option><option value="1440">days</option></select>
      <input name="at" type="time" value="08:00" aria-label="Time of day" hidden />
    </div>
    <div class="bs-actions"><button type="submit">Add routine</button><span class="small muted" data-flash></span></div>`;
  const f = form.elements;
  f.kind.onchange = () => {
    const daily = f.kind.value === 'daily';
    f.n.hidden = daily;
    f.unit.hidden = daily;
    f.at.hidden = !daily;
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const body = { name: f.name.value, prompt: f.prompt.value, kind: f.kind.value };
    if (f.kind.value === 'daily') body.at_time = f.at.value;
    else body.every_minutes = Number(f.n.value) * Number(f.unit.value);
    try {
      await api(`/api/bots/${bs.bot.id}/routines`, { method: 'POST', body: JSON.stringify(body) });
      reloadSettings();
    } catch (err) {
      flash(form.querySelector('[data-flash]'), err.message);
    }
  };
  pane.append(form);
}

// ---- sign-in: subscription (OAuth) or API key, per bot (Codex and Claude Code) ----

async function drawAuth() {
  const box = $('eng-auth');
  if (!box || !current) return;
  const bot = current;
  let s;
  try {
    s = await api(`/api/bots/${bot.id}/auth`);
  } catch {
    box.innerHTML = '';
    return;
  }
  if (current?.id !== bot.id || !$('eng-auth')) return;
  if (!s.supported) {
    box.innerHTML = '';
    return;
  }
  const isClaude = bot.harness === 'claude-code';
  const plan = isClaude ? 'Claude' : 'ChatGPT';
  const now = s.mode === 'api' ? s.api : s.subscription;
  box.innerHTML = `
    <div class="setting"><span>Sign-in</span>
      <div class="segmented" role="radiogroup" aria-label="Sign-in">
        <label><input type="radio" name="eng-mode" value="subscription"${s.mode === 'subscription' ? ' checked' : ''} /><span>${plan} plan</span></label>
        <label><input type="radio" name="eng-mode" value="api"${s.mode === 'api' ? ' checked' : ''} /><span>API key</span></label>
      </div>
    </div>
    <div class="status small"><span class="dot ${now.ok ? 'ok' : 'bad'}"></span>${esc(now.how)}</div>
    <div id="eng-auth-act"></div>`;
  for (const r of box.querySelectorAll('input[name=eng-mode]')) {
    r.onchange = async () => {
      await api(`/api/bots/${bot.id}/auth`, { method: 'POST', body: JSON.stringify({ mode: r.value }) });
      current = { ...current, auth: r.value };
      drawAuth();
    };
  }
  const act = $('eng-auth-act');
  if (s.mode === 'api') {
    if (!s.api.ok) act.append(button('ghost small', `Add ${isClaude ? 'Anthropic' : 'OpenAI'} key in Setup`, openSetup));
    return;
  }
  // Subscription: a sign-in already under way (Codex polls), or the button to start one.
  if (s.login?.kind === 'codex' && s.login.state === 'waiting') return showCodexCode(act, s.login, bot);
  act.append(button('ghost small', s.subscription.ok ? `Sign in again with ${plan}…` : `Sign in with ${plan}…`, () => startLogin(act, bot)));
}

async function startLogin(act, bot) {
  act.innerHTML = '<span class="small muted">Starting sign-in…</span>';
  try {
    const r = await api(`/api/bots/${bot.id}/login`, { method: 'POST' });
    if (r.kind === 'claude') showClaudeCode(act, r.url, bot);
    else showCodexCode(act, r, bot);
  } catch (e) {
    act.innerHTML = '';
    act.append(el('div', 'small muted', e.message), button('ghost small', 'Try again', () => startLogin(act, bot)));
  }
}

function showClaudeCode(act, url, bot) {
  act.innerHTML = `
    <div class="signin">
      <span class="small">1. <a href="${esc(url)}" target="_blank" rel="noopener noreferrer">Open Claude and approve</a>.
      2. Paste the whole code it shows, including the # in the middle.</span>
      <form class="bs-inline" id="claude-code-form"><input id="claude-code" placeholder="Code from Claude" autocomplete="off" spellcheck="false" /><button class="small" type="submit">Finish</button></form>
      <div class="row"><button type="button" class="ghost small" id="claude-cancel">Cancel</button><span class="small muted" id="claude-note"></span></div>
    </div>`;
  $('claude-cancel').onclick = async () => { await api(`/api/bots/${bot.id}/login`, { method: 'DELETE' }); drawAuth(); };
  $('claude-code-form').onsubmit = async (e) => {
    e.preventDefault();
    const code = $('claude-code').value.trim();
    if (!code) return;
    $('claude-note').textContent = 'Finishing…';
    try {
      await api(`/api/bots/${bot.id}/login/finish`, { method: 'POST', body: JSON.stringify({ code }) });
      drawAuth();
    } catch (err) {
      $('claude-note').textContent = err.message;
    }
  };
}

let codexPoll = null;
function showCodexCode(act, r, bot) {
  act.innerHTML = `
    <div class="signin">
      <span class="small">1. <a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">Open ChatGPT's sign-in page</a>.
      2. Enter this code:</span>
      <code class="device-code">${esc(r.code)}</code>
      <div class="row"><button type="button" class="ghost small" id="codex-cancel">Cancel</button><span class="small muted">Waiting for you to approve…</span></div>
    </div>`;
  $('codex-cancel').onclick = async () => { clearInterval(codexPoll); await api(`/api/bots/${bot.id}/login`, { method: 'DELETE' }); drawAuth(); };
  clearInterval(codexPoll);
  codexPoll = setInterval(async () => {
    if (current?.id !== bot.id) return clearInterval(codexPoll);
    const s = await api(`/api/bots/${bot.id}/auth`).catch(() => null);
    if (!s?.login || s.login.state !== 'waiting') {
      clearInterval(codexPoll);
      drawAuth();
    }
  }, 2500);
}

(async () => {
  harnesses = (await api('/api/harnesses')).harnesses;
  drawMakeForm();
  await loadBots();
  if (bots.length) return open(bots[0]);
  const s = await api('/api/setup').catch(() => null);
  if (!s || !s.configured) openSetup();
})();
