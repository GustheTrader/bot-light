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
      if (current?.id === b.id) { current = null; $('log').innerHTML = ''; $('say').hidden = true; $('head').textContent = 'Pick a bot'; }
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
  drawBots();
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
  $('head').textContent = `${bot.name} · ${bot.harness}${bot.model ? ` · ${bot.model}` : ''}`;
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

$('add').onclick = async () => {
  $('harness-select').innerHTML = harnesses
    .filter((h) => h.installed)
    .map((h) => `<option value="${h.id}">${h.name}</option>`)
    .join('');
  $('model-select').innerHTML = '<option value="">Harness default</option>';
  $('make').showModal();
};

$('harness-select').onchange = async () => {
  const id = $('harness-select').value;
  $('model-select').innerHTML = '<option value="">Harness default</option>';
  if (id === 'demo') return;
  try {
    const { models } = await api(`/api/harnesses/${id}/models`);
    $('model-select').innerHTML =
      '<option value="">Harness default</option>' +
      models.map((m) => `<option value="${m.value}">${m.name}</option>`).join('');
  } catch (e) {
    $('model-select').innerHTML = `<option value="">${e.message}</option>`;
  }
};

$('make-form').onsubmit = async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const bot = (
    await api('/api/bots', {
      method: 'POST',
      body: JSON.stringify({ name: f.get('name'), harness: f.get('harness'), model: f.get('model') || null }),
    })
  ).bot;
  $('make').close();
  e.target.reset();
  await loadBots();
  open(bot);
};

(async () => {
  harnesses = (await api('/api/harnesses')).harnesses;
  await loadBots();
  if (bots.length) return open(bots[0]);
  const s = await api('/api/setup').catch(() => null);
  if (!s || !s.configured) openSetup();
})();
