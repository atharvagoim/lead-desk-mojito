// Production (AWS Lambda) runs in UTC whatever the region, so pin the clock zone
// before any Date is created. The digest window must not depend on it.
process.env.TZ = 'UTC';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, migrate } from '../server/db.js';
import { runDigest } from '../server/lib/digest.js';

// The scheduler runs at 9:00 AM IST on 23 Dec, so the digest covers 22 Dec IST.
const NOW = new Date('2026-12-23T09:00:00+05:30');

async function digestIds(createdAtList) {
  const db = openDb(':memory:');
  migrate(db);
  const insert = db.prepare("INSERT INTO leads (name, email, message, created_at) VALUES (?, ?, 'Hi', ?)");
  for (const at of createdAtList) insert.run(at, `${at}@mail.example`, new Date(at).toISOString());
  const mailer = { async send() {} };
  const result = await runDigest(db, mailer, NOW);
  return result.leads.map((l) => l.name);
}

test('digest includes a lead from 2:00 AM IST yesterday when the server runs in UTC', async () => {
  const names = await digestIds(['2026-12-22T02:00:00+05:30']);
  assert.deepEqual(names, ['2026-12-22T02:00:00+05:30']);
});

test('digest covers exactly 00:00 to 23:59 IST yesterday', async () => {
  const names = await digestIds([
    '2026-12-21T23:59:59.999+05:30', // day before: excluded
    '2026-12-22T00:00:00.000+05:30', // first moment: included
    '2026-12-22T23:59:00.000+05:30', // 23:59: included
    '2026-12-22T23:59:59.999+05:30', // last moment: included
    '2026-12-23T00:00:00.000+05:30', // today: excluded
  ]);
  assert.deepEqual(names, [
    '2026-12-22T00:00:00.000+05:30',
    '2026-12-22T23:59:00.000+05:30',
    '2026-12-22T23:59:59.999+05:30',
  ]);
});
