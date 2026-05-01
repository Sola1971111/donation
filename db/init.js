// backend/db/init.js
// Initializes SQLite database, creates tables, seeds initial data

const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const path = require('path');

const dbPath = path.join(__dirname, '..', 'kindred.db');
const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS campaigns (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      story TEXT NOT NULL,
      creator TEXT NOT NULL,
      category TEXT NOT NULL,
      image_filename TEXT,
      gradient TEXT DEFAULT 'linear-gradient(135deg, #E85D2C 0%, #F4A85F 100%)',
      goal INTEGER NOT NULL,
      raised INTEGER NOT NULL DEFAULT 0,
      days_left INTEGER NOT NULL DEFAULT 30,
      urgent INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_threads (
      id TEXT PRIMARY KEY,
      visitor_name TEXT,
      visitor_email TEXT,
      last_message_at INTEGER NOT NULL,
      unread_admin INTEGER NOT NULL DEFAULT 0,
      unread_visitor INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      sender TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (thread_id) REFERENCES chat_threads(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_chat_messages_thread ON chat_messages(thread_id);

    CREATE TABLE IF NOT EXISTS donations (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      donor_name TEXT NOT NULL,
      email TEXT NOT NULL,
      amount INTEGER NOT NULL,
      message TEXT,
      anonymous INTEGER NOT NULL DEFAULT 0,
      receipt_filename TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at INTEGER NOT NULL,
      approved_at INTEGER,
      rejected_at INTEGER,
      FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_donations_campaign ON donations(campaign_id);
    CREATE INDEX IF NOT EXISTS idx_donations_status ON donations(status);
  `);
}

function seedAdmin() {
  const username = process.env.ADMIN_USERNAME;
  const password = process.env.ADMIN_PASSWORD;
  if (!username || !password) {
    console.error('⚠️  ADMIN_USERNAME or ADMIN_PASSWORD missing in .env');
    return;
  }
  const exists = db.prepare('SELECT id FROM admins WHERE username = ?').get(username);
  if (exists) return;

  const hash = bcrypt.hashSync(password, 10);
  db.prepare('INSERT INTO admins (username, password_hash, created_at) VALUES (?, ?, ?)')
    .run(username, hash, Date.now());
  console.log(`✓ Admin "${username}" created`);
}

function seedBankSettings() {
  const exists = db.prepare("SELECT value FROM settings WHERE key = 'bank'").get();
  if (exists) return;
  const bank = {
    bankName: 'GTBank',
    accountName: 'Kindred Foundation',
    accountNumber: '0123456789',
    routingCode: '',
    reference: 'Use your full name + campaign title as reference',
    notes: 'Please upload your transfer receipt below after sending payment. Your donation will reflect on the campaign once approved by our team (usually within 24 hours).'
  };
  db.prepare("INSERT INTO settings (key, value) VALUES ('bank', ?)")
    .run(JSON.stringify(bank));
  console.log('✓ Default bank settings seeded');
}

function seedCampaigns() {
  const count = db.prepare('SELECT COUNT(*) AS n FROM campaigns').get().n;
  if (count > 0) return;

  const samples = [
    {
      id: 'c1', title: 'Help Amaru get the surgery he needs',
      category: 'Medical',
      gradient: 'linear-gradient(135deg, #E85D2C 0%, #F4A85F 100%)',
      goal: 5000000, raised: 0, days_left: 5, urgent: 1,
      story: 'Amaru is 7 years old and was born with a heart condition that requires urgent corrective surgery. His family has exhausted their savings on initial treatments. Every donation brings him closer to the procedure that will let him run, play, and grow up like any other child.',
      creator: 'Maria Quispe'
    },
    {
      id: 'c2', title: 'Coral nursery for the Mesoamerican reef',
      category: 'Environment',
      gradient: 'linear-gradient(135deg, #2D5840 0%, #88B59B 100%)',
      goal: 15000000, raised: 0, days_left: 28, urgent: 0,
      story: 'We are building underwater coral nurseries to restore 5 hectares of dying reef in Belize. Funds cover dive equipment, coral fragments, monitoring stations, and training for 12 local marine biologists.',
      creator: 'Reef Restoration Collective'
    },
    {
      id: 'c3', title: 'A graphic novel about queer joy in 1920s Harlem',
      category: 'Creative',
      gradient: 'linear-gradient(135deg, #4A3F8A 0%, #B89BC9 100%)',
      goal: 2000000, raised: 0, days_left: 45, urgent: 0,
      story: 'A 240-page illustrated novel celebrating Black queer life during the Harlem Renaissance. Three years in the making. Funds cover printing, distribution, and paying our team of artists fairly.',
      creator: 'Jordan Reyes'
    },
    {
      id: 'c4', title: 'A library on wheels for rural Kenya',
      category: 'Education',
      gradient: 'linear-gradient(135deg, #E8B547 0%, #F4D88A 100%)',
      goal: 3000000, raised: 0, days_left: 14, urgent: 0,
      story: 'A converted truck carrying 3,000 books to 24 villages in Kenya weekly. We need funds for the vehicle conversion, initial book stock, and a salary for our librarian-driver for the first year.',
      creator: 'Wanjiru Kamau'
    }
  ];

  const stmt = db.prepare(`
    INSERT INTO campaigns (id, title, story, creator, category, gradient, goal, raised, days_left, urgent, created_at)
    VALUES (@id, @title, @story, @creator, @category, @gradient, @goal, @raised, @days_left, @urgent, @created_at)
  `);
  const now = Date.now();
  for (const c of samples) stmt.run({ ...c, created_at: now });
  console.log(`✓ Seeded ${samples.length} sample campaigns`);
}

function init() {
  initSchema();
  seedAdmin();
  seedBankSettings();
  seedCampaigns();
}

module.exports = { db, init };
