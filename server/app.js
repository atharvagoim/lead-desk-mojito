import express from 'express';
import { createMailer } from './lib/mailer.js';
import { leadScope } from './lib/access.js';
import { runDigest } from './lib/digest.js';

const TEAMS = ['sales', 'accounts'];
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function createApp({ db, mailer = createMailer(db), clock = () => new Date() } = {}) {
  const app = express();
  app.use(express.json());

  function currentUser(req) {
    const id = Number(req.get('x-user-id'));
    if (!id) return null;
    return db.prepare('SELECT * FROM users WHERE id = ?').get(id) ?? null;
  }

  function requireUser(req, res, next) {
    const user = currentUser(req);
    if (!user) return res.status(401).json({ error: 'Not signed in' });
    req.user = user;
    next();
  }

  app.get('/api/health', (req, res) => res.json({ ok: true }));

  app.get('/api/users', (req, res) => {
    res.json(db.prepare('SELECT id, name, role, team FROM users ORDER BY id').all());
  });

  // Public enquiry form.
  app.post('/api/leads', async (req, res) => {
    const { name, email, phone, message, team, submission_id } = req.body ?? {};
    if (!name?.trim() || !email?.includes('@') || !message?.trim()) {
      return res.status(400).json({ error: 'Name, a valid email and a message are required' });
    }
    const leadTeam = TEAMS.includes(team) ? team : 'sales';
    const submissionId = submission_id || null; // '' would otherwise make every blank id a "repeat"

    // Save first. A repeat of the same submission (double tap, retry, possibly on another
    // Lambda copy) hits the unique index and inserts nothing, without a check-then-insert race.
    const result = db
      .prepare(
        `INSERT INTO leads (name, email, phone, message, team, submission_id) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (submission_id) DO NOTHING`,
      )
      .run(name.trim(), email.trim(), phone ?? null, message.trim(), leadTeam, submissionId);

    if (result.changes === 0) {
      const original = db.prepare('SELECT id FROM leads WHERE submission_id = ?').get(submissionId);
      return res.status(200).json({ id: original.id });
    }

    // The lead is saved, so a failed thank-you email must not turn into an error for the visitor
    // (they would send the form again). Log it instead.
    try {
      await mailer.send({
        to: email,
        subject: 'Thanks for your enquiry',
        body: `Hi ${name.trim()}, thanks for getting in touch. Our ${leadTeam} team will reply shortly.`,
      });
    } catch (err) {
      console.error(`Thank-you email for lead ${result.lastInsertRowid} failed:`, err);
    }

    res.status(201).json({ id: Number(result.lastInsertRowid) });
  });

  // Counted from the database, so every Lambda copy agrees. The day is the current IST day,
  // with an explicit offset so the server's timezone (UTC on Lambda) does not matter.
  app.get('/api/stats', (req, res) => {
    const ymd = new Date(clock().getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
    const start = new Date(`${ymd}T00:00:00+05:30`);
    const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
    const { leadsToday } = db
      .prepare('SELECT COUNT(*) AS leadsToday FROM leads WHERE created_at >= ? AND created_at < ?')
      .get(start.toISOString(), end.toISOString());
    res.json({ leadsToday });
  });

  app.get('/api/leads', requireUser, (req, res) => {
    const scope = leadScope(req.user);
    // One query: each extra query is a ~10 ms round trip to the hosted database.
    const rows = db
      .prepare(
        `SELECT leads.*, owner.name AS owner_name, COUNT(notes.id) AS notes_count
         FROM leads
         LEFT JOIN users AS owner ON owner.id = leads.owner_id
         LEFT JOIN notes ON notes.lead_id = leads.id
         WHERE ${scope.where}
         GROUP BY leads.id
         ORDER BY leads.created_at DESC`,
      )
      .all(...scope.params);

    res.json(rows);
  });

  app.get('/api/leads/:id', requireUser, (req, res) => {
    // Leads outside the user's scope are reported as not found, so their existence is not revealed.
    const scope = leadScope(req.user);
    const lead = db
      .prepare(`SELECT * FROM leads WHERE leads.id = ? AND (${scope.where})`)
      .get(Number(req.params.id), ...scope.params);
    if (!lead) return res.status(404).json({ error: 'Lead not found' });

    const notes = db
      .prepare(
        `SELECT notes.id, notes.content AS text, notes.created_at, users.name AS author
         FROM notes JOIN users ON users.id = notes.author_id
         WHERE notes.lead_id = ? ORDER BY notes.created_at`,
      )
      .all(lead.id);

    res.json({ ...lead, notes });
  });

  app.post('/api/leads/:id/notes', requireUser, (req, res) => {
    const text = req.body?.text?.trim();
    if (!text) return res.status(400).json({ error: 'Note text is required' });
    const scope = leadScope(req.user);
    const lead = db
      .prepare(`SELECT id FROM leads WHERE leads.id = ? AND (${scope.where})`)
      .get(Number(req.params.id), ...scope.params);
    if (!lead) return res.status(404).json({ error: 'Lead not found' });

    const result = db
      .prepare('INSERT INTO notes (lead_id, author_id, body, content) VALUES (?, ?, ?, ?)')
      .run(lead.id, req.user.id, text, text);
    res.status(201).json({ id: Number(result.lastInsertRowid) });
  });

  // Called by the scheduler every morning at 9:00 AM IST.
  app.post('/api/internal/digest', async (req, res) => {
    res.json(await runDigest(db, mailer, clock()));
  });

  return app;
}
