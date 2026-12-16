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
      role TEXT NOT NULL CHECK(role IN ('super_admin', 'admissions_manager', 'counsellor', 'viewer')),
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
      branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
      counsellor_id INTEGER REFERENCES counsellors(id) ON DELETE SET NULL,
      source_id INTEGER NOT NULL REFERENCES lead_sources(id) ON DELETE RESTRICT,
      campaign_id INTEGER REFERENCES campaigns(id) ON DELETE SET NULL,
      session_id INTEGER NOT NULL REFERENCES academic_sessions(id) ON DELETE RESTRICT,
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
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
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

function daysAgoIso(days: number, hour = 10): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(hour, 15, 0, 0);
  return d.toISOString();
}

function hoursFromNowIso(hours: number): string {
  const d = new Date();
  d.setTime(d.getTime() + hours * 3600 * 1000);
  return d.toISOString();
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
    const sCurrent = (await insertSession.run('2026-27 Winter Batch', '2026-11-01', '2027-04-30', 1)).lastInsertRowid;
    await insertSession.run('2027 Spring Intake', '2027-03-01', '2027-08-31', 0);

    // 3. Official Courses from https://goethekolleg.com/courses/ with exact mapped images
    const insertCourse = db.prepare(`
      INSERT INTO courses (code, name, department, degree_level, duration, tuition_fee, seats_total, image_url, branch_id, is_active, is_sample)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)
    `);
    const c1 = (await insertCourse.run(
      'GER-A1B1', 'German Language Course', 'European Languages', 'A1 · A2 · B1 Certification', '6 Months', 36000, 60,
      '/src/assets/images/course_post_2.jpg', b1
    )).lastInsertRowid;
    const c2 = (await insertCourse.run(
      'FRE-INT', 'French Language Course', 'European Languages', 'Intermediate Level (DELF)', '5 Months', 32000, 40,
      '/src/assets/images/course_post_3.jpg', b3
    )).lastInsertRowid;
    const c3 = (await insertCourse.run(
      'SPA-BEG', 'Spanish Language Course', 'European Languages', 'Beginner to DELE B1', '5 Months', 30000, 45,
      '/src/assets/images/course_post_4.jpg', b1
    )).lastInsertRowid;
    const c4 = (await insertCourse.run(
      'JPN-JLPT', 'Japanese Language Course', 'Asian Languages', 'Expert (JLPT N5–N3)', '6 Months', 38000, 35,
      '/src/assets/images/course_post_1.jpg', b2
    )).lastInsertRowid;
    const c5 = (await insertCourse.run(
      'ITA-EXP', 'Italian Language Course', 'European Languages', 'Expert (CILS Prep)', '4 Months', 29000, 30,
      '/src/assets/images/course_post_5.jpg', b3
    )).lastInsertRowid;
    const c6 = (await insertCourse.run(
      'WEB-DEV', 'Web Development Course', 'Technology & Career', 'Intermediate Full-Stack', '6 Months', 42000, 50,
      '/src/assets/images/course_post_6.jpg', b1
    )).lastInsertRowid;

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
    const uManager = (await insertUser.run('rohan.verma@goethekolleg.com', defaultPwdHash, 'Rohan Verma', 'admissions_manager', null, b1)).lastInsertRowid;
    const uCounsellor1 = (await insertUser.run('meera.nair@goethekolleg.com', defaultPwdHash, 'Meera Nair', 'counsellor', null, b3)).lastInsertRowid;
    const uCounsellor2 = (await insertUser.run('arjun.sen@goethekolleg.com', defaultPwdHash, 'Arjun Sen', 'counsellor', null, b2)).lastInsertRowid;
    await insertUser.run('auditor@goethekolleg.com', defaultPwdHash, 'Academic Auditor', 'viewer', null, b1);

    const insertCounsellor = db.prepare(`
      INSERT INTO counsellors (user_id, employee_code, specialization, daily_call_target, monthly_admission_target, branch_id, is_available)
      VALUES (?, ?, ?, ?, ?, ?, 1)
    `);
    const co1 = (await insertCounsellor.run(uManager, 'GK-101', 'German Ausbildung & Study Abroad', 22, 16, b1)).lastInsertRowid;
    const co2 = (await insertCounsellor.run(uCounsellor1, 'GK-102', 'French, Spanish & Online Batches', 30, 18, b3)).lastInsertRowid;
    const co3 = (await insertCounsellor.run(uCounsellor2, 'GK-103', 'Japanese JLPT & Web Development', 28, 15, b2)).lastInsertRowid;

    // 5. Lead Sources & Campaigns
    const insertSource = db.prepare(`INSERT INTO lead_sources (name, channel_type) VALUES (?, ?)`);
    const srcWeb = (await insertSource.run('goethekolleg.com Website', 'Organic Web')).lastInsertRowid;
    const srcGoogle = (await insertSource.run('Google Search Ads', 'Paid Search')).lastInsertRowid;
    const srcMeta = (await insertSource.run('Instagram / Meta Lead Form', 'Paid Social')).lastInsertRowid;
    const srcWalkin = (await insertSource.run('Jamshedpur Campus Walk-in', 'Offline')).lastInsertRowid;
    const srcFair = (await insertSource.run('Career & Study Abroad Fair', 'Events')).lastInsertRowid;
    const srcReferral = (await insertSource.run('Student / Alumni Referral', 'Referral')).lastInsertRowid;
    const srcWA = (await insertSource.run('WhatsApp Business Enquiry', 'Messaging')).lastInsertRowid;

    const insertCamp = db.prepare(`
      INSERT INTO campaigns (name, code, source_id, budget, start_date, end_date, status) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const cmp1 = (await insertCamp.run('Germany Ausbildung A1-B1 Drive', 'GER-AUS26', srcGoogle, 120000, '2026-08-01', '2026-12-31', 'Active')).lastInsertRowid;
    const cmp2 = (await insertCamp.run('Global Languages Winter Batch', 'LANG-W26', srcMeta, 85000, '2026-09-01', '2026-12-31', 'Active')).lastInsertRowid;
    const cmp3 = (await insertCamp.run('Jharkhand Career & Tech Expo', 'EXPO-JHR', srcFair, 65000, '2026-10-01', '2026-12-25', 'Active')).lastInsertRowid;

    // 6. Sample Students + Leads across ALL 11 Pipeline Stages
    const sampleLeadsData = [
      {
        uid: 'GK-2026-0101', name: 'Aarav Chatterjee', email: 'aarav.c@example.com', phone: '+91-98351-22410',
        city: 'Jamshedpur', state: 'Jharkhand', guardian: 'Subrata Chatterjee', gPhone: '+91-98351-99012', gRel: 'Father',
        prevInst: 'Loyola School Jamshedpur', qual: '12th Commerce', gpa: '91%', score: 'A1 Cleared',
        course: c1, branch: b1, counsellor: co1, source: srcGoogle, campaign: cmp1,
        stage: 'Admitted', priority: 'High', cls: 'Hot', lScore: 95, daysAgo: 26,
        notes: 'Enrolled for German B1 Fast-Track targeting Nursing Ausbildung in Munich.'
      },
      {
        uid: 'GK-2026-0102', name: 'Riya Banerjee', email: 'riya.banerjee@example.com', phone: '+91-91234-55601',
        city: 'Kolkata', state: 'West Bengal', guardian: 'Debashish Banerjee', gPhone: '+91-91234-88210', gRel: 'Father',
        prevInst: 'St. Xavier College', qual: 'B.A. English', gpa: '8.4 CGPA', score: 'DELF A1',
        course: c2, branch: b3, counsellor: co2, source: srcWeb, campaign: null,
        stage: 'Fee Pending', priority: 'High', cls: 'Hot', lScore: 90, daysAgo: 17,
        notes: 'Completed live French demo class; payment link shared via WhatsApp.'
      },
      {
        uid: 'GK-2026-0103', name: 'Siddharth Mahato', email: 'siddharth.m@example.com', phone: '+91-94311-77820',
        city: 'Ranchi', state: 'Jharkhand', guardian: 'Ramesh Mahato', gPhone: '+91-94311-11022', gRel: 'Father',
        prevInst: 'BIT Mesra', qual: 'B.Tech Mechanical', gpa: '8.1 CGPA', score: 'N5 Ready',
        course: c4, branch: b2, counsellor: co3, source: srcMeta, campaign: cmp2,
        stage: 'Application Submitted', priority: 'High', cls: 'Hot', lScore: 86, daysAgo: 13,
        notes: 'Applying for Japanese JLPT N4–N3 weekend batch for automotive roles in Tokyo.'
      },
      {
        uid: 'GK-2026-0104', name: 'Priya Singh', email: 'priya.singh@example.com', phone: '+91-82104-33219',
        city: 'Jamshedpur', state: 'Jharkhand', guardian: 'Manoj Singh', gPhone: '+91-82104-77451', gRel: 'Father',
        prevInst: 'Karim City College', qual: 'BCA Final Year', gpa: '8.6 CGPA', score: 'HTML/JS Basic',
        course: c6, branch: b1, counsellor: co3, source: srcReferral, campaign: null,
        stage: 'Application in Progress', priority: 'High', cls: 'Hot', lScore: 83, daysAgo: 10,
        notes: 'Filling registration form for Full-Stack Web Development cohort.'
      },
      {
        uid: 'GK-2026-0105', name: 'Ananya Mishra', email: 'ananya.m@example.com', phone: '+91-99341-55019',
        city: 'Dhanbad', state: 'Jharkhand', guardian: 'Prakash Mishra', gPhone: '+91-99341-55000', gRel: 'Father',
        prevInst: 'DPS Bokaro', qual: '12th Science', gpa: '89%', score: 'Beginner',
        course: c3, branch: b1, counsellor: co2, source: srcFair, campaign: cmp3,
        stage: 'Counselling Scheduled', priority: 'Medium', cls: 'Warm', lScore: 76, daysAgo: 7,
        notes: '1-on-1 Spanish curriculum & career counselling booked at Bistupur campus.'
      },
      {
        uid: 'GK-2026-0106', name: 'Vikramaditya Roy', email: 'vikram.roy@example.com', phone: '+91-70042-91882',
        city: 'Jamshedpur', state: 'Jharkhand', guardian: 'Alok Roy', gPhone: '+91-70042-22011', gRel: 'Father',
        prevInst: 'NIT Jamshedpur', qual: 'B.Tech CSE', gpa: '8.7 CGPA', score: 'IELTS 7.5',
        course: c1, branch: b1, counsellor: co1, source: srcWA, campaign: null,
        stage: 'Interested', priority: 'Medium', cls: 'Warm', lScore: 73, daysAgo: 5,
        notes: 'Preparing for Masters in Germany; requested German A1–A2 syllabus & timings.'
      },
      {
        uid: 'GK-2026-0107', name: 'Neha Kumari', email: 'neha.kumari@example.com', phone: '+91-93045-78201',
        city: 'Patna', state: 'Bihar', guardian: 'Sanjay Prasad', gPhone: '+91-93045-78202', gRel: 'Father',
        prevInst: 'Patna Women College', qual: 'B.Des Fashion', gpa: '8.2 CGPA', score: 'Beginner',
        course: c5, branch: b3, counsellor: co2, source: srcWeb, campaign: null,
        stage: 'Contacted', priority: 'Medium', cls: 'Warm', lScore: 65, daysAgo: 4,
        notes: 'Interested in Italian Language Course for Milan design postgraduate applications.'
      },
      {
        uid: 'GK-2026-0108', name: 'Karan Verma', email: 'karan.v@example.com', phone: '+91-88771-60342',
        city: 'Ranchi', state: 'Jharkhand', guardian: 'Deepak Verma', gPhone: '+91-88771-60343', gRel: 'Father',
        prevInst: 'St. Thomas School', qual: '12th Humanities', gpa: '84%', score: 'Beginner',
        course: c1, branch: b2, counsellor: co1, source: srcGoogle, campaign: cmp1,
        stage: 'Not Contacted', priority: 'High', cls: 'Warm', lScore: 62, daysAgo: 2,
        notes: 'Google Search enquiry for German A1 weekday batch; awaiting first callback.'
      },
      {
        uid: 'GK-2026-0109', name: 'Tanvi Deshmukh', email: 'tanvi.d@example.com', phone: '+91-98350-77109',
        city: 'Jamshedpur', state: 'Jharkhand', guardian: 'Milind Deshmukh', gPhone: '+91-98350-77110', gRel: 'Father',
        prevInst: 'Sacred Heart Convent', qual: '12th Science', gpa: '93%', score: 'Beginner',
        course: c1, branch: b1, counsellor: co1, source: srcWalkin, campaign: null,
        stage: 'New Lead', priority: 'High', cls: 'Hot', lScore: 85, daysAgo: 0,
        notes: 'Visited Jamshedpur reception with parent; wants German A1+A2 combo batch.'
      },
      {
        uid: 'GK-2026-0110', name: 'Rohit Sharma', email: 'rohit.s@example.com', phone: '+91-79031-90218',
        city: 'Bhubaneswar', state: 'Odisha', guardian: 'Vinod Sharma', gPhone: '+91-79031-90219', gRel: 'Father',
        prevInst: 'KIIT University', qual: 'B.Com', gpa: '7.5 CGPA', score: 'Beginner',
        course: c3, branch: b3, counsellor: co2, source: srcMeta, campaign: cmp2,
        stage: 'Future Follow-up', priority: 'Low', cls: 'Cold', lScore: 44, daysAgo: 12,
        notes: 'Semester exams running; plans to join Spanish online batch next quarter.'
      },
      {
        uid: 'GK-2026-0111', name: 'Meghna Das', email: 'meghna.das@example.com', phone: '+91-96082-14325',
        city: 'Ranchi', state: 'Jharkhand', guardian: 'Tapas Das', gPhone: '+91-96082-14326', gRel: 'Father',
        prevInst: 'Ranchi University', qual: 'B.Sc IT', gpa: '7.8 CGPA', score: 'Beginner',
        course: c6, branch: b2, counsellor: co3, source: srcFair, campaign: cmp3,
        stage: 'Not Interested / Lost', priority: 'Low', cls: 'Cold', lScore: 24, daysAgo: 20,
        lostReason: 'Relocated to another city',
        notes: 'Moved to Bengaluru for full-time job.'
      },
      {
        uid: 'GK-2026-0112', name: 'Kabir Malhotra', email: 'kabir.m@example.com', phone: '+91-98355-88201',
        city: 'Jamshedpur', state: 'Jharkhand', guardian: 'Vikram Malhotra', gPhone: '+91-98355-88202', gRel: 'Father',
        prevInst: 'Hill Top School', qual: '12th Science', gpa: '94%', score: 'A2 Cleared',
        course: c1, branch: b1, counsellor: co1, source: srcReferral, campaign: null,
        stage: 'Admitted', priority: 'High', cls: 'Hot', lScore: 96, daysAgo: 15,
        notes: 'Confirmed German B1 Intensive seat; full batch fee paid.'
      },
      {
        uid: 'GK-2026-0113', name: 'Shreya Kulkarni', email: 'shreya.k@example.com', phone: '+91-97714-30442',
        city: 'Pune', state: 'Maharashtra', guardian: 'Pradeep Kulkarni', gPhone: '+91-97714-30443', gRel: 'Father',
        prevInst: 'Fergusson College', qual: 'B.A. International Relations', gpa: '8.9 CGPA', score: 'DELF A2',
        course: c2, branch: b3, counsellor: co2, source: srcGoogle, campaign: cmp2,
        stage: 'Admitted', priority: 'High', cls: 'Hot', lScore: 92, daysAgo: 21,
        notes: 'Admitted to Live Online French Intermediate Cohort.'
      },
      {
        uid: 'GK-2026-0114', name: 'Devansh Tiwari', email: 'devansh.t@example.com', phone: '+91-80842-99421',
        city: 'Bokaro', state: 'Jharkhand', guardian: 'Suresh Tiwari', gPhone: '+91-80842-99422', gRel: 'Father',
        prevInst: 'Chinmaya Vidyalaya', qual: '12th PCM', gpa: '82%', score: 'Beginner',
        course: c4, branch: b2, counsellor: co3, source: srcWeb, campaign: null,
        stage: 'Not Interested / Lost', priority: 'Low', cls: 'Cold', lScore: 28, daysAgo: 18,
        lostReason: 'Batch schedule conflict',
        notes: 'Evening college lectures conflicted with live JLPT slot.'
      },
      {
        uid: 'GK-2026-0115', name: 'Ishita Ghosh', email: 'ishita.g@example.com', phone: '+91-90065-12904',
        city: 'Jamshedpur', state: 'Jharkhand', guardian: 'Subir Ghosh', gPhone: '+91-90065-12905', gRel: 'Father',
        prevInst: 'DBMS English School', qual: '12th Computer Science', gpa: '90%', score: 'Beginner',
        course: c6, branch: b1, counsellor: co3, source: srcWA, campaign: null,
        stage: 'New Lead', priority: 'Medium', cls: 'Warm', lScore: 78, daysAgo: 0,
        notes: 'WhatsApp enquiry asking about React & Node project portfolio in Web Development Course.'
      }
    ];

    const insertStudent = db.prepare(`
      INSERT INTO students (
        student_uid, full_name, email, phone, city, state,
        guardian_name, guardian_phone, guardian_relation,
        previous_institution, qualification, percentage_gpa, entrance_score,
        is_sample, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);

    const insertLead = db.prepare(`
      INSERT INTO leads (
        student_id, course_id, branch_id, counsellor_id, source_id, campaign_id, session_id,
        stage, priority, classification, lead_score, lost_reason, notes,
        last_contacted_at, next_followup_at, is_sample, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);

    const insertHistory = db.prepare(`
      INSERT INTO admission_history (lead_id, from_stage, to_stage, changed_by_user_id, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    const insertTask = db.prepare(`
      INSERT INTO follow_up_tasks (
        lead_id, counsellor_id, title, task_type, due_at, status, priority, outcome_notes, is_sample, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `);

    const insertComm = db.prepare(`
      INSERT INTO communication_logs (
        lead_id, user_id, channel, direction, subject, message_body, duration_seconds, call_outcome, status, is_sample, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `);

    const insertApp = db.prepare(`
      INSERT INTO applications (lead_id, student_id, course_id, application_no, status, submitted_at, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    const insertDoc = db.prepare(`
      INSERT INTO documents (lead_id, doc_type, file_name, status, verified_by_user_id)
      VALUES (?, ?, ?, ?, ?)
    `);

    const insertPay = db.prepare(`
      INSERT INTO payments (lead_id, receipt_no, payment_type, amount, currency, status, payment_method, paid_at)
      VALUES (?, ?, ?, ?, 'INR', ?, ?, ?)
    `);

    for (const [idx, item] of sampleLeadsData.entries()) {
      const createdAt = daysAgoIso(item.daysAgo, 9 + (idx % 6));
      const nextFollow =
        item.stage === 'Admitted' || item.stage === 'Not Interested / Lost'
          ? null
          : idx % 3 === 0
            ? hoursFromNowIso(-6)
            : hoursFromNowIso(4 + idx * 3);

      const stId = (await insertStudent.run(
        item.uid, item.name, item.email, item.phone, item.city, item.state,
        item.guardian, item.gPhone, item.gRel,
        item.prevInst, item.qual, item.gpa, item.score,
        createdAt, createdAt
      )).lastInsertRowid;

      const lastContact = item.stage === 'New Lead' || item.stage === 'Not Contacted' ? null : daysAgoIso(Math.max(0, item.daysAgo - 1), 14);

      const leadId = (await insertLead.run(
        stId, item.course, item.branch, item.counsellor, item.source, item.campaign, sCurrent,
        item.stage, item.priority, item.cls, item.lScore, (item as { lostReason?: string }).lostReason || null,
        item.notes, lastContact, nextFollow, createdAt, createdAt
      )).lastInsertRowid;

      await insertHistory.run(leadId, null, 'New Lead', uAdmin, 'Enquiry captured into Goethe Kolleg CRM', createdAt);
      if (item.stage !== 'New Lead') {
        await insertHistory.run(leadId, 'New Lead', item.stage, uManager, `Progressed to ${item.stage}`, daysAgoIso(Math.max(0, item.daysAgo - 1), 11));
      }

      if (item.stage !== 'Admitted' && item.stage !== 'Not Interested / Lost') {
        const isOverdue = idx % 3 === 0;
        await insertTask.run(
          leadId,
          item.counsellor,
          isOverdue ? `Urgent callback: ${item.name}` : `Follow-up check-in: ${item.name}`,
          idx % 2 === 0 ? 'Call' : 'WhatsApp',
          isOverdue ? hoursFromNowIso(-14 - idx) : hoursFromNowIso(6 + idx * 4),
          isOverdue ? 'Overdue' : 'Pending',
          item.priority,
          null,
          createdAt
        );
      }

      if (item.stage !== 'New Lead' && item.stage !== 'Not Contacted') {
        await insertComm.run(
          leadId,
          item.counsellor === co2 ? uCounsellor1 : item.counsellor === co3 ? uCounsellor2 : uManager,
          idx % 2 === 0 ? 'Call' : 'WhatsApp',
          'Outbound',
          idx % 2 === 0 ? 'Course Counselling & Demo Invite' : 'Goethe Kolleg Brochure & Batch Schedule',
          idx % 2 === 0
            ? `Discussed syllabus, certification prep, and Winter 2026 batch timings with ${item.name}.`
            : `Hi ${item.name}, thank you for enquiring at Goethe Kolleg! Sharing our batch schedule and free demo session link.`,
          idx % 2 === 0 ? 310 + idx * 12 : null,
          idx % 2 === 0 ? 'Connected - Interested' : null,
          idx % 2 === 0 ? 'Logged' : 'Delivered',
          daysAgoIso(Math.max(0, item.daysAgo - 1), 15)
        );
      }

      if (['Application in Progress', 'Application Submitted', 'Fee Pending', 'Admitted'].includes(item.stage)) {
        const appStatus =
          item.stage === 'Admitted' ? 'Approved'
            : item.stage === 'Fee Pending' ? 'Approved'
              : item.stage === 'Application Submitted' ? 'Submitted'
                : 'Draft';

        await insertApp.run(
          leadId,
          stId,
          item.course,
          `GK-APP-2026-${1000 + idx}`,
          appStatus,
          appStatus === 'Draft' ? null : daysAgoIso(Math.max(1, item.daysAgo - 2), 16),
          item.notes
        );

        await insertDoc.run(leadId, 'Academic Marksheet', `${item.name.toLowerCase().replace(/\s+/g, '_')}_marksheet.pdf`, item.stage === 'Application in Progress' ? 'Pending' : 'Verified', uManager);
        await insertDoc.run(leadId, 'Government ID / Passport', `${item.name.toLowerCase().replace(/\s+/g, '_')}_id.pdf`, 'Verified', uManager);

        if (item.stage === 'Admitted') {
          await insertPay.run(leadId, `GK-RCPT-2026-${500 + idx}`, 'Registration Deposit', 18000, 'Paid', 'UPI / Bank Transfer', daysAgoIso(Math.max(1, item.daysAgo - 4), 13));
        } else if (item.stage === 'Fee Pending') {
          await insertPay.run(leadId, `GK-RCPT-2026-${500 + idx}`, 'Registration Deposit', 15000, 'Pending', 'Payment Link Sent', null);
        }
      }
    }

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

    // 9. Notifications
    const insertNotif = db.prepare(`
      INSERT INTO notifications (user_id, title, message, type, is_read, link_tab, related_lead_id)
      VALUES (?, ?, ?, ?, 0, ?, ?)
    `);
    await insertNotif.run(null, 'Overdue Follow-ups Detected', '3 priority enquiries have exceeded their scheduled callback window.', 'overdue', 'followups', 1);
    await insertNotif.run(null, 'New Campus Walk-in Enquiry', 'Tanvi Deshmukh (German Language Course) visited Jamshedpur Main Campus.', 'assignment', 'leads', 9);
    await insertNotif.run(null, 'Fee Pending Milestone', 'Riya Banerjee completed her French Language demo; registration link sent.', 'admission', 'pipeline', 2);

    // 10. Settings & Audit Log
    await db.prepare(`INSERT INTO notification_settings (id) VALUES (1)`).run();
    await db.prepare(`
      INSERT INTO audit_logs (user_id, user_name, action, entity_type, entity_id, details)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(uAdmin, 'Dr. Ananya Sharma', 'SYSTEM_INITIALIZED', 'database', '1', 'Initialized Goethe Kolleg Admissions CRM with official courses and sample dataset.');
  });

  await tx();
}
