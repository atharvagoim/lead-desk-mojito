import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, addUser } from './helpers.js';

const ADMIN = 1;
const SALES_MANAGER = 2;
const ACCOUNTS_MANAGER = 3;
const SALES_MEMBER = 4;
const SALES_COLLEAGUE = 5;
const ACCOUNTS_MEMBER = 6;

let t;
let lead; // name -> id

beforeEach(async () => {
  t = await startTestServer();
  addUser(t.db, { id: ADMIN, role: 'admin', team: 'sales' });
  addUser(t.db, { id: SALES_MANAGER, role: 'manager', team: 'sales' });
  addUser(t.db, { id: ACCOUNTS_MANAGER, role: 'manager', team: 'accounts' });
  addUser(t.db, { id: SALES_MEMBER, role: 'member', team: 'sales' });
  addUser(t.db, { id: SALES_COLLEAGUE, role: 'member', team: 'sales' });
  addUser(t.db, { id: ACCOUNTS_MEMBER, role: 'member', team: 'accounts' });

  const insert = t.db.prepare(
    "INSERT INTO leads (name, email, message, team, owner_id, created_at) VALUES (?, 'x@mail.example', 'Hi', ?, ?, ?)",
  );
  lead = {};
  [
    ['sales-mine', 'sales', SALES_MEMBER],
    ['sales-colleague', 'sales', SALES_COLLEAGUE],
    ['sales-unassigned', 'sales', null],
    ['accounts-assigned', 'accounts', ACCOUNTS_MEMBER],
    ['accounts-unassigned', 'accounts', null],
  ].forEach(([name, team, owner], i) => {
    lead[name] = Number(insert.run(name, team, owner, `2026-12-0${i + 1}T10:00:00.000Z`).lastInsertRowid);
  });
});

afterEach(() => t.close());

async function listNames(userId) {
  const res = await t.request('/api/leads', { userId });
  assert.equal(res.status, 200);
  return res.body.map((l) => l.name).sort();
}

const open = (userId, name) => t.request(`/api/leads/${lead[name]}`, { userId });
const addNote = (userId, name) =>
  t.request(`/api/leads/${lead[name]}/notes`, { method: 'POST', userId, body: { text: 'note' } });
const notesOn = (name) => t.db.prepare('SELECT COUNT(*) AS n FROM notes WHERE lead_id = ?').get(lead[name]).n;

// ---- Access that must be refused ----

test('a sales manager does not see accounts leads in the list', async () => {
  assert.deepEqual(await listNames(SALES_MANAGER), ['sales-colleague', 'sales-mine', 'sales-unassigned']);
});

test('a sales manager cannot open an accounts lead', async () => {
  const res = await open(SALES_MANAGER, 'accounts-assigned');
  assert.equal(res.status, 404);
  assert.deepEqual(res.body, { error: 'Lead not found' });
});

test('a sales manager cannot add a note to an accounts lead', async () => {
  const res = await addNote(SALES_MANAGER, 'accounts-assigned');
  assert.equal(res.status, 404);
  assert.equal(notesOn('accounts-assigned'), 0);
});

test("a member cannot open a colleague's lead", async () => {
  const res = await open(SALES_MEMBER, 'sales-colleague');
  assert.equal(res.status, 404);
  assert.deepEqual(res.body, { error: 'Lead not found' });
});

test("a member cannot add a note to a colleague's lead", async () => {
  const res = await addNote(SALES_MEMBER, 'sales-colleague');
  assert.equal(res.status, 404);
  assert.equal(notesOn('sales-colleague'), 0);
});

test("a member cannot open or add a note to another team's unassigned lead", async () => {
  assert.equal((await open(SALES_MEMBER, 'accounts-unassigned')).status, 404);
  assert.equal((await addNote(SALES_MEMBER, 'accounts-unassigned')).status, 404);
  assert.equal(notesOn('accounts-unassigned'), 0);
});

// ---- Access that must still work ----

test('an admin can list, open and add notes to every lead', async () => {
  assert.deepEqual(await listNames(ADMIN), Object.keys(lead).sort());
  for (const name of Object.keys(lead)) {
    assert.equal((await open(ADMIN, name)).status, 200, name);
    assert.equal((await addNote(ADMIN, name)).status, 201, name);
  }
});

test('a manager can list, open and add notes to every lead in their own team', async () => {
  for (const name of ['sales-mine', 'sales-colleague', 'sales-unassigned']) {
    assert.equal((await open(SALES_MANAGER, name)).status, 200, name);
    assert.equal((await addNote(SALES_MANAGER, name)).status, 201, name);
  }
  assert.deepEqual(await listNames(ACCOUNTS_MANAGER), ['accounts-assigned', 'accounts-unassigned']);
  for (const name of ['accounts-assigned', 'accounts-unassigned']) {
    assert.equal((await open(ACCOUNTS_MANAGER, name)).status, 200, name);
    assert.equal((await addNote(ACCOUNTS_MANAGER, name)).status, 201, name);
  }
});

test("a member can list, open and add notes to their own and their team's unassigned leads", async () => {
  assert.deepEqual(await listNames(SALES_MEMBER), ['sales-mine', 'sales-unassigned']);
  for (const name of ['sales-mine', 'sales-unassigned']) {
    const res = await open(SALES_MEMBER, name);
    assert.equal(res.status, 200, name);
    assert.equal(res.body.name, name);
    assert.equal((await addNote(SALES_MEMBER, name)).status, 201, name);
  }
  const detail = await open(SALES_MEMBER, 'sales-mine');
  assert.deepEqual(detail.body.notes.map((n) => n.text), ['note']);
});

test('a lead that does not exist is still 404', async () => {
  assert.equal((await t.request('/api/leads/9999', { userId: ADMIN })).status, 404);
  assert.equal((await t.request('/api/leads/9999/notes', { method: 'POST', userId: ADMIN, body: { text: 'x' } })).status, 404);
});
