import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, copyFileSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { openDb, migrate } from '../server/db.js';
import { createApp } from '../server/app.js';

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'server', 'migrations');
const tempDirs = [];
after(() => tempDirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

// Applies only the real migration files up to and including `last`, the way production
// got them one release at a time. Running migrate() with the full folder later applies the rest.
function migrateUpTo(db, last) {
  const dir = mkdtempSync(join(tmpdir(), 'lead-desk-migrations-'));
  tempDirs.push(dir);
  for (const f of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql') && f <= last)) {
    copyFileSync(join(MIGRATIONS, f), join(dir, f));
  }
  migrate(db, dir);
}

function seedLead(db) {
  db.prepare("INSERT INTO users (id, name, email, role, team) VALUES (1, 'Admin', 'admin@test.example', 'admin', 'sales')").run();
  return Number(db.prepare("INSERT INTO leads (name, email, message) VALUES ('A', 'a@mail.example', 'Hi')").run().lastInsertRowid);
}

async function getLead(db, id) {
  const server = await new Promise((resolve) => {
    const s = createApp({ db, mailer: { async send() {} } }).listen(0, () => resolve(s));
  });
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/leads/${id}`, { headers: { 'x-user-id': '1' } });
    return { status: res.status, body: await res.json() };
  } finally {
    await new Promise((r) => server.close(r));
  }
}

test('notes written before the content column was added still show their text after all migrations', async () => {
  const db = openDb(':memory:');
  migrateUpTo(db, '002_notes.sql');
  const leadId = seedLead(db);
  db.prepare("INSERT INTO notes (lead_id, author_id, body) VALUES (?, 1, 'Called, waiting on a reply.')").run(leadId);

  migrate(db); // the remaining migrations, as on the next deploy

  const res = await getLead(db, leadId);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.notes.map((n) => n.text), ['Called, waiting on a reply.']);
});

test('the backfill does not overwrite notes that already have content', async () => {
  const db = openDb(':memory:');
  // Production today: 001 to 004 applied, so notes added through the app since 003 have content.
  migrateUpTo(db, '004_notes_lead_id_index.sql');
  const leadId = seedLead(db);
  const insert = db.prepare('INSERT INTO notes (lead_id, author_id, body, content) VALUES (?, 1, ?, ?)');
  insert.run(leadId, 'old body', 'Newer, longer content'); // content differs from body: must be kept
  insert.run(leadId, 'Only in body', null); // lost by 003: must be filled

  migrate(db);

  assert.deepEqual(
    db.prepare('SELECT body, content FROM notes ORDER BY id').all().map((r) => ({ ...r })),
    [
      { body: 'old body', content: 'Newer, longer content' },
      { body: 'Only in body', content: 'Only in body' },
    ],
  );
});
