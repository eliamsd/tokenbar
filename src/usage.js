'use strict';
/**
 * Reads Claude Code's local session logs (JSONL) and aggregates token usage.
 *
 * Claude Code writes one JSON object per line to
 *   ~/.claude/projects/<project>/<session>.jsonl   (and ~/.config/claude/projects)
 * Assistant lines carry `message.usage` with input/output/cache token counts.
 * A single API response can be written across several lines (one per content
 * block), so we dedupe on message.id + requestId.
 *
 * Files are read incrementally: we remember the byte offset we've consumed per
 * file and only read what's new on each scan, so polling is cheap even with
 * gigabytes of history.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');

const MINUTE = 60_000;
const HOUR = 3_600_000;
const CHUNK = 1 << 20; // 1 MiB

function defaultLogDirs(env = process.env, home = os.homedir()) {
  const roots = [];
  if (env.CLAUDE_CONFIG_DIR) {
    for (const p of env.CLAUDE_CONFIG_DIR.split(',')) if (p.trim()) roots.push(p.trim());
  }
  roots.push(path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'claude'));
  roots.push(path.join(home, '.claude'));
  return [...new Set(roots.map((r) => path.resolve(r, 'projects')))];
}

const emptyTotals = () => ({ input: 0, output: 0, cacheWrite: 0, cacheRead: 0 });

function addInto(t, u) {
  t.input += u.input;
  t.output += u.output;
  t.cacheWrite += u.cacheWrite;
  t.cacheRead += u.cacheRead;
  return t;
}

function totalOf(t, includeCacheReads = true) {
  return t.input + t.output + t.cacheWrite + (includeCacheReads ? t.cacheRead : 0);
}

async function walk(dir, out) {
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return out; // missing / unreadable dir
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await walk(p, out);
    else if (e.isFile() && e.name.endsWith('.jsonl')) out.push(p);
  }
  return out;
}

class UsageTracker {
  constructor({ dirs } = {}) {
    this.dirs = dirs || defaultLogDirs();
    this.offsets = new Map(); // file -> bytes consumed
    this.seen = new Set(); // dedupe keys
    this.minutes = new Map(); // minute index -> totals
    this.allTime = emptyTotals();
    this.firstTs = null;
    this.lastTs = null;
    this.fileCount = 0;
    this.messageCount = 0;
    this.scannedOnce = false;
    this._scanning = null;
  }

  /** Read anything new. Concurrent calls share one in-flight scan. */
  scan() {
    if (!this._scanning) {
      this._scanning = this._scan().finally(() => {
        this._scanning = null;
      });
    }
    return this._scanning;
  }

  async _scan() {
    const files = [];
    for (const d of this.dirs) await walk(d, files);
    this.fileCount = files.length;
    let added = 0;
    for (const f of files) {
      try {
        added += await this._readFile(f);
      } catch {
        /* file vanished or locked mid-read; try again next tick */
      }
    }
    this.scannedOnce = true;
    return added;
  }

  async _readFile(file) {
    const st = await fsp.stat(file);
    let offset = this.offsets.get(file) || 0;
    if (st.size < offset) offset = 0; // truncated/replaced; dedupe prevents double counting
    if (st.size === offset) return 0;

    const fh = await fsp.open(file, 'r');
    let added = 0;
    try {
      const buf = Buffer.allocUnsafe(CHUNK);
      let pos = offset;
      let carry = Buffer.alloc(0);
      while (pos < st.size) {
        const { bytesRead } = await fh.read(buf, 0, Math.min(CHUNK, st.size - pos), pos);
        if (!bytesRead) break;
        pos += bytesRead;
        const data = carry.length
          ? Buffer.concat([carry, buf.subarray(0, bytesRead)])
          : buf.subarray(0, bytesRead);
        let start = 0;
        let nl;
        while ((nl = data.indexOf(10, start)) !== -1) {
          if (nl > start) added += this._ingest(data.toString('utf8', start, nl));
          start = nl + 1;
        }
        carry = Buffer.from(data.subarray(start)); // copy: `buf` is reused
      }
      // Leave any trailing partial line (still being written) for next scan.
      offset = pos - carry.length;
    } finally {
      await fh.close();
    }
    this.offsets.set(file, offset);
    return added;
  }

  /** Parse one JSONL line. Returns 1 if it contributed usage, else 0. */
  _ingest(line) {
    if (line.indexOf('"usage"') === -1) return 0; // fast path
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      return 0;
    }
    const m = o && o.message;
    const u = m && m.usage;
    if (!u || !o.timestamp || m.model === '<synthetic>') return 0;

    const key = m.id ? `${m.id}:${o.requestId || ''}` : o.uuid;
    if (key) {
      if (this.seen.has(key)) return 0;
      this.seen.add(key);
    }
    const ts = Date.parse(o.timestamp);
    if (!Number.isFinite(ts)) return 0;

    const t = {
      input: Number(u.input_tokens) || 0,
      output: Number(u.output_tokens) || 0,
      cacheWrite: Number(u.cache_creation_input_tokens) || 0,
      cacheRead: Number(u.cache_read_input_tokens) || 0,
    };
    if (!t.input && !t.output && !t.cacheWrite && !t.cacheRead) return 0;

    const k = Math.floor(ts / MINUTE);
    let b = this.minutes.get(k);
    if (!b) this.minutes.set(k, (b = emptyTotals()));
    addInto(b, t);
    addInto(this.allTime, t);
    this.messageCount++;
    if (this.firstTs === null || ts < this.firstTs) this.firstTs = ts;
    if (this.lastTs === null || ts > this.lastTs) this.lastTs = ts;
    return 1;
  }

  /**
   * Rolling last hour, today (local midnight), this week (local, default Monday),
   * all time, plus last-24h hourly and last-7-day daily series.
   */
  summary(now = Date.now(), { weekStartsOn = 1 } = {}) {
    const hourFromMinute = Math.floor((now - HOUR) / MINUTE) + 1;

    const d0 = new Date(now);
    d0.setHours(0, 0, 0, 0);
    const dayStart = d0.getTime();

    const w = new Date(dayStart);
    w.setDate(w.getDate() - ((w.getDay() - weekStartsOn + 7) % 7));
    const weekStart = w.getTime();

    const h0 = new Date(now);
    h0.setMinutes(0, 0, 0);
    const curHourStart = h0.getTime();

    const dayStarts = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(dayStart);
      d.setDate(d.getDate() - i);
      dayStarts.push(d.getTime());
    }

    const hour = emptyTotals();
    const today = emptyTotals();
    const week = emptyTotals();
    const hourly = Array.from({ length: 24 }, emptyTotals);
    const daily = Array.from({ length: 7 }, emptyTotals);
    const live = emptyTotals(); // last ~2 minutes
    const liveFrom = Math.floor(now / MINUTE) - 1;
    const minFloor = Math.min(weekStart, dayStarts[0], curHourStart - 23 * HOUR);

    for (const [k, t] of this.minutes) {
      const ts = k * MINUTE;
      if (ts < minFloor) continue;
      if (ts >= weekStart) addInto(week, t);
      if (ts >= dayStart) addInto(today, t);
      if (k >= hourFromMinute) addInto(hour, t);
      if (k >= liveFrom) addInto(live, t);

      const hi = ts >= curHourStart ? 23 : 23 - Math.ceil((curHourStart - ts) / HOUR);
      if (hi >= 0) addInto(hourly[hi], t);

      for (let i = 6; i >= 0; i--) {
        if (ts >= dayStarts[i]) {
          addInto(daily[i], t);
          break;
        }
      }
    }

    return {
      generatedAt: now,
      hour,
      today,
      week,
      allTime: { ...this.allTime },
      live,
      hourly,
      hourlyStart: curHourStart - 23 * HOUR,
      daily,
      dayStarts,
      weekStart,
      files: this.fileCount,
      messages: this.messageCount,
      firstTs: this.firstTs,
      lastTs: this.lastTs,
      dirs: this.dirs,
      ready: this.scannedOnce,
    };
  }
}

function formatTokens(n) {
  n = Math.max(0, Math.round(n || 0));
  if (n < 1000) return String(n);
  const units = [
    ['T', 1e12],
    ['B', 1e9],
    ['M', 1e6],
    ['K', 1e3],
  ];
  for (const [u, v] of units) {
    if (n >= v) {
      const x = n / v;
      return (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2)) + u;
    }
  }
  return String(n);
}

module.exports = { UsageTracker, defaultLogDirs, emptyTotals, totalOf, formatTokens };
