'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const KINDS = [
    ['input', 'Input'],
    ['output', 'Output'],
    ['cacheWrite', 'Cache writes'],
    ['cacheRead', 'Cache reads'],
  ];

  const api = window.tokenbar || demoApi();
  let state = null;
  let expanded = false;
  let range = '24h';

  // ---------- helpers ----------
  function fmt(n) {
    n = Math.max(0, Math.round(n || 0));
    if (n < 1000) return String(n);
    for (const [u, v] of [['T', 1e12], ['B', 1e9], ['M', 1e6], ['K', 1e3]]) {
      if (n >= v) {
        const x = n / v;
        return (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2)) + u;
      }
    }
    return String(n);
  }
  const total = (t, cr) => t.input + t.output + t.cacheWrite + (cr ? t.cacheRead : 0);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  function ago(ms) {
    const s = Math.round(ms / 1000);
    if (s < 45) return 'just now';
    const m = Math.round(s / 60);
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
  }
  const hourLabel = (ts) => new Date(ts).toLocaleTimeString(undefined, { hour: 'numeric' });
  const dayLabel = (ts) => new Date(ts).toLocaleDateString(undefined, { weekday: 'short' });
  const dateLabel = (ts) => new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

  function bars(container, values, { now = true, tips = null } = {}) {
    const max = Math.max(...values);
    container.replaceChildren();
    values.forEach((v, i) => {
      const bar = el('i');
      bar.style.height = max > 0 ? `${Math.max(v > 0 ? 6 : 0, (v / max) * 100)}%` : '0';
      if (tips) {
        const col = el('div', 'col' + (now && i === values.length - 1 ? ' now' : ''));
        col.append(el('span', 'tip', tips[i]), bar);
        container.append(col);
      } else {
        if (now && i === values.length - 1) bar.className = 'now';
        container.append(bar);
      }
    });
  }

  // ---------- render ----------
  function render() {
    if (!state) return;
    const { summary: s, settings } = state;
    const cr = settings.includeCacheReads;
    const period = settings.period || 'today';

    for (const p of ['hour', 'today', 'week', 'allTime']) {
      const v = total(s[p], cr);
      const node = $(`v-${p}`);
      node.textContent = s.ready ? fmt(v) : '–';
      node.parentElement.title = `${Math.round(v).toLocaleString()} tokens`;
    }
    bars($('spark'), s.hourly.map((b) => total(b, cr)));

    document.body.classList.toggle('expanded', expanded);
    $('panel').hidden = !expanded;
    $('toggle').setAttribute('aria-expanded', String(expanded));
    $('toggle').setAttribute('aria-label', expanded ? 'Hide details' : 'Show details');
    $('chevPath').setAttribute('d', expanded ? 'M3 4.5l3 3 3-3' : 'M3 7.5l3-3 3 3');
    if (!expanded) return;

    document.querySelectorAll('#periods button').forEach((b) =>
      b.setAttribute('aria-current', String(b.dataset.period === period)),
    );
    document.querySelectorAll('#ranges button').forEach((b) =>
      b.setAttribute('aria-current', String(b.dataset.range === range)),
    );
    $('cacheToggle').checked = cr;

    const t = s[period];
    const sum = total(t, cr);
    $('periodTotal').textContent = Math.round(sum).toLocaleString();

    // four figures
    const kinds = $('kinds');
    kinds.replaceChildren();
    KINDS.forEach(([k, label], i) => {
      const off = k === 'cacheRead' && !cr;
      const item = el('div', off ? 'off' : '');
      const dt = el('dt');
      dt.append(el('i', `k${i}`), label);
      item.append(dt, el('dd', null, fmt(t[k])));
      kinds.append(item);
    });

    // history
    const is24 = range === '24h';
    const series = (is24 ? s.hourly : s.daily).map((b) => total(b, cr));
    const starts = is24 ? series.map((_, i) => s.hourlyStart + i * 3_600_000) : s.dayStarts;
    const label = (ts) => (is24 ? hourLabel(ts) : dayLabel(ts));
    bars($('chart'), series, { tips: series.map((v, i) => `${label(starts[i])}  ${fmt(v)}`) });

    const axis = $('axis');
    axis.replaceChildren();
    const ticks = is24 ? [0, 6, 12, 18] : [0, 1, 2, 3, 4, 5];
    ticks.forEach((i) => axis.append(el('span', null, label(starts[i]))));
    axis.append(el('span', null, is24 ? 'Now' : 'Today'));

    let foot;
    if (!s.ready) foot = 'Reading Claude Code logs…';
    else if (!s.messages) foot = 'No Claude Code usage on this computer yet.';
    else {
      foot = `${s.messages.toLocaleString()} responses since ${dateLabel(s.firstTs)}`;
      if (s.lastTs) foot += `. Last one ${ago(Date.now() - s.lastTs)}.`;
    }
    $('foot').textContent = foot;
  }

  // ---------- events ----------
  async function setExpanded(v) {
    expanded = v;
    if (v) render(); // paint before the window grows
    await api.setExpanded(v);
    render();
  }

  $('toggle').addEventListener('click', () => setExpanded(!expanded));
  document.querySelectorAll('#periods button').forEach((b) =>
    b.addEventListener('click', async () => {
      state = await api.setSettings({ period: b.dataset.period });
      render();
    }),
  );
  document.querySelectorAll('#ranges button').forEach((b) =>
    b.addEventListener('click', () => {
      range = b.dataset.range;
      render();
    }),
  );
  $('cacheToggle').addEventListener('change', async (e) => {
    state = await api.setSettings({ includeCacheReads: e.target.checked });
    render();
  });
  $('bar').addEventListener('contextmenu', (e) => {
    e.preventDefault();
    api.openMenu();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && expanded) setExpanded(false);
  });

  api.onUpdate((p) => {
    state = p;
    render();
  });
  api.get().then((p) => {
    state = p;
    if (p.expanded) expanded = true;
    render();
  });

  // ---------- demo mode: open index.html in a normal browser ----------
  function demoApi() {
    const q = new URLSearchParams(location.search);
    const H = 3_600_000;
    const now = Date.now();
    const hs = new Date(now);
    hs.setMinutes(0, 0, 0);
    const mk = (i, o, w, r) => ({ input: i, output: o, cacheWrite: w, cacheRead: r });
    const add = (a, b) => mk(a.input + b.input, a.output + b.output, a.cacheWrite + b.cacheWrite, a.cacheRead + b.cacheRead);
    const hourly = Array.from({ length: 24 }, (_, i) => {
      const hr = new Date(hs.getTime() - (23 - i) * H).getHours();
      const k = hr >= 1 && hr <= 7 ? 0.04 : 0.35 + 0.65 * Math.abs(Math.sin(i * 1.7));
      return mk(9e4 * k, 2.1e5 * k, 1.4e6 * k, 2.2e7 * k);
    });
    const d0 = new Date(now);
    d0.setHours(0, 0, 0, 0);
    const dayStarts = Array.from({ length: 7 }, (_, i) => d0.getTime() - (6 - i) * 864e5);
    const daily = dayStarts.map((_, i) => {
      const k = 0.5 + 0.5 * Math.abs(Math.cos(i * 1.3));
      return mk(1.6e6 * k, 3.9e6 * k, 2.6e7 * k, 4.1e8 * k);
    });
    const s = {
      ready: true,
      hour: hourly[23],
      today: daily[6],
      week: daily.reduce(add),
      allTime: mk(4.1e7, 9.8e7, 6.3e8, 1.12e10),
      hourly,
      hourlyStart: hs.getTime() - 23 * H,
      daily,
      dayStarts,
      files: 1284,
      messages: 48211,
      firstTs: now - 154 * 864e5,
      lastTs: now - 4000,
    };
    let settings = { includeCacheReads: q.get('cache') !== '0', period: q.get('period') || 'today' };
    return {
      get: async () => ({ summary: s, settings, expanded: q.get('expanded') === '1' }),
      onUpdate: () => {},
      setExpanded: async () => {},
      setSettings: async (p) => {
        settings = { ...settings, ...p };
        return { summary: s, settings };
      },
      openMenu: () => {},
    };
  }
})();
