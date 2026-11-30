'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const PERIODS = { hour: 'Last hour', today: 'Today', week: 'This week', allTime: 'All time' };
  const KINDS = [
    ['input', 'Input', '--c-input'],
    ['output', 'Output', '--c-output'],
    ['cacheWrite', 'Cache write', '--c-cwrite'],
    ['cacheRead', 'Cache read', '--c-cread'],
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
    if (s < 10) return 'just now';
    if (s < 60) return `${s}s ago`;
    const m = Math.round(s / 60);
    if (m < 60) return `${m}m ago`;
    const h = Math.round(m / 60);
    return h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
  }
  const hourLabel = (ts) => {
    const h = new Date(ts).getHours();
    return `${h % 12 || 12}${h < 12 ? 'a' : 'p'}`;
  };
  const dayLabel = (ts) => new Date(ts).toLocaleDateString(undefined, { weekday: 'short' });

  // ---------- render ----------
  function render() {
    if (!state) return;
    const { summary: s, settings } = state;
    const cr = settings.includeCacheReads;
    const period = settings.period || 'today';

    for (const p of Object.keys(PERIODS)) $(`v-${p}`).textContent = s.ready ? fmt(total(s[p], cr)) : '…';
    document.querySelectorAll('.cell').forEach((c) => c.classList.toggle('sel', expanded && c.dataset.period === period));
    $('liveDot').classList.toggle('live', total(s.live, true) > 0);
    document.body.classList.toggle('expanded', expanded);
    $('chevPath').setAttribute('d', expanded ? 'M4 6l4 4 4-4' : 'M4 10l4-4 4 4');
    $('panel').hidden = !expanded;
    $('cacheToggle').checked = cr;
    if (!expanded) return;

    // header
    const t = s[period];
    $('periodLabel').textContent = PERIODS[period];
    $('periodTotal').textContent = fmt(total(t, cr));
    $('periodExact').textContent = `${Math.round(total(t, cr)).toLocaleString()} tokens${cr ? '' : ' (excl. cache reads)'}`;

    // breakdown
    const bd = $('breakdown');
    bd.replaceChildren();
    for (const [k, label, color] of KINDS) {
      const card = el('div', 'bd' + (k === 'cacheRead' && !cr ? ' off' : ''));
      const kk = el('div', 'k');
      const sw = el('i');
      sw.style.background = `var(${color})`;
      kk.append(sw, label);
      card.append(kk, el('div', 'v', fmt(t[k])));
      bd.append(card);
    }

    // chart
    const series = range === '24h' ? s.hourly : s.daily;
    const starts =
      range === '24h' ? series.map((_, i) => s.hourlyStart + i * 3_600_000) : s.dayStarts;
    const totals = series.map((b) => total(b, cr));
    const max = Math.max(1, ...totals);
    const chart = $('chart');
    chart.replaceChildren();
    series.forEach((b, i) => {
      const col = el('div', 'col' + (i === series.length - 1 ? ' now' : ''));
      const stack = el('div', 'stack');
      stack.style.height = `${Math.max(1, (totals[i] / max) * 100)}%`;
      for (const [k, , color] of KINDS) {
        if (k === 'cacheRead' && !cr) continue;
        const v = b[k];
        if (!v || !totals[i]) continue;
        const seg = el('span');
        seg.style.height = `${(v / totals[i]) * 100}%`;
        seg.style.background = `var(${color})`;
        stack.append(seg);
      }
      const label = range === '24h' ? hourLabel(starts[i]) : dayLabel(starts[i]);
      col.append(el('div', 'tip', `${label} · ${fmt(totals[i])}`), stack);
      chart.append(col);
    });
    $('chartPeak').textContent = `peak ${fmt(max === 1 && !totals.some(Boolean) ? 0 : max)}`;

    const axis = $('axis');
    axis.replaceChildren();
    if (range === '24h') {
      [0, 6, 12, 18, 23].forEach((i) => axis.append(el('span', null, i === 23 ? 'now' : hourLabel(starts[i]))));
    } else {
      starts.forEach((ts, i) => axis.append(el('span', null, i === 6 ? 'today' : dayLabel(ts))));
    }

    // meta
    const bits = [];
    if (!s.ready) bits.push('Scanning Claude Code logs…');
    else if (!s.messages) bits.push('No Claude Code usage found yet — run claude, then check back');
    else {
      bits.push(`${s.messages.toLocaleString()} responses`, `${s.files.toLocaleString()} log files`);
      if (s.firstTs) bits.push(`since ${new Date(s.firstTs).toLocaleDateString()}`);
      if (s.lastTs) bits.push(`last activity ${ago(Date.now() - s.lastTs)}`);
    }
    $('meta').textContent = bits.join(' · ');
  }

  // ---------- events ----------
  async function setExpanded(v) {
    expanded = v;
    if (v) render(); // paint before the window grows
    await api.setExpanded(v);
    render();
  }

  document.querySelectorAll('.cell').forEach((c) =>
    c.addEventListener('click', async () => {
      const p = c.dataset.period;
      const same = state && state.settings.period === p;
      state = await api.setSettings({ period: p });
      if (expanded && same) setExpanded(false);
      else if (!expanded) setExpanded(true);
      else render();
    }),
  );
  $('chev').addEventListener('click', () => setExpanded(!expanded));
  $('cacheToggle').addEventListener('change', async (e) => {
    state = await api.setSettings({ includeCacheReads: e.target.checked });
    render();
  });
  document.querySelectorAll('.seg button').forEach((b) =>
    b.addEventListener('click', () => {
      range = b.dataset.range;
      document.querySelectorAll('.seg button').forEach((x) => x.classList.toggle('on', x === b));
      render();
    }),
  );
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

  // ---------- demo mode (open index.html in a normal browser) ----------
  function demoApi() {
    const q = new URLSearchParams(location.search);
    const H = 3_600_000;
    const now = Date.now();
    const hs = new Date(now);
    hs.setMinutes(0, 0, 0);
    const mk = (i, o, w, r) => ({ input: i, output: o, cacheWrite: w, cacheRead: r });
    const hourly = Array.from({ length: 24 }, (_, i) => {
      const hr = new Date(hs.getTime() - (23 - i) * H).getHours();
      const k = hr >= 1 && hr <= 7 ? 0.05 : 0.4 + 0.6 * Math.abs(Math.sin(i * 1.7));
      return mk(9e4 * k, 2.1e5 * k, 1.4e6 * k, 2.2e7 * k);
    });
    const d0 = new Date(now);
    d0.setHours(0, 0, 0, 0);
    const dayStarts = Array.from({ length: 7 }, (_, i) => d0.getTime() - (6 - i) * 864e5);
    const daily = dayStarts.map((_, i) => {
      const k = 0.5 + 0.5 * Math.abs(Math.cos(i * 1.3));
      return mk(1.6e6 * k, 3.9e6 * k, 2.6e7 * k, 4.1e8 * k);
    });
    let s = {
      ready: true,
      hour: hourly[23],
      today: daily[6],
      week: daily.reduce((a, b) => mk(a.input + b.input, a.output + b.output, a.cacheWrite + b.cacheWrite, a.cacheRead + b.cacheRead)),
      allTime: mk(4.1e7, 9.8e7, 6.3e8, 1.12e10),
      live: mk(1, 0, 0, 0),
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
