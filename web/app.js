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

function drawBots() {
  const ul = $('bots');
  ul.innerHTML = '';
  for (const b of bots) {
    const li = el('li', b.id === current?.id ? 'on' : '');
    li.append(el('span', '', b.name));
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
  for (const p of s.providers) {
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
      `<option value="">${current ? `Default (${esc(current)})` : 'Harness default'}</option>` +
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
    <div class="actions"><button type="button" class="ghost small" id="eng-test">Test</button><span class="small muted" id="eng-note"></span></div>
    <div class="status small" id="eng-status"></div>`;
  const def = harnessDef(bot.harness);
  $('eng-sub').textContent = def ? `Runs on: ${def.subscription}` : `Unknown harness ${bot.harness}`;
  const ok = bot.harness === 'demo' || def?.installed;
  $('eng-status').innerHTML = `<span class="dot ${ok ? 'ok' : 'bad'}"></span>${esc(def?.name ?? bot.harness)} · ${esc(bot.id)} · ${ok ? 'ready' : 'not installed'}`;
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
  $('head').textContent = current ? `${current.name} · ${harnessDef(current.harness)?.name ?? current.harness}${current.model ? ` · ${current.model}` : ''}` : 'Pick a bot';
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

(async () => {
  harnesses = (await api('/api/harnesses')).harnesses;
  drawMakeForm();
  await loadBots();
  if (bots.length) return open(bots[0]);
  const s = await api('/api/setup').catch(() => null);
  if (!s || !s.configured) openSetup();
})();
