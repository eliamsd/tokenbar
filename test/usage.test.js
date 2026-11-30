'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { UsageTracker, totalOf, formatTokens, defaultLogDirs } = require('../src/usage');

function line(ts, id, req, u, extra = {}) {
  return JSON.stringify({
    type: 'assistant',
    timestamp: new Date(ts).toISOString(),
    requestId: req,
    message: { id, model: 'claude-opus-5-5', usage: u },
    ...extra,
  });
}
const U = (i, o, cw = 0, cr = 0) => ({
  input_tokens: i,
  output_tokens: o,
  cache_creation_input_tokens: cw,
  cache_read_input_tokens: cr,
});

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tokenbar-'));
  const dir = path.join(root, 'projects', '-home-me-app');
  fs.mkdirSync(dir, { recursive: true });
  return { root, dir, file: path.join(dir, 'session.jsonl') };
}

test('aggregates, dedupes, and buckets by period', async () => {
  const { root, file } = setup();
  const now = new Date(2026, 10, 30, 14, 30).getTime(); // Mon Nov 30 2026, 2:30pm local
  const lines = [
    line(now - 10 * 60_000, 'msg_a', 'req_a', U(100, 50, 10, 1000)),
    line(now - 10 * 60_000, 'msg_a', 'req_a', U(100, 50, 10, 1000)), // duplicate block
    line(now - 3 * 3_600_000, 'msg_b', 'req_b', U(200, 0)), // today, not last hour
    line(now - 1 * 86_400_000, 'msg_c', 'req_c', U(300, 0)), // Sunday: previous Mon-week
    line(now - 40 * 86_400_000, 'msg_d', 'req_d', U(400, 0)), // old
    JSON.stringify({ type: 'user', message: { content: 'hi' } }),
    line(now, 'msg_s', 'req_s', U(9, 9), {}).replace('claude-opus-5-5', '<synthetic>'),
    'not json {',
  ];
  fs.writeFileSync(file, lines.join('\n') + '\n');

  const t = new UsageTracker({ dirs: [path.join(root, 'projects')] });
  await t.scan();
  const s = t.summary(now);

  assert.strictEqual(s.messages, 4);
  assert.strictEqual(totalOf(s.hour), 1160);
  assert.strictEqual(totalOf(s.hour, false), 160);
  assert.strictEqual(totalOf(s.today), 1360);
  assert.strictEqual(totalOf(s.week), 1360); // week starts Monday = today
  assert.strictEqual(totalOf(s.week), totalOf(t.summary(now, { weekStartsOn: 1 }).week));
  assert.strictEqual(totalOf(t.summary(now, { weekStartsOn: 0 }).week), 1660); // Sunday start
  assert.strictEqual(totalOf(s.allTime), 2060);
  assert.strictEqual(totalOf(s.hourly[23]), 1160);
  assert.strictEqual(totalOf(s.hourly[20]), 200);
  assert.strictEqual(totalOf(s.daily[6]), 1360);
  assert.strictEqual(totalOf(s.daily[5]), 300);
});

test('incremental reads handle partial lines and appends', async () => {
  const { root, file } = setup();
  const now = Date.now();
  const full = line(now, 'msg_1', 'r1', U(10, 5));
  fs.writeFileSync(file, full.slice(0, 20)); // half-written line
  const t = new UsageTracker({ dirs: [path.join(root, 'projects')] });
  await t.scan();
  assert.strictEqual(t.messageCount, 0);

  fs.appendFileSync(file, full.slice(20) + '\n');
  await t.scan();
  assert.strictEqual(t.messageCount, 1);

  fs.appendFileSync(file, line(now, 'msg_2', 'r2', U(1, 1)) + '\n');
  await t.scan();
  await t.scan(); // no-op
  assert.strictEqual(t.messageCount, 2);
  assert.strictEqual(totalOf(t.allTime), 17);
});

test('missing dirs are fine', async () => {
  const t = new UsageTracker({ dirs: ['/definitely/not/here'] });
  await t.scan();
  assert.strictEqual(t.summary().messages, 0);
});

test('default dirs honor CLAUDE_CONFIG_DIR', () => {
  const dirs = defaultLogDirs({ CLAUDE_CONFIG_DIR: '/a,/b' }, '/home/x');
  assert.deepStrictEqual(dirs.slice(0, 2), ['/a/projects', '/b/projects']);
  assert.ok(dirs.includes('/home/x/.claude/projects'));
});

test('formatTokens', () => {
  assert.strictEqual(formatTokens(999), '999');
  assert.strictEqual(formatTokens(1234), '1.23K');
  assert.strictEqual(formatTokens(45_600_000), '45.6M');
  assert.strictEqual(formatTokens(2_100_000_000), '2.10B');
});
