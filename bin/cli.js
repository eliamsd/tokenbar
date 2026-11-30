#!/usr/bin/env node
'use strict';
// Print the same numbers the widget shows, in the terminal.
//   npx tokenbar            -> summary
//   npx tokenbar --no-cache -> exclude cache reads
const { UsageTracker, totalOf, formatTokens } = require('../src/usage');

(async () => {
  const includeCache = !process.argv.includes('--no-cache');
  const t = new UsageTracker();
  await t.scan();
  const s = t.summary();
  if (!s.messages) {
    console.log('No Claude Code usage found in:\n  ' + s.dirs.join('\n  '));
    process.exit(0);
  }
  const rows = [
    ['Last hour', s.hour],
    ['Today', s.today],
    ['This week', s.week],
    ['All time', s.allTime],
  ];
  const pad = (x, n) => String(x).padStart(n);
  console.log(`\n  ${'period'.padEnd(10)}${pad('total', 10)}${pad('input', 10)}${pad('output', 10)}${pad('c.write', 10)}${pad('c.read', 10)}`);
  for (const [label, v] of rows) {
    console.log(
      `  ${label.padEnd(10)}${pad(formatTokens(totalOf(v, includeCache)), 10)}${pad(formatTokens(v.input), 10)}${pad(formatTokens(v.output), 10)}${pad(formatTokens(v.cacheWrite), 10)}${pad(formatTokens(v.cacheRead), 10)}`,
    );
  }
  console.log(`\n  ${s.messages.toLocaleString()} responses across ${s.files} log files${includeCache ? '' : ' (total excludes cache reads)'}\n`);
})();
