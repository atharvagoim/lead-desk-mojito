import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, addUser } from './helpers.js';

// Counts every statement the app runs (get/all/run) on this database connection.
function countQueries(db) {
  const counter = { n: 0 };
  const prepare = db.prepare.bind(db);
  db.prepare = (sql) => {
    const stmt = prepare(sql);
    const wrap = (fn) => (...args) => {
      counter.n += 1;
      return fn.apply(stmt, args);
    };
    return { get: wrap(stmt.get), all: wrap(stmt.all), run: wrap(stmt.run) };
  };
  return counter;
}

function addLead(db, { name, ownerId = null, team = 'sales', createdAt }) {
  return Number(
    db
      .prepare("INSERT INTO leads (name, email, message, team, owner_id, created_at) VALUES (?, 'x@mail.example', 'Hi', ?, ?, ?)")
      .run(name, team, ownerId, createdAt).lastInsertRowid,
  );
}

function addNote(db, leadId, authorId) {
  db.prepare("INSERT INTO notes (lead_id, author_id, body, content) VALUES (?, ?, 'n', 'n')").run(leadId, authorId);
}

async function queriesForListing(leadCount) {
  const t = await startTestServer();
  try {
    addUser(t.db, { id: 1, role: 'admin', team: 'sales' });
    for (let i = 0; i < leadCount; i++) {
      const id = addLead(t.db, { name: `L${i}`, ownerId: 1, createdAt: `2026-12-01T00:00:${String(i).padStart(2, '0')}.000Z` });
      addNote(t.db, id, 1);
    }
    const counter = countQueries(t.db);
    const res = await t.request('/api/leads', { userId: 1 });
    assert.equal(res.status, 200);
    assert.equal(res.body.length, leadCount);
    return counter.n;
  } finally {
    await t.close();
  }
}

test('listing leads makes the same number of queries for 1 lead and for 30 leads', async () => {
  const one = await queriesForListing(1);
  const thirty = await queriesForListing(30);
  assert.equal(thirty, one, `1 lead: ${one} queries, 30 leads: ${thirty} queries`);
});

test('listing leads keeps its output: owners, unassigned leads, notes counts, newest first', async () => {
  const t = await startTestServer();
  try {
    addUser(t.db, { id: 1, role: 'admin', team: 'sales' });
    addUser(t.db, { id: 2, role: 'member', team: 'sales' });
    const oldest = addLead(t.db, { name: 'Oldest', ownerId: 2, createdAt: '2026-12-01T10:00:00.000Z' });
    const unassigned = addLead(t.db, { name: 'Unassigned', createdAt: '2026-12-02T10:00:00.000Z' });
    const newest = addLead(t.db, { name: 'Newest', ownerId: 1, team: 'accounts', createdAt: '2026-12-03T10:00:00.000Z' });
    addNote(t.db, oldest, 1);
    addNote(t.db, oldest, 2);
    addNote(t.db, newest, 1);

    const res = await t.request('/api/leads', { userId: 1 });
    assert.equal(res.status, 200);
    const base = { email: 'x@mail.example', phone: null, message: 'Hi', source: 'website', submission_id: null };
    assert.deepEqual(res.body, [
      { id: newest, name: 'Newest', ...base, team: 'accounts', owner_id: 1, created_at: '2026-12-03T10:00:00.000Z', owner_name: 'User 1', notes_count: 1 },
      { id: unassigned, name: 'Unassigned', ...base, team: 'sales', owner_id: null, created_at: '2026-12-02T10:00:00.000Z', owner_name: null, notes_count: 0 },
      { id: oldest, name: 'Oldest', ...base, team: 'sales', owner_id: 2, created_at: '2026-12-01T10:00:00.000Z', owner_name: 'User 2', notes_count: 2 },
    ]);
    // Same fields in the same order as before.
    assert.deepEqual(Object.keys(res.body[0]), [
      'id', 'name', 'email', 'phone', 'message', 'source', 'team', 'owner_id', 'submission_id', 'created_at', 'owner_name', 'notes_count',
    ]);

    // Access filtering still applies: a sales member sees their own and unassigned sales leads only.
    const member = await t.request('/api/leads', { userId: 2 });
    assert.deepEqual(member.body.map((l) => l.name), ['Unassigned', 'Oldest']);
  } finally {
    await t.close();
  }
});
