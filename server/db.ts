import pg from 'pg';
import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';

// COUNT()/SUM() on integers return int8 and AVG/NUMERIC return numeric; parse both to JS numbers
// so API responses keep the same shape they had under SQLite.
pg.types.setTypeParser(20, (v) => parseInt(v, 10));
pg.types.setTypeParser(1700, (v) => parseFloat(v));

const dbConfig = {
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT) || 5432,
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME || 'goethe_dashboard',
};

export const pool = new pg.Pool({ ...dbConfig, max: 10 });

const txClient = new AsyncLocalStorage<pg.PoolClient>();

/** Convert SQLite-style `?` placeholders to Postgres `$1, $2, ...`, skipping quoted text. */
function toPgSql(sql: string): string {
  let out = '';
  let n = 0;
  let quote: string | null = null;
  for (const ch of sql) {
    if (quote) {
      if (ch === quote) quote = null;
      out += ch;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      out += ch;
    } else if (ch === '?') {
      out += `$${++n}`;
    } else {
      out += ch;
    }
  }
  return out;
}

async function query(sql: string, params: unknown[] = []) {
  const runner = txClient.getStore() ?? pool;
  return runner.query(toPgSql(sql), params);
}

export interface RunResult {
  changes: number;
  lastInsertRowid: number;
}

class Statement {
  constructor(private readonly sql: string) {}

  async get<T = any>(...params: unknown[]): Promise<T | undefined> {
    const res = await query(this.sql, params);
    return res.rows[0] as T | undefined;
  }

  async all<T = any>(...params: unknown[]): Promise<T[]> {
    const res = await query(this.sql, params);
    return res.rows as T[];
  }

  async run(...params: unknown[]): Promise<RunResult> {
    let sql = this.sql.trim().replace(/;$/, '');
    if (/^insert\s/i.test(sql) && !/\breturning\b/i.test(sql)) {
      sql += ' RETURNING id';
    }
    const res = await query(sql, params);
    return { changes: res.rowCount ?? 0, lastInsertRowid: res.rows[0]?.id ?? 0 };
  }
}

/** Async stand-in for the better-sqlite3 API the routes were written against. */
export const db = {
  prepare(sql: string): Statement {
    return new Statement(sql);
  },
  async exec(sql: string): Promise<void> {
    await query(sql);
  },
  /** Runs fn in one Postgres transaction; every db call made inside it uses the same connection. */
  transaction<A extends unknown[], R>(fn: (...args: A) => Promise<R>) {
    return async (...args: A): Promise<R> => {
      if (txClient.getStore()) return fn(...args);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await txClient.run(client, () => fn(...args));
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    };
  },
};

/** Creates the configured database if it does not exist yet (needs CREATEDB on the DB user). */
async function ensureDatabaseExists(): Promise<void> {
  const admin = new pg.Client({ ...dbConfig, database: 'postgres' });
  await admin.connect();
  try {
    const found = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbConfig.database]);
    if (found.rowCount === 0) {
      await admin.query(`CREATE DATABASE "${dbConfig.database.replace(/"/g, '""')}" TEMPLATE template0`);
      console.log(`Created Postgres database ${dbConfig.database}`);
    }
  } finally {
    await admin.end();
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, key] = stored.split(':');
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(key, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export async function initDatabase(): Promise<void> {
  await ensureDatabaseExists();
  await db.exec(`
    CREATE TABLE IF NOT EXISTS branches (
      id SERIAL PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      city TEXT NOT NULL,
      address TEXT NOT NULL,
      phone TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      is_sample INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );

    CREATE TABLE IF NOT EXISTS academic_sessions (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      is_current INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );

    CREATE TABLE IF NOT EXISTS courses (
      id SERIAL PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      department TEXT NOT NULL,
      degree_level TEXT NOT NULL,
      duration TEXT NOT NULL,
      tuition_fee DOUBLE PRECISION NOT NULL DEFAULT 0,
      seats_total INTEGER NOT NULL DEFAULT 40,
      image_url TEXT,
      branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
      is_active INTEGER NOT NULL DEFAULT 1,
      is_sample INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );

    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('super_admin', 'admin', 'counsellor', 'accountant', 'marketing')),
      avatar_url TEXT,
      branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );

    CREATE TABLE IF NOT EXISTS counsellors (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      employee_code TEXT NOT NULL UNIQUE,
      specialization TEXT NOT NULL,
      daily_call_target INTEGER NOT NULL DEFAULT 25,
      monthly_admission_target INTEGER NOT NULL DEFAULT 15,
      branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL,
      is_available INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS lead_sources (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      channel_type TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS campaigns (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      code TEXT NOT NULL UNIQUE,
      source_id INTEGER NOT NULL REFERENCES lead_sources(id) ON DELETE CASCADE,
      budget DOUBLE PRECISION NOT NULL DEFAULT 0,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Active'
    );

    CREATE TABLE IF NOT EXISTS students (
      id SERIAL PRIMARY KEY,
      student_uid TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL,
      alt_phone TEXT,
      dob TEXT,
      gender TEXT,
      city TEXT,
      state TEXT,
      guardian_name TEXT,
      guardian_phone TEXT,
      guardian_relation TEXT,
      previous_institution TEXT,
      qualification TEXT,
      percentage_gpa TEXT,
      entrance_score TEXT,
      is_sample INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
      updated_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );

    CREATE TABLE IF NOT EXISTS leads (
      id SERIAL PRIMARY KEY,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
      branch_id INTEGER REFERENCES branches(id) ON DELETE RESTRICT,
      counsellor_id INTEGER REFERENCES counsellors(id) ON DELETE SET NULL,
      source_id INTEGER REFERENCES lead_sources(id) ON DELETE RESTRICT,
      campaign_id INTEGER REFERENCES campaigns(id) ON DELETE SET NULL,
      session_id INTEGER REFERENCES academic_sessions(id) ON DELETE RESTRICT,
      stage TEXT NOT NULL DEFAULT 'New Lead',
      priority TEXT NOT NULL DEFAULT 'Medium' CHECK(priority IN ('High', 'Medium', 'Low')),
      classification TEXT NOT NULL DEFAULT 'Unclassified' CHECK(classification IN ('Hot', 'Warm', 'Cold', 'Unclassified')),
      lead_score INTEGER NOT NULL DEFAULT 50,
      lost_reason TEXT,
      notes TEXT,
      last_contacted_at TEXT,
      next_followup_at TEXT,
      is_sample INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
      updated_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );

    -- A lead can be interested in several courses; leads.course_id stays the primary one
    CREATE TABLE IF NOT EXISTS lead_courses (
      lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
      PRIMARY KEY (lead_id, course_id)
    );

    CREATE TABLE IF NOT EXISTS follow_up_tasks (
      id SERIAL PRIMARY KEY,
      lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
      counsellor_id INTEGER REFERENCES counsellors(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      task_type TEXT NOT NULL CHECK(task_type IN ('Call', 'WhatsApp', 'Email', 'Counselling Session', 'Document Check')),
      due_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending', 'Completed', 'Overdue', 'Escalated')),
      priority TEXT NOT NULL DEFAULT 'Medium' CHECK(priority IN ('High', 'Medium', 'Low')),
      outcome_notes TEXT,
      escalated_to_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      escalation_reason TEXT,
      completed_at TEXT,
      is_sample INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );

    CREATE TABLE IF NOT EXISTS communication_logs (
      id SERIAL PRIMARY KEY,
      lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      channel TEXT NOT NULL CHECK(channel IN ('WhatsApp', 'Email', 'Call', 'SMS')),
      direction TEXT NOT NULL DEFAULT 'Outbound' CHECK(direction IN ('Outbound', 'Inbound')),
      subject TEXT,
      message_body TEXT NOT NULL,
      duration_seconds INTEGER,
      call_outcome TEXT,
      status TEXT NOT NULL DEFAULT 'Sent' CHECK(status IN ('Sent', 'Delivered', 'Logged', 'Failed')),
      is_sample INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );

    CREATE TABLE IF NOT EXISTS applications (
      id SERIAL PRIMARY KEY,
      lead_id INTEGER NOT NULL UNIQUE REFERENCES leads(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
      application_no TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'Draft' CHECK(status IN ('Draft', 'Submitted', 'Under Review', 'Approved', 'Rejected')),
      submitted_at TEXT,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );

    CREATE TABLE IF NOT EXISTS documents (
      id SERIAL PRIMARY KEY,
      lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
      doc_type TEXT NOT NULL,
      file_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending', 'Verified', 'Rejected')),
      verified_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      uploaded_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );

    CREATE TABLE IF NOT EXISTS payments (
      id SERIAL PRIMARY KEY,
      lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
      receipt_no TEXT NOT NULL UNIQUE,
      payment_type TEXT NOT NULL CHECK(payment_type IN ('Application Fee', 'Registration Deposit', 'Tuition Installment')),
      amount DOUBLE PRECISION NOT NULL,
      currency TEXT NOT NULL DEFAULT 'INR',
      status TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending', 'Paid', 'Refunded')),
      payment_method TEXT,
      paid_at TEXT
    );

    CREATE TABLE IF NOT EXISTS admission_history (
      id SERIAL PRIMARY KEY,
      lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
      from_stage TEXT,
      to_stage TEXT NOT NULL,
      changed_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      note TEXT,
      created_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );

    CREATE TABLE IF NOT EXISTS ai_prompt_templates (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL CHECK(category IN ('WhatsApp', 'Call Script', 'Objection Handling', 'Lead Classification', 'Profile Summary', 'Next Action')),
      system_prompt TEXT NOT NULL,
      user_prompt_template TEXT NOT NULL,
      is_default INTEGER NOT NULL DEFAULT 0,
      updated_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      updated_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );

    CREATE TABLE IF NOT EXISTS message_templates (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      channel TEXT NOT NULL CHECK(channel IN ('WhatsApp', 'Email')),
      subject TEXT,
      body TEXT NOT NULL,
      category TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('overdue', 'assignment', 'escalation', 'admission', 'system')),
      is_read INTEGER NOT NULL DEFAULT 0,
      link_tab TEXT,
      related_lead_id INTEGER REFERENCES leads(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      user_name TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      details TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );

    CREATE TABLE IF NOT EXISTS notification_settings (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      overdue_alert_hours INTEGER NOT NULL DEFAULT 4,
      auto_escalate_hours INTEGER NOT NULL DEFAULT 48,
      whatsapp_enabled INTEGER NOT NULL DEFAULT 1,
      email_enabled INTEGER NOT NULL DEFAULT 1,
      daily_digest_enabled INTEGER NOT NULL DEFAULT 1,
      whatsapp_business_number TEXT NOT NULL DEFAULT '+91 98351 44210',
      smtp_sender_email TEXT NOT NULL DEFAULT 'admissions@goethekolleg.com'
    );

    -- Roles: super_admin, admin, counsellor, accountant, marketing.
    -- Older databases used admissions_manager (now admin) and viewer (now a disabled accountant).
    ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
    UPDATE users SET role = 'admin' WHERE role = 'admissions_manager';
    UPDATE users SET role = 'accountant', is_active = 0 WHERE role = 'viewer';
    ALTER TABLE users ADD CONSTRAINT users_role_check
      CHECK (role IN ('super_admin', 'admin', 'counsellor', 'accountant', 'marketing'));

    -- Deleting a staff user keeps the messages they logged (author shown as "Deleted user")
    ALTER TABLE communication_logs ALTER COLUMN user_id DROP NOT NULL;
    ALTER TABLE communication_logs DROP CONSTRAINT IF EXISTS communication_logs_user_id_fkey;
    ALTER TABLE communication_logs ADD CONSTRAINT communication_logs_user_id_fkey
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;

    -- Campus, lead source and academic session are optional on a lead
    ALTER TABLE leads ALTER COLUMN branch_id DROP NOT NULL;
    ALTER TABLE leads ALTER COLUMN source_id DROP NOT NULL;
    ALTER TABLE leads ALTER COLUMN session_id DROP NOT NULL;
    UPDATE courses SET name = 'NOT SPECIFIED' WHERE code = 'CONTACT-UNDECIDED' AND name = 'Undecided';
    ALTER TABLE students ADD COLUMN IF NOT EXISTS occupation TEXT NOT NULL DEFAULT 'Student'
      CHECK (occupation IN ('Student', 'Working Professional'));
    ALTER TABLE students ADD COLUMN IF NOT EXISTS country TEXT NOT NULL DEFAULT 'India';
    ALTER TABLE leads ADD COLUMN IF NOT EXISTS created_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
    UPDATE leads l SET created_by = h.changed_by_user_id
      FROM admission_history h
      WHERE l.created_by IS NULL AND h.lead_id = l.id AND h.from_stage IS NULL
        AND h.changed_by_user_id IS NOT NULL AND EXISTS (SELECT 1 FROM users u WHERE u.id = h.changed_by_user_id);
    CREATE INDEX IF NOT EXISTS idx_leads_created_by ON leads(created_by);

    INSERT INTO lead_courses (lead_id, course_id)
      SELECT id, course_id FROM leads
      ON CONFLICT DO NOTHING;
    CREATE INDEX IF NOT EXISTS idx_lead_courses_course ON lead_courses(course_id);

    CREATE INDEX IF NOT EXISTS idx_leads_stage ON leads(stage);
    CREATE INDEX IF NOT EXISTS idx_leads_counsellor ON leads(counsellor_id);
    CREATE INDEX IF NOT EXISTS idx_leads_sample ON leads(is_sample);
    CREATE INDEX IF NOT EXISTS idx_tasks_due ON follow_up_tasks(due_at);
    CREATE INDEX IF NOT EXISTS idx_students_phone ON students(phone);
    CREATE INDEX IF NOT EXISTS idx_students_email ON students(email);
  `);

  const userCount = (await db.prepare('SELECT COUNT(*) as cnt FROM users').get<{ cnt: number }>())!.cnt;
  if (userCount === 0) {
    await seedInitialData();
  }
}

async function seedInitialData(): Promise<void> {
  const tx = db.transaction(async () => {
    // 1. Goethe Kolleg Branches
    const insertBranch = db.prepare(`
      INSERT INTO branches (code, name, city, address, phone, is_active, is_sample)
      VALUES (?, ?, ?, ?, ?, 1, 1)
    `);
    const b1 = (await insertBranch.run('JSR', 'Jamshedpur Main Campus', 'Jamshedpur', 'Bistupur Main Road, Jamshedpur, Jharkhand', '+91 657 242-8810')).lastInsertRowid;
    const b2 = (await insertBranch.run('RNC', 'Ranchi Study Center', 'Ranchi', 'Circular Road, Lalpur, Ranchi, Jharkhand', '+91 651 256-4419')).lastInsertRowid;
    const b3 = (await insertBranch.run('ONL', 'Goethe Kolleg Online Academy', 'Live Global', 'Interactive Virtual Classrooms (India & Europe)', '+91 98351 44210')).lastInsertRowid;

    // 2. Academic Sessions / Batches
    const insertSession = db.prepare(`
      INSERT INTO academic_sessions (name, start_date, end_date, is_current) VALUES (?, ?, ?, ?)
    `);
    await insertSession.run('2026-27 Winter Batch', '2026-11-01', '2027-04-30', 1);
    await insertSession.run('2027 Spring Intake', '2027-03-01', '2027-08-31', 0);

    // 3. Official Courses from https://goethekolleg.com/courses/ with exact mapped images
    const insertCourse = db.prepare(`
      INSERT INTO courses (code, name, department, degree_level, duration, tuition_fee, seats_total, image_url, branch_id, is_active, is_sample)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)
    `);
    await insertCourse.run(
      'GER-A1B1', 'German Language Course', 'European Languages', 'A1 · A2 · B1 Certification', '6 Months', 36000, 60,
      '/src/assets/images/course_post_2.jpg', b1
    );
    await insertCourse.run(
      'FRE-INT', 'French Language Course', 'European Languages', 'Intermediate Level (DELF)', '5 Months', 32000, 40,
      '/src/assets/images/course_post_3.jpg', b3
    );
    await insertCourse.run(
      'SPA-BEG', 'Spanish Language Course', 'European Languages', 'Beginner to DELE B1', '5 Months', 30000, 45,
      '/src/assets/images/course_post_4.jpg', b1
    );
    await insertCourse.run(
      'JPN-JLPT', 'Japanese Language Course', 'Asian Languages', 'Expert (JLPT N5–N3)', '6 Months', 38000, 35,
      '/src/assets/images/course_post_1.jpg', b2
    );
    await insertCourse.run(
      'ITA-EXP', 'Italian Language Course', 'European Languages', 'Expert (CILS Prep)', '4 Months', 29000, 30,
      '/src/assets/images/course_post_5.jpg', b3
    );
    await insertCourse.run(
      'WEB-DEV', 'Web Development Course', 'Technology & Career', 'Intermediate Full-Stack', '6 Months', 42000, 50,
      '/src/assets/images/course_post_6.jpg', b1
    );

    // 4. Users & Counsellors
    const adminEmail = process.env.DEFAULT_ADMIN_EMAIL || 'director@goethekolleg.com';
    const seedPassword = process.env.DEFAULT_PASSWORD_ADMIN;
    if (!seedPassword) {
      throw new Error('DEFAULT_PASSWORD_ADMIN must be set in .env to seed the initial accounts');
    }
    const defaultPwdHash = hashPassword(seedPassword);
    const insertUser = db.prepare(`
      INSERT INTO users (email, password_hash, full_name, role, avatar_url, branch_id, is_active)
      VALUES (?, ?, ?, ?, ?, ?, 1)
    `);
    const uAdmin = (await insertUser.run(adminEmail, defaultPwdHash, 'Dr. Ananya Sharma', 'super_admin', null, b1)).lastInsertRowid;
    const uManager = (await insertUser.run('rohan.verma@goethekolleg.com', defaultPwdHash, 'Rohan Verma', 'admin', null, b1)).lastInsertRowid;
    const uCounsellor1 = (await insertUser.run('meera.nair@goethekolleg.com', defaultPwdHash, 'Meera Nair', 'counsellor', null, b3)).lastInsertRowid;
    const uCounsellor2 = (await insertUser.run('arjun.sen@goethekolleg.com', defaultPwdHash, 'Arjun Sen', 'counsellor', null, b2)).lastInsertRowid;

    const insertCounsellor = db.prepare(`
      INSERT INTO counsellors (user_id, employee_code, specialization, daily_call_target, monthly_admission_target, branch_id, is_available)
      VALUES (?, ?, ?, ?, ?, ?, 1)
    `);
    await insertCounsellor.run(uManager, 'GK-101', 'German Ausbildung & Study Abroad', 22, 16, b1);
    await insertCounsellor.run(uCounsellor1, 'GK-102', 'French, Spanish & Online Batches', 30, 18, b3);
    await insertCounsellor.run(uCounsellor2, 'GK-103', 'Japanese JLPT & Web Development', 28, 15, b2);

    // 5. Lead Sources & Campaigns
    const insertSource = db.prepare(`INSERT INTO lead_sources (name, channel_type) VALUES (?, ?)`);
    await insertSource.run('goethekolleg.com Website', 'Organic Web');
    const srcGoogle = (await insertSource.run('Google Search Ads', 'Paid Search')).lastInsertRowid;
    const srcMeta = (await insertSource.run('Instagram / Meta Lead Form', 'Paid Social')).lastInsertRowid;
    await insertSource.run('Jamshedpur Campus Walk-in', 'Offline');
    const srcFair = (await insertSource.run('Career & Study Abroad Fair', 'Events')).lastInsertRowid;
    await insertSource.run('Student / Alumni Referral', 'Referral');
    await insertSource.run('WhatsApp Business Enquiry', 'Messaging');

    const insertCamp = db.prepare(`
      INSERT INTO campaigns (name, code, source_id, budget, start_date, end_date, status) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    await insertCamp.run('Germany Ausbildung A1-B1 Drive', 'GER-AUS26', srcGoogle, 120000, '2026-08-01', '2026-12-31', 'Active');
    await insertCamp.run('Global Languages Winter Batch', 'LANG-W26', srcMeta, 85000, '2026-09-01', '2026-12-31', 'Active');
    await insertCamp.run('Jharkhand Career & Tech Expo', 'EXPO-JHR', srcFair, 65000, '2026-10-01', '2026-12-25', 'Active');

    // 7. AI Prompt Templates
    const insertPrompt = db.prepare(`
      INSERT INTO ai_prompt_templates (name, category, system_prompt, user_prompt_template, is_default, updated_by_user_id)
      VALUES (?, ?, ?, ?, 1, ?)
    `);
    await insertPrompt.run(
      'Goethe Kolleg WhatsApp Follow-up',
      'WhatsApp',
      'You are an empathetic admissions counsellor at Goethe Kolleg (Jamshedpur & Online Global Academy). Write natural WhatsApp messages under 90 words inviting the student to a live demo session or batch enrollment.',
      'Draft a personalized WhatsApp message for {{student_name}} interested in {{course_name}} at {{campus_name}}. Current stage: {{stage}}. Notes: {{notes}}.',
      uAdmin
    );
    await insertPrompt.run(
      'Language & Career Discovery Call Script',
      'Call Script',
      'You are a senior admissions coach at Goethe Kolleg. Produce a 4-part call script (Opening, Career Goal Discovery, Course Value & Certification Match, Next Step Close) tailored to the student.',
      'Create an admission call script for {{student_name}} (Qualification: {{qualification}}) interested in {{course_name}}. Source: {{source}}.',
      uAdmin
    );
    await insertPrompt.run(
      'Fee & Schedule Objection Handler',
      'Objection Handling',
      'You are a Goethe Kolleg advisor trained in consultative admissions. Provide calm, factual responses addressing course fees, installment plans, online/offline flexibility, and global career ROI.',
      'Student {{student_name}} is in stage {{stage}} for {{course_name}} (Fee: ₹{{tuition_fee}}). Address likely objections around cost, batch timings, and exam readiness.',
      uAdmin
    );
    await insertPrompt.run(
      'Lead Intent & Priority Classification',
      'Lead Classification',
      'Evaluate student readiness for Goethe Kolleg based on career urgency (Ausbildung, Study Abroad, tech placement), stage, and notes. Classify as Hot, Warm, or Cold with a 0-100 score.',
      'Classify lead {{student_name}} applying for {{course_name}}. Stage: {{stage}}, Notes: {{notes}}.',
      uAdmin
    );

    // 8. Message Templates
    const insertMsgTpl = db.prepare(`
      INSERT INTO message_templates (name, channel, subject, body, category) VALUES (?, ?, ?, ?, ?)
    `);
    await insertMsgTpl.run(
      'Welcome & Free Demo Invite (WhatsApp)',
      'WhatsApp',
      null,
      'Hello {{student_name}}, welcome to Goethe Kolleg! Thank you for enquiring about our {{course}} at {{campus}}. I am {{counsellor}}, your dedicated admissions advisor. Would you like to join our free interactive demo session this week?',
      'Welcome'
    );
    await insertMsgTpl.run(
      'Counselling Session Reminder (WhatsApp)',
      'WhatsApp',
      null,
      'Hi {{student_name}}, friendly reminder about your upcoming counselling session for {{course}} at Goethe Kolleg ({{campus}}). Reply here if you need to adjust your slot.',
      'Reminder'
    );
    await insertMsgTpl.run(
      'Batch Enrollment & Syllabus Guide (Email)',
      'Email',
      'Your {{course}} Syllabus & Batch Details — Goethe Kolleg',
      'Dear {{student_name}},\n\nThank you for connecting with Goethe Kolleg regarding the {{course}} ({{campus}}).\n\nAttached are the curriculum highlights, certification roadmap, and upcoming Winter 2026 batch timings. Reply to reserve your seat or book a 1-on-1 career guidance call.\n\nWarm regards,\n{{counsellor}}\nAdmissions Office · Goethe Kolleg',
      'Application'
    );

    // 10. Settings & Audit Log
    await db.prepare(`INSERT INTO notification_settings (id) VALUES (1)`).run();
    await db.prepare(`
      INSERT INTO audit_logs (user_id, user_name, action, entity_type, entity_id, details)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(uAdmin, 'Dr. Ananya Sharma', 'SYSTEM_INITIALIZED', 'database', '1', 'Initialized Goethe Kolleg Admissions CRM with official courses.');
  });

  await tx();
}
