import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, copyFileSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { openDb, migrate } from '../server/db.js';
import { createApp } from '../server/app.js';
import { createMailer } from '../server/lib/mailer.js';

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'server', 'migrations');
const tempDirs = [];
after(() => tempDirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function freshDb() {
  const db = openDb(':memory:');
  migrate(db);
  return db;
}

// One copy of the API on a random port, like one Lambda instance sharing the hosted database.
async function startInstance(db, mailer = createMailer(db, { delayMs: 5 })) {
  const server = await new Promise((resolve) => {
    const s = createApp({ db, mailer }).listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    postLead: async (body) => {
      const res = await fetch(`${base}/api/leads`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: res.status, body: await res.json() };
    },
    close: () => new Promise((r) => server.close(r)),
  };
}

const count = (db, table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
const enquiry = (extra = {}) => ({ name: 'Priya', email: 'priya@mail.example', message: 'Need a quote', ...extra });

test('two simultaneous sends with the same submission_id create one lead and one email', async () => {
  const db = freshDb();
  // Two instances, so the fix cannot rely on memory inside one process.
  const a = await startInstance(db);
  const b = await startInstance(db);
  try {
    const [first, second] = await Promise.all([
      a.postLead(enquiry({ submission_id: 'sub-123' })),
      b.postLead(enquiry({ submission_id: 'sub-123' })),
    ]);
    assert.equal(count(db, 'leads'), 1, 'leads');
    assert.equal(count(db, 'outbox'), 1, 'thank-you emails');
    // Both taps look successful to the visitor and point at the same lead.
    assert.ok(first.status >= 200 && first.status < 300, `first status ${first.status}`);
    assert.ok(second.status >= 200 && second.status < 300, `second status ${second.status}`);
    assert.equal(first.body.id, second.body.id);
    assert.deepEqual([first.status, second.status].sort(), [200, 201]);
  } finally {
    await a.close();
    await b.close();
  }
});

test('a repeat that arrives later returns the original lead id without another email', async () => {
  const db = freshDb();
  const a = await startInstance(db);
  try {
    const first = await a.postLead(enquiry({ submission_id: 'sub-456' }));
    const repeat = await a.postLead(enquiry({ submission_id: 'sub-456' }));
    assert.equal(first.status, 201);
    assert.equal(repeat.status, 200);
    assert.equal(repeat.body.id, first.body.id);
    assert.equal(count(db, 'leads'), 1);
    assert.equal(count(db, 'outbox'), 1);
  } finally {
    await a.close();
  }
});

test('enquiries without a submission_id still each create a lead and an email', async () => {
  const db = freshDb();
  const a = await startInstance(db);
  try {
    const results = await Promise.all([
      a.postLead(enquiry()),
      a.postLead(enquiry()),
      a.postLead(enquiry({ submission_id: null })),
      a.postLead(enquiry({ submission_id: '' })),
    ]);
    assert.deepEqual(results.map((r) => r.status), [201, 201, 201, 201]);
    assert.equal(new Set(results.map((r) => r.body.id)).size, 4);
    assert.equal(count(db, 'leads'), 4);
    assert.equal(count(db, 'outbox'), 4);
  } finally {
    await a.close();
  }
});

test('different submission_ids create separate leads', async () => {
  const db = freshDb();
  const a = await startInstance(db);
  try {
    await Promise.all([a.postLead(enquiry({ submission_id: 'one' })), a.postLead(enquiry({ submission_id: 'two' }))]);
    assert.equal(count(db, 'leads'), 2);
    assert.equal(count(db, 'outbox'), 2);
  } finally {
    await a.close();
  }
});

test('if the thank-you email fails, the lead is still saved and the visitor sees success', async (t) => {
  const db = freshDb();
  const logged = [];
  t.mock.method(console, 'error', (...args) => logged.push(args));
  const failingMailer = { async send() { throw new Error('provider down'); } };
  const a = await startInstance(db, failingMailer);
  try {
    const res = await a.postLead(enquiry({ submission_id: 'sub-789' }));
    assert.equal(res.status, 201);
    assert.equal(count(db, 'leads'), 1);
    assert.equal(logged.length, 1, 'the failure is logged');
    assert.match(String(logged[0].join(' ')), /provider down/);
  } finally {
    await a.close();
  }
});

test('the unique index migration keeps every lead when duplicates already exist', () => {
  const db = openDb(':memory:');
  // Production before this fix: 001 to 005 applied, duplicates already saved.
  const dir = mkdtempSync(join(tmpdir(), 'lead-desk-migrations-'));
  tempDirs.push(dir);
  for (const f of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql') && f <= '005_backfill_notes_content.sql')) {
    copyFileSync(join(MIGRATIONS, f), join(dir, f));
  }
  migrate(db, dir);
  const insert = db.prepare("INSERT INTO leads (name, email, message, submission_id) VALUES (?, 'x@mail.example', 'Hi', ?)");
  for (const [name, sub] of [
    ['dup-a-first', 'a'],
    ['no-sub-1', null],
    ['dup-a-second', 'a'],
    ['single-b', 'b'],
    ['dup-a-third', 'a'],
    ['no-sub-2', null],
  ]) insert.run(name, sub);

  const ran = migrate(db); // the new migration, as on the next deploy
  assert.equal(ran.length, 1, `ran: ${ran.join(', ')}`);

  assert.deepEqual(
    db.prepare('SELECT name, submission_id FROM leads ORDER BY id').all().map((r) => ({ ...r })),
    [
      { name: 'dup-a-first', submission_id: 'a' }, // the earliest copy keeps its id
      { name: 'no-sub-1', submission_id: null },
      { name: 'dup-a-second', submission_id: null },
      { name: 'single-b', submission_id: 'b' },
      { name: 'dup-a-third', submission_id: null },
      { name: 'no-sub-2', submission_id: null },
    ],
  );
  assert.throws(() => insert.run('dup-a-again', 'a'), /UNIQUE constraint failed/);
  insert.run('no-sub-3', null); // several leads without a submission_id are still allowed
});
