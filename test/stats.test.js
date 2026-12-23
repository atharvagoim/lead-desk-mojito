// Production (AWS Lambda) runs in UTC whatever the region. The count must not depend on it.
process.env.TZ = 'UTC';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, migrate } from '../server/db.js';
import { createApp } from '../server/app.js';

// Starts one copy of the API on a random port against the given database,
// like one Lambda instance sharing the hosted database with the others.
async function startInstance(db, clock) {
  const mailer = { async send() {} };
  const server = await new Promise((resolve) => {
    const s = createApp({ db, mailer, clock }).listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    get: (path) => fetch(base + path).then((r) => r.json()),
    post: (path, body) =>
      fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    close: () => new Promise((r) => server.close(r)),
  };
}

function freshDb() {
  const db = openDb(':memory:');
  migrate(db);
  return db;
}

test('leads today is the same on every instance that shares the database', async () => {
  const db = freshDb();
  const a = await startInstance(db);
  const b = await startInstance(db);
  try {
    const res = await a.post('/api/leads', { name: 'A', email: 'a@mail.example', message: 'Hi' });
    assert.equal(res.status, 201);
    assert.deepEqual(await a.get('/api/stats'), { leadsToday: 1 });
    assert.deepEqual(await b.get('/api/stats'), { leadsToday: 1 });
  } finally {
    await a.close();
    await b.close();
  }
});

// created_at values around IST midnight between 22 and 23 Dec 2026.
const AROUND_MIDNIGHT = [
  '2026-12-22T23:59:59.999+05:30', // 22 Dec, last moment
  '2026-12-23T00:00:00.000+05:30', // 23 Dec, first moment
  '2026-12-23T05:29:59.999+05:30', // 23 Dec, just before 00:00 UTC
  '2026-12-23T23:59:59.999+05:30', // 23 Dec, last moment
  '2026-12-24T00:00:00.000+05:30', // 24 Dec, first moment
];

async function statsAt(clockIso) {
  const db = freshDb();
  const insert = db.prepare("INSERT INTO leads (name, email, message, created_at) VALUES ('X', 'x@mail.example', 'Hi', ?)");
  for (const at of AROUND_MIDNIGHT) insert.run(new Date(at).toISOString());
  const instance = await startInstance(db, () => new Date(clockIso));
  try {
    return await instance.get('/api/stats');
  } finally {
    await instance.close();
  }
}

test('leads today counts the IST day just after IST midnight', async () => {
  assert.deepEqual(await statsAt('2026-12-23T00:00:00.000+05:30'), { leadsToday: 3 });
});

test('leads today counts the IST day just before IST midnight', async () => {
  assert.deepEqual(await statsAt('2026-12-23T23:59:59.999+05:30'), { leadsToday: 3 });
});

test('leads today counts the previous IST day one millisecond before IST midnight', async () => {
  assert.deepEqual(await statsAt('2026-12-22T23:59:59.999+05:30'), { leadsToday: 1 });
});
