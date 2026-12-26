import { GoogleGenAI, Type } from '@google/genai';
import crypto from 'node:crypto';
import type { NextFunction, Request, Response, Router } from 'express';
import express from 'express';
import { db, hashPassword, verifyPassword } from './db.js';

/** All course names of a lead (primary course first), for queries that alias leads as `l`. */
const LEAD_COURSE_NAMES_SQL = `(SELECT string_agg(lcn.name, ', ' ORDER BY (lcn.id = l.course_id) DESC, lcn.name)
  FROM lead_courses lcx JOIN courses lcn ON lcn.id = lcx.course_id WHERE lcx.lead_id = l.id)`;
/** All course ids of a lead (primary course first). */
const LEAD_COURSE_IDS_SQL = `(SELECT array_agg(lcy.course_id ORDER BY (lcy.course_id = l.course_id) DESC, lcy.course_id)
  FROM lead_courses lcy WHERE lcy.lead_id = l.id)`;

/** Normalise course_ids / course_id from a request body into a de-duplicated list of ids. */
function parseCourseIds(body: Record<string, unknown>): number[] | null {
  const raw = Array.isArray(body.course_ids) ? body.course_ids : body.course_id ? [body.course_id] : null;
  if (!raw) return null;
  const ids = raw.map((v) => Number(v)).filter((v) => Number.isInteger(v) && v > 0);
  return Array.from(new Set(ids));
}

async function setLeadCourses(leadId: number, courseIds: number[]): Promise<void> {
  await db.prepare('DELETE FROM lead_courses WHERE lead_id = ?').run(leadId);
  for (const cid of courseIds) {
    // lead_courses has no id column, so say what to return (run() would otherwise add RETURNING id)
    await db.prepare('INSERT INTO lead_courses (lead_id, course_id) VALUES (?, ?) RETURNING lead_id').run(leadId, cid);
  }
}

const SESSION_SECRET = process.env.SESSION_SECRET || crypto.createHash('sha256').update(process.cwd() + ':goethe-kolleg-crm-secret').digest('hex');

interface AuthUser {
  id: number;
  email: string;
  full_name: string;
  role: 'super_admin' | 'admin' | 'counsellor' | 'accountant' | 'marketing';
  avatar_url: string | null;
  branch_id: number | null;
  counsellor_id?: number | null;
}

interface AuthedRequest extends Request {
  user?: AuthUser;
}

const VALID_STAGES = new Set([
  'New Lead',
  'Not Contacted',
  'Contacted',
  'Interested',
  'Counselling Scheduled',
  'Fee Related Issues',
  'Application in Progress',
  'Application Submitted',
  'Fee Pending',
  'Enrolled',
  'Not Interested / Lost',
  'Future Follow-up',
]);

const sseClients = new Set<Response>();

export function broadcastEvent(event: string, data: Record<string, unknown>): void {
  const payload = `event: ${event}\ndata: ${JSON.stringify({ ...data, timestamp: new Date().toISOString() })}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

function signToken(payload: { userId: number; exp: number }): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyToken(token: string): { userId: number; exp: number } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as { userId: number; exp: number };
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function getAuthUser(req: Request): Promise<AuthUser | null> {
  const authHeader = req.headers.authorization;
  let token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : undefined;
  if (!token && typeof req.query.token === 'string') {
    token = req.query.token;
  }
  if (!token) return null;
  const decoded = verifyToken(token);
  if (!decoded) return null;
  const row = await db.prepare(`
    SELECT u.id, u.email, u.full_name, u.role, u.avatar_url, u.branch_id, u.is_active, c.id as counsellor_id
    FROM users u
    LEFT JOIN counsellors c ON c.user_id = u.id
    WHERE u.id = ?
  `).get(decoded.userId) as (AuthUser & { is_active: number }) | undefined;

  if (!row || !row.is_active) return null;
  return {
    id: row.id,
    email: row.email,
    full_name: row.full_name,
    role: row.role,
    avatar_url: row.avatar_url,
    branch_id: row.branch_id,
    counsellor_id: row.counsellor_id ?? null,
  };
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    const user = await getAuthUser(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

/** Who may do what. Counsellors only ever see their own leads (enforced in the queries). */
const ROLES = {
  /** Work a lead: edit, change stage, follow-ups, applications, documents, messages. */
  leadWork: ['super_admin', 'admin', 'counsellor'],
  /** Add or import new leads. */
  leadCreate: ['super_admin', 'admin', 'counsellor', 'marketing'],
  /** Record fee payments. */
  payments: ['super_admin', 'admin', 'counsellor', 'accountant'],
  /** See money: fees, payments, revenue, campaign budgets. Marketing does not. */
  finance: ['super_admin', 'admin', 'counsellor', 'accountant'],
  /** Administration: delete leads, assign counsellors, message templates, campuses, courses, sessions, sources, campaigns, settings. */
  managers: ['super_admin', 'admin'],
} satisfies Record<string, AuthUser['role'][]>;

const VALID_ROLES = new Set<string>(['super_admin', 'admin', 'counsellor', 'accountant', 'marketing']);

function canSeeFinance(user: AuthUser | undefined): boolean {
  return !!user && (ROLES.finance as AuthUser['role'][]).includes(user.role);
}

/** Marketing users only ever see leads they onboarded themselves. */
function onlyOwnLeads(user: AuthUser | undefined): user is AuthUser {
  return user?.role === 'marketing';
}

async function countActiveSuperAdmins(): Promise<number> {
  const row = await db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'super_admin' AND is_active = 1").get() as { n: number };
  return row.n;
}

function requireRoles(...roles: AuthUser['role'][]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: 'Insufficient permissions for this action' });
      return;
    }
    next();
  };
}

async function writeAudit(user: AuthUser | undefined, action: string, entityType: string, entityId: string | number | bigint | null, details: string): Promise<void> {
  await db.prepare(`
    INSERT INTO audit_logs (user_id, user_name, action, entity_type, entity_id, details)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(user?.id ?? null, user?.full_name ?? 'System', action, entityType, entityId != null ? String(entityId) : null, details);
}

function buildScopeWhere(scope: unknown, alias = 'l'): string {
  if (scope === 'real') return `${alias}.is_sample = 0`;
  if (scope === 'sample') return `${alias}.is_sample = 1`;
  return '1=1';
}

function hoursFromNowIso(hours: number): string {
  const d = new Date();
  d.setTime(d.getTime() + hours * 3600 * 1000);
  return d.toISOString();
}

async function generateStudentUid(): Promise<string> {
  const year = new Date().getFullYear();
  const countRow = await db.prepare('SELECT MAX(id) as max_id FROM students').get() as { max_id: number | null };
  const nextNum = (countRow.max_id || 0) + 101;
  return `GK-${year}-${String(nextNum).padStart(4, '0')}`;
}

type Handler = (req: any, res: Response, next: NextFunction) => unknown;

/** Express 4 ignores rejected promises from async handlers; forward them to next() instead. */
function catchAsync(fn: Handler): Handler {
  return (req, res, next) => {
    try {
      const out = fn(req, res, next);
      if (out && typeof (out as Promise<unknown>).catch === 'function') {
        (out as Promise<unknown>).catch(next);
      }
    } catch (err) {
      next(err);
    }
  };
}

export function createApiRouter(): Router {
  const router = express.Router();
  for (const method of ['get', 'post', 'put', 'patch', 'delete'] as const) {
    const original = router[method].bind(router) as (path: string, ...handlers: Handler[]) => Router;
    (router as unknown as Record<string, unknown>)[method] = (path: string, ...handlers: Handler[]) =>
      original(path, ...handlers.map(catchAsync));
  }

  // ---------------- SSE Real-time Sync ----------------
  router.get('/events', async (req: Request, res: Response) => {
    const user = await getAuthUser(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required for live stream' });
      return;
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(`event: connected\ndata: ${JSON.stringify({ userId: user.id, role: user.role })}\n\n`);
    sseClients.add(res);

    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepAlive);
        sseClients.delete(res);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
  });

  // ---------------- Auth ----------------
  router.post('/auth/login', async (req: Request, res: Response) => {
    const { email, password } = req.body as { email?: string; password?: string };
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required' });
      return;
    }
    const row = await db.prepare(`
      SELECT u.*, c.id as counsellor_id, b.name as branch_name
      FROM users u
      LEFT JOIN counsellors c ON c.user_id = u.id
      LEFT JOIN branches b ON b.id = u.branch_id
      WHERE lower(u.email) = lower(?)
    `).get(email.trim()) as (AuthUser & { password_hash: string; is_active: number; branch_name?: string }) | undefined;

    if (!row || !row.is_active || !verifyPassword(password, row.password_hash)) {
      res.status(401).json({ error: 'Invalid Goethe Kolleg email or password' });
      return;
    }

    const token = signToken({ userId: row.id, exp: Date.now() + 1000 * 60 * 60 * 24 * 7 });
    const userPayload = {
      id: row.id,
      email: row.email,
      full_name: row.full_name,
      role: row.role,
      avatar_url: row.avatar_url,
      branch_id: row.branch_id,
      branch_name: row.branch_name,
      counsellor_id: row.counsellor_id ?? null,
    };
    await writeAudit(userPayload, 'USER_LOGIN', 'user', row.id, `${row.full_name} signed in (${row.role})`);
    res.json({ token, user: userPayload });
  });

  router.get('/auth/me', requireAuth, async (req: AuthedRequest, res: Response) => {
    res.json({ user: req.user });
  });

  // ---------------- Reference Lookups ----------------
  router.get('/lookups', requireAuth, async (req: AuthedRequest, res: Response) => {
    const branches = await db.prepare('SELECT * FROM branches ORDER BY name').all();
    const sessions = await db.prepare('SELECT * FROM academic_sessions ORDER BY is_current DESC, start_date DESC').all();
    const courses = await db.prepare(`
      SELECT c.*, b.name as branch_name
      FROM courses c
      LEFT JOIN branches b ON b.id = c.branch_id
      ORDER BY c.id
    `).all();
    const sources = await db.prepare('SELECT * FROM lead_sources ORDER BY name').all();
    const campaigns = await db.prepare(`
      SELECT cmp.*, ls.name as source_name
      FROM campaigns cmp
      LEFT JOIN lead_sources ls ON ls.id = cmp.source_id
      ORDER BY cmp.name
    `).all();
    const counsellors = await db.prepare(`
      SELECT c.*, u.full_name, u.email, u.avatar_url, b.name as branch_name
      FROM counsellors c
      JOIN users u ON u.id = c.user_id
      LEFT JOIN branches b ON b.id = c.branch_id
      WHERE u.is_active = 1
      ORDER BY u.full_name
    `).all();

    if (!canSeeFinance(req.user)) {
      for (const c of courses as Array<Record<string, unknown>>) c.tuition_fee = null;
      for (const c of campaigns as Array<Record<string, unknown>>) c.budget = null;
    }

    res.json({ branches, sessions, courses, sources, campaigns, counsellors });
  });

  // ---------------- Dashboard & Analytics ----------------
  router.get('/dashboard', requireAuth, async (req: AuthedRequest, res: Response) => {
    const { scope = 'all', branchId, sessionId, counsellorId } = req.query;
    const conditions: string[] = [buildScopeWhere(scope, 'l')];
    const params: unknown[] = [];

    if (branchId && branchId !== 'all') {
      conditions.push('l.branch_id = ?');
      params.push(Number(branchId));
    }
    if (sessionId && sessionId !== 'all') {
      conditions.push('l.session_id = ?');
      params.push(Number(sessionId));
    }
    if (counsellorId && counsellorId !== 'all') {
      conditions.push('l.counsellor_id = ?');
      params.push(Number(counsellorId));
    } else if (req.user?.role === 'counsellor' && req.user.counsellor_id) {
      conditions.push('l.counsellor_id = ?');
      params.push(req.user.counsellor_id);
    }
    // Marketing sees only the leads they onboarded, and no pipeline/team details
    const isMarketing = req.user?.role === 'marketing';
    if (isMarketing) {
      conditions.push('l.created_by = ?');
      params.push(req.user!.id);
    }

    const whereSql = conditions.join(' AND ');

    const allLeads = await db.prepare(`
      SELECT l.*, s.full_name, COALESCE(${LEAD_COURSE_NAMES_SQL}, c.name) as course_name, ${LEAD_COURSE_IDS_SQL} as course_ids,
             c.code as course_code, c.image_url as course_image,
             COALESCE(b.name, 'No Campus') as branch_name, COALESCE(ls.name, 'Not Specified') as source_name
      FROM leads l
      JOIN students s ON s.id = l.student_id
      JOIN courses c ON c.id = l.course_id
      LEFT JOIN branches b ON b.id = l.branch_id
      LEFT JOIN lead_sources ls ON ls.id = l.source_id
      WHERE ${whereSql}
    `).all(...params) as Array<{
      id: number;
      stage: string;
      is_sample: number;
      created_at: string;
      source_name: string;
      course_name: string;
      course_ids: number[] | null;
      course_code: string;
      course_image: string | null;
      branch_name: string;
      lost_reason: string | null;
    }>;

    const total_enquiries = allLeads.length;
    const new_leads = allLeads.filter((l) => l.stage === 'New Lead').length;
    const admitted = allLeads.filter((l) => l.stage === 'Enrolled' || l.stage === 'Admitted').length;
    const lost = allLeads.filter((l) => l.stage === 'Not Interested / Lost').length;
    const active_leads = total_enquiries - admitted - lost;
    const conversion_rate = total_enquiries > 0 ? Number(((admitted / total_enquiries) * 100).toFixed(1)) : 0;

    const taskScope = buildScopeWhere(scope, 'f');
    const taskConds = [taskScope];
    const taskParams: unknown[] = [];
    if (req.user?.role === 'counsellor' && req.user.counsellor_id) {
      taskConds.push('f.counsellor_id = ?');
      taskParams.push(req.user.counsellor_id);
    }
    if (isMarketing) {
      taskConds.push('f.lead_id IN (SELECT id FROM leads WHERE created_by = ?)');
      taskParams.push(req.user!.id);
    }
    const tasks = await db.prepare(`SELECT status, due_at FROM follow_up_tasks f WHERE ${taskConds.join(' AND ')}`).all(...taskParams) as Array<{
      status: string;
      due_at: string;
    }>;
    const nowIso = new Date().toISOString();
    const pending_followups = tasks.filter((t) => t.status === 'Pending' || t.status === 'Overdue' || t.status === 'Escalated').length;
    const overdue_followups = tasks.filter(
      (t) => t.status === 'Overdue' || (t.status === 'Pending' && t.due_at < nowIso)
    ).length;

    const ownerSql = isMarketing ? ' AND created_by = ?' : '';
    const ownerParams = isMarketing ? [req.user!.id] : [];
    const sample_count = (await db.prepare(`SELECT COUNT(*) as c FROM leads WHERE is_sample = 1${ownerSql}`).get(...ownerParams) as { c: number }).c;
    const real_count = (await db.prepare(`SELECT COUNT(*) as c FROM leads WHERE is_sample = 0${ownerSql}`).get(...ownerParams) as { c: number }).c;

    const revenueRow = await db.prepare(`
      SELECT COALESCE(SUM(p.amount), 0) as total
      FROM payments p
      JOIN leads l ON l.id = p.lead_id
      WHERE p.status = 'Paid' AND ${whereSql}
    `).get(...params) as { total: number };

    const stageOrder = Array.from(VALID_STAGES);
    const funnel = stageOrder.map((stage) => {
      const count = allLeads.filter((l) => l.stage === stage).length;
      return {
        stage,
        count,
        percentage: total_enquiries > 0 ? Number(((count / total_enquiries) * 100).toFixed(1)) : 0,
      };
    });

    const dailyMap = new Map<string, { enquiries: number; admissions: number }>();
    for (let i = 13; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      dailyMap.set(key, { enquiries: 0, admissions: 0 });
    }
    for (const l of allLeads) {
      const day = l.created_at.slice(0, 10);
      const entry = dailyMap.get(day);
      if (entry) {
        entry.enquiries += 1;
        if (l.stage === 'Enrolled' || l.stage === 'Admitted') entry.admissions += 1;
      }
    }
    const daily_trend = Array.from(dailyMap.entries()).map(([date, val]) => ({
      date: date.slice(5),
      ...val,
    }));

    const monthlyMap = new Map<string, { enquiries: number; admissions: number }>();
    for (let i = 5; i >= 0; i--) {
      const d = new Date();
      d.setMonth(d.getMonth() - i);
      const key = d.toISOString().slice(0, 7);
      monthlyMap.set(key, { enquiries: 0, admissions: 0 });
    }
    for (const l of allLeads) {
      const month = l.created_at.slice(0, 7);
      const entry = monthlyMap.get(month);
      if (entry) {
        entry.enquiries += 1;
        if (l.stage === 'Enrolled' || l.stage === 'Admitted') entry.admissions += 1;
      }
    }
    const monthly_trend = Array.from(monthlyMap.entries()).map(([month, val]) => ({
      month,
      ...val,
    }));

    const groupBy = <T extends string>(keyFn: (l: (typeof allLeads)[number]) => T) => {
      const map = new Map<string, { total: number; admitted: number }>();
      for (const l of allLeads) {
        const k = keyFn(l);
        const cur = map.get(k) || { total: 0, admitted: 0 };
        cur.total += 1;
        if (l.stage === 'Enrolled' || l.stage === 'Admitted') cur.admitted += 1;
        map.set(k, cur);
      }
      return map;
    };

    const source_breakdown = Array.from(groupBy((l) => l.source_name).entries()).map(([source, v]) => ({
      source,
      total: v.total,
      admitted: v.admitted,
      conversion_rate: v.total > 0 ? Number(((v.admitted / v.total) * 100).toFixed(1)) : 0,
    })).sort((a, b) => b.total - a.total);

    const allCourses = await db.prepare('SELECT id, code, name, image_url FROM courses ORDER BY id').all() as Array<{
      id: number;
      code: string;
      name: string;
      image_url: string | null;
    }>;

    const course_breakdown = allCourses.map((crs) => {
      const matching = allLeads.filter((l) => (l.course_ids ?? []).includes(crs.id));
      const total = matching.length;
      const adm = matching.filter((l) => l.stage === 'Enrolled' || l.stage === 'Admitted').length;
      return {
        code: crs.code,
        course: crs.name,
        image_url: crs.image_url,
        total,
        admitted: adm,
        conversion_rate: total > 0 ? Number(((adm / total) * 100).toFixed(1)) : 0,
      };
    });

    const branch_breakdown = Array.from(groupBy((l) => l.branch_name).entries()).map(([branch, v]) => ({
      branch,
      total: v.total,
      admitted: v.admitted,
      conversion_rate: v.total > 0 ? Number(((v.admitted / v.total) * 100).toFixed(1)) : 0,
    })).sort((a, b) => b.total - a.total);

    const lostMap = new Map<string, number>();
    for (const l of allLeads) {
      if (l.stage === 'Not Interested / Lost') {
        const r = l.lost_reason || 'Unspecified Reason';
        lostMap.set(r, (lostMap.get(r) || 0) + 1);
      }
    }
    const lost_reasons = Array.from(lostMap.entries()).map(([reason, count]) => ({ reason, count }));

    const counsellorRows = await db.prepare(`
      SELECT c.*, u.full_name, u.email, u.avatar_url, b.name as branch_name
      FROM counsellors c
      JOIN users u ON u.id = c.user_id
      LEFT JOIN branches b ON b.id = c.branch_id
      WHERE u.is_active = 1
    `).all() as Array<{
      id: number;
      user_id: number;
      full_name: string;
      email: string;
      avatar_url: string | null;
      employee_code: string;
      specialization: string;
      daily_call_target: number;
      monthly_admission_target: number;
      branch_id: number | null;
      branch_name?: string;
      is_available: number;
    }>;

    const scopeLeadFilter = buildScopeWhere(scope, 'l');
    const todayPrefix = new Date().toISOString().slice(0, 10);

    const counsellor_performance = isMarketing ? [] : (await Promise.all(counsellorRows.map(async (c) => {
      const cLeads = await db.prepare(`SELECT stage FROM leads l WHERE l.counsellor_id = ? AND ${scopeLeadFilter}`).all(c.id) as Array<{ stage: string }>;
      const total_leads = cLeads.length;
      const admitted_count = cLeads.filter((x) => x.stage === 'Enrolled' || x.stage === 'Admitted').length;
      const active_leads = cLeads.filter((x) => x.stage !== 'Enrolled' && x.stage !== 'Admitted' && x.stage !== 'Not Interested / Lost').length;
      const conv = total_leads > 0 ? Number(((admitted_count / total_leads) * 100).toFixed(1)) : 0;

      const calls_today = (await db.prepare(`
        SELECT COUNT(*) as cnt FROM communication_logs
        WHERE user_id = ? AND channel = 'Call' AND substr(created_at, 1, 10) = ?
      `).get(c.user_id, todayPrefix) as { cnt: number }).cnt;

      const comms_count = (await db.prepare(`
        SELECT COUNT(*) as cnt FROM communication_logs WHERE user_id = ?
      `).get(c.user_id) as { cnt: number }).cnt;

      const overdue_tasks = (await db.prepare(`
        SELECT COUNT(*) as cnt FROM follow_up_tasks
        WHERE counsellor_id = ? AND (status = 'Overdue' OR (status = 'Pending' AND due_at < ?))
      `).get(c.id, nowIso) as { cnt: number }).cnt;

      return {
        ...c,
        total_leads,
        active_leads,
        admitted_count,
        conversion_rate: conv,
        calls_today,
        comms_count,
        overdue_tasks,
      };
    }))).sort((a, b) => b.admitted_count - a.admitted_count || b.conversion_rate - a.conversion_rate);

    res.json({
      summary: {
        total_enquiries,
        new_leads,
        active_leads,
        admitted,
        lost,
        conversion_rate,
        pending_followups,
        overdue_followups,
        sample_count,
        real_count,
        revenue_collected: canSeeFinance(req.user) ? revenueRow.total : null,
      },
      funnel: isMarketing ? [] : funnel,
      daily_trend: isMarketing ? [] : daily_trend,
      monthly_trend: isMarketing ? [] : monthly_trend,
      source_breakdown,
      course_breakdown,
      branch_breakdown,
      lost_reasons,
      counsellor_performance,
    });
  });

  // ---------------- Leads & Students ----------------
  router.get('/leads', requireAuth, async (req: AuthedRequest, res: Response) => {
    const { search = '', stage = 'all', branchId = 'all', courseId = 'all', counsellorId = 'all', sourceId = 'all', scope = 'all' } = req.query;
    const conds: string[] = [buildScopeWhere(scope, 'l')];
    const params: unknown[] = [];

    if (req.user?.role === 'counsellor' && req.user.counsellor_id) {
      conds.push('(l.counsellor_id = ? OR l.counsellor_id IS NULL)');
      params.push(req.user.counsellor_id);
    }
    if (onlyOwnLeads(req.user)) {
      conds.push('l.created_by = ?');
      params.push(req.user.id);
    }
    if (stage !== 'all') {
      conds.push('l.stage = ?');
      params.push(String(stage));
    }
    if (branchId !== 'all') {
      conds.push('l.branch_id = ?');
      params.push(Number(branchId));
    }
    if (courseId !== 'all') {
      conds.push('EXISTS (SELECT 1 FROM lead_courses lcf WHERE lcf.lead_id = l.id AND lcf.course_id = ?)');
      params.push(Number(courseId));
    }
    if (counsellorId !== 'all') {
      conds.push('l.counsellor_id = ?');
      params.push(Number(counsellorId));
    }
    if (sourceId !== 'all') {
      conds.push('l.source_id = ?');
      params.push(Number(sourceId));
    }
    if (String(search).trim()) {
      const q = `%${String(search).trim()}%`;
      conds.push(`(s.full_name ILIKE ? OR s.email ILIKE ? OR s.phone ILIKE ? OR s.student_uid ILIKE ? OR ${LEAD_COURSE_NAMES_SQL} ILIKE ?)`);
      params.push(q, q, q, q, q);
    }

    const rows = await db.prepare(`
      SELECT
        l.*,
        s.student_uid, s.full_name, s.email, s.phone, s.alt_phone, s.dob, s.gender,
        s.city, s.state, s.guardian_name, s.guardian_phone, s.guardian_relation,
        s.previous_institution, s.qualification, s.percentage_gpa, s.entrance_score, s.occupation, s.country,
        COALESCE(${LEAD_COURSE_NAMES_SQL}, c.name) as course_name, ${LEAD_COURSE_IDS_SQL} as course_ids,
        c.code as course_code, c.tuition_fee, c.image_url as course_image,
        b.name as branch_name,
        u.full_name as counsellor_name, u.avatar_url as counsellor_avatar,
        ls.name as source_name,
        cmp.name as campaign_name,
        ses.name as session_name
      FROM leads l
      JOIN students s ON s.id = l.student_id
      JOIN courses c ON c.id = l.course_id
      LEFT JOIN branches b ON b.id = l.branch_id
      LEFT JOIN counsellors co ON co.id = l.counsellor_id
      LEFT JOIN users u ON u.id = co.user_id
      LEFT JOIN lead_sources ls ON ls.id = l.source_id
      LEFT JOIN campaigns cmp ON cmp.id = l.campaign_id
      LEFT JOIN academic_sessions ses ON ses.id = l.session_id
      WHERE ${conds.join(' AND ')}
      ORDER BY l.updated_at DESC, l.id DESC
    `).all(...params);

    if (!canSeeFinance(req.user)) {
      for (const r of rows as Array<Record<string, unknown>>) r.tuition_fee = null;
    }
    res.json({ leads: rows });
  });

  router.get('/leads/check-duplicate', requireAuth, async (req: AuthedRequest, res: Response) => {
    const { email = '', phone = '', excludeStudentId } = req.query;
    const cleanEmail = String(email).trim().toLowerCase();
    const cleanPhone = String(phone).replace(/\D/g, '');
    if (!cleanEmail && cleanPhone.length < 6) {
      res.json({ duplicates: [] });
      return;
    }

    const allStudents = await db.prepare(`
      SELECT s.id, s.student_uid, s.full_name, s.email, s.phone, l.stage, l.id as lead_id
      FROM students s
      LEFT JOIN leads l ON l.student_id = s.id
    `).all() as Array<{ id: number; student_uid: string; full_name: string; email: string; phone: string; stage: string; lead_id: number }>;

    const duplicates = allStudents.filter((s) => {
      if (excludeStudentId && s.id === Number(excludeStudentId)) return false;
      const emailMatch = cleanEmail && s.email.toLowerCase() === cleanEmail;
      const phoneDigits = s.phone.replace(/\D/g, '');
      const phoneMatch = cleanPhone.length >= 6 && phoneDigits.endsWith(cleanPhone.slice(-8));
      return emailMatch || phoneMatch;
    });

    res.json({ duplicates });
  });

  // ---------------- Public website contact form → new lead ----------------
  const contactAllowedOrigins = (process.env.CONTACT_ALLOWED_ORIGINS || '*').split(',').map((s) => s.trim()).filter(Boolean);
  const contactHits = new Map<string, number[]>();
  const CONTACT_WINDOW_MS = 15 * 60 * 1000;
  const CONTACT_MAX_PER_WINDOW = 10;

  function setContactCors(req: Request, res: Response): void {
    const origin = req.headers.origin;
    if (contactAllowedOrigins.includes('*')) {
      res.setHeader('Access-Control-Allow-Origin', '*');
    } else if (origin && contactAllowedOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Api-Key');
  }

  router.options('/contact', (req: Request, res: Response) => {
    setContactCors(req, res);
    res.sendStatus(204);
  });

  router.post('/contact', async (req: Request, res: Response) => {
    setContactCors(req, res);
    const body = (req.body ?? {}) as Record<string, unknown>;

    const requiredKey = process.env.CONTACT_API_KEY;
    if (requiredKey && req.headers['x-api-key'] !== requiredKey && body.api_key !== requiredKey) {
      res.status(401).json({ error: 'Invalid API key' });
      return;
    }

    // Honeypot: real visitors never fill this hidden field; pretend success to bots.
    if (String(body.website ?? body._gotcha ?? '').trim()) {
      res.status(201).json({ success: true });
      return;
    }

    const ip = req.ip || 'unknown';
    const now = Date.now();
    const recent = (contactHits.get(ip) ?? []).filter((t) => now - t < CONTACT_WINDOW_MS);
    if (recent.length >= CONTACT_MAX_PER_WINDOW) {
      res.status(429).json({ error: 'Too many submissions. Please try again later.' });
      return;
    }
    recent.push(now);
    contactHits.set(ip, recent);

    const str = (v: unknown, max = 500) => String(v ?? '').trim().slice(0, max);
    const fullName = str(body.full_name ?? body.name, 150);
    const email = str(body.email, 200);
    const phone = str(body.phone ?? body.mobile, 30);
    const message = str(body.message ?? body.notes, 3000);
    const city = str(body.city, 100) || null;
    const courseInput = str(body.course_id ?? body.course, 200);

    if (!fullName || !email || !phone) {
      res.status(400).json({ error: 'Name, email and phone are required' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please provide a valid email address' });
      return;
    }
    if (phone.replace(/\D/g, '').length < 6) {
      res.status(400).json({ error: 'Please provide a valid phone number' });
      return;
    }

    // Match an explicitly requested course. Contacts without a valid course choice
    // belong to the NOT SPECIFIED bucket instead of being assigned the first catalog course.
    let course: { id: number; name: string } | undefined;
    if (courseInput) {
      course = (/^\d+$/.test(courseInput)
        ? await db.prepare('SELECT id, name FROM courses WHERE id = ? AND is_active = 1').get(Number(courseInput))
        : await db.prepare('SELECT id, name FROM courses WHERE is_active = 1 AND (LOWER(code) = LOWER(?) OR LOWER(name) = LOWER(?)) ORDER BY id LIMIT 1').get(courseInput, courseInput)
      ) as { id: number; name: string } | undefined;
    }
    const courseMatched = !!course;
    if (!course) {
      const branch = await db.prepare('SELECT id FROM branches WHERE is_active = 1 ORDER BY is_sample ASC, id ASC LIMIT 1').get() as { id: number } | undefined;
      if (branch) {
        const undecidedCode = 'CONTACT-UNDECIDED';
        course = await db.prepare('SELECT id, name FROM courses WHERE code = ? AND is_active = 1').get(undecidedCode) as { id: number; name: string } | undefined;
        if (!course) {
          const created = await db.prepare(`
            INSERT INTO courses (code, name, department, degree_level, duration, tuition_fee, seats_total, image_url, branch_id, is_active, is_sample)
            VALUES (?, 'NOT SPECIFIED', 'Unclassified enquiry', 'Course to be confirmed', 'TBC', 0, 0, NULL, ?, 1, 0)
          `).run(undecidedCode, branch.id);
          course = { id: created.lastInsertRowid, name: 'NOT SPECIFIED' };
        }
      }
    }
    if (!course) {
      res.status(503).json({ error: 'No courses are configured yet' });
      return;
    }

    let source = await db.prepare("SELECT id FROM lead_sources WHERE name ILIKE '%website%' ORDER BY id LIMIT 1").get() as { id: number } | undefined;
    if (!source) {
      source = { id: Number((await db.prepare('INSERT INTO lead_sources (name, channel_type) VALUES (?, ?)').run('Website Contact Form', 'Organic Web')).lastInsertRowid) };
    }

    const notes = [
      'Submitted via website contact form.',
      message ? `Message: ${message}` : '',
      courseInput && !courseMatched ? `Course requested: ${courseInput}` : '',
    ].filter(Boolean).join('\n');

    const createdId = await db.transaction(async () => {
      const uid = await generateStudentUid();
      const ts = new Date().toISOString();
      const nextFollow = hoursFromNowIso(24);

      const stId = (await db.prepare(`
        INSERT INTO students (student_uid, full_name, email, phone, city, is_sample, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 0, ?, ?)
      `).run(uid, fullName, email, phone, city, ts, ts)).lastInsertRowid;

      const leadId = (await db.prepare(`
        INSERT INTO leads (
          student_id, course_id, source_id, stage, priority, classification, lead_score, notes,
          next_followup_at, is_sample, created_at, updated_at
        ) VALUES (?, ?, ?, 'New Lead', 'Medium', 'Unclassified', 50, ?, ?, 0, ?, ?)
      `).run(stId, course!.id, source!.id, notes, nextFollow, ts, ts)).lastInsertRowid;

      await setLeadCourses(Number(leadId), [course!.id]);

      await db.prepare(`
        INSERT INTO admission_history (lead_id, from_stage, to_stage, changed_by_user_id, note, created_at)
        VALUES (?, NULL, 'New Lead', NULL, 'Lead created from website contact form', ?)
      `).run(leadId, ts);

      await db.prepare(`
        INSERT INTO follow_up_tasks (lead_id, counsellor_id, title, task_type, due_at, status, priority, is_sample, created_at)
        VALUES (?, NULL, ?, 'Call', ?, 'Pending', 'Medium', 0, ?)
      `).run(leadId, `Initial contact: ${fullName}`, nextFollow, ts);

      const managers = await db.prepare("SELECT id FROM users WHERE role IN ('super_admin', 'admin') AND is_active = 1").all() as Array<{ id: number }>;
      for (const m of managers) {
        await db.prepare(`
          INSERT INTO notifications (user_id, title, message, type, link_tab, related_lead_id)
          VALUES (?, 'New Website Enquiry', ?, 'assignment', 'leads', ?)
        `).run(m.id, `${fullName} (${uid}) submitted the website contact form.`, leadId);
      }

      await writeAudit(undefined, 'CREATE_LEAD', 'lead', leadId, `Website contact form lead ${uid} (${fullName})`);
      return leadId;
    })();

    broadcastEvent('lead_created', { leadId: createdId });
    res.status(201).json({ success: true, id: createdId });
  });

  router.post('/leads', requireAuth, requireRoles(...ROLES.leadCreate), async (req: AuthedRequest, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const fullName = String(body.full_name || '').trim();
    const email = String(body.email || '').trim();
    const phone = String(body.phone || '').trim();
    const courseIds = parseCourseIds(body) ?? [];
    const courseId = courseIds[0];
    const branchId = body.branch_id ? Number(body.branch_id) : null;
    const sourceId = body.source_id ? Number(body.source_id) : null;
    const sessionId = body.session_id ? Number(body.session_id) : null;

    if (!fullName || !email || !phone || !courseId) {
      res.status(400).json({ error: 'Student name, email, phone, and at least one course are required' });
      return;
    }
    if (!String(body.notes ?? '').trim()) {
      res.status(400).json({ error: 'Counsellor notes are required' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please provide a valid email address' });
      return;
    }

    const stage = VALID_STAGES.has(String(body.stage)) ? String(body.stage) : 'New Lead';
    const priority = ['High', 'Medium', 'Low'].includes(String(body.priority)) ? String(body.priority) : 'Medium';
    const classification = ['Hot', 'Warm', 'Cold', 'Unclassified'].includes(String(body.classification)) ? String(body.classification) : 'Warm';
    const counsellorId = body.counsellor_id ? Number(body.counsellor_id) : (req.user?.counsellor_id ?? null);
    const campaignId = body.campaign_id ? Number(body.campaign_id) : null;
    const isSample = body.is_sample ? 1 : 0;

    const createdId = await db.transaction(async () => {
      const uid = await generateStudentUid();
      const now = new Date().toISOString();

      const stId = (await db.prepare(`
        INSERT INTO students (
          student_uid, full_name, email, phone, alt_phone, dob, gender, city, state,
          guardian_name, guardian_phone, guardian_relation,
          previous_institution, qualification, percentage_gpa, entrance_score,
          occupation, country, is_sample, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        uid, fullName, email, phone,
        body.alt_phone ? String(body.alt_phone) : null,
        body.dob ? String(body.dob) : null,
        body.gender ? String(body.gender) : null,
        body.city ? String(body.city) : null,
        body.state ? String(body.state) : null,
        body.guardian_name ? String(body.guardian_name) : null,
        body.guardian_phone ? String(body.guardian_phone) : null,
        body.guardian_relation ? String(body.guardian_relation) : null,
        body.previous_institution ? String(body.previous_institution) : null,
        body.qualification ? String(body.qualification) : null,
        body.percentage_gpa ? String(body.percentage_gpa) : null,
        body.entrance_score ? String(body.entrance_score) : null,
        body.occupation === 'Working Professional' ? 'Working Professional' : 'Student',
        String(body.country ?? '').trim().slice(0, 100) || 'India',
        isSample, now, now
      )).lastInsertRowid;

      const nextFollow = body.next_followup_at ? String(body.next_followup_at) : hoursFromNowIso(24);
      const leadId = (await db.prepare(`
        INSERT INTO leads (
          student_id, course_id, branch_id, counsellor_id, source_id, campaign_id, session_id,
          stage, priority, classification, lead_score, notes, next_followup_at,
          is_sample, created_at, updated_at, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        stId, courseId, branchId, counsellorId, sourceId, campaignId, sessionId,
        stage, priority, classification, Number(body.lead_score) || 65,
        body.notes ? String(body.notes) : null,
        nextFollow, isSample, now, now, req.user?.id ?? null
      )).lastInsertRowid;

      await setLeadCourses(Number(leadId), courseIds);

      await db.prepare(`
        INSERT INTO admission_history (lead_id, from_stage, to_stage, changed_by_user_id, note, created_at)
        VALUES (?, NULL, ?, ?, 'Lead record created', ?)
      `).run(leadId, stage, req.user?.id ?? null, now);

      await db.prepare(`
        INSERT INTO follow_up_tasks (lead_id, counsellor_id, title, task_type, due_at, status, priority, is_sample, created_at)
        VALUES (?, ?, ?, 'Call', ?, 'Pending', ?, ?, ?)
      `).run(leadId, counsellorId, `Initial contact: ${fullName}`, nextFollow, priority, isSample, now);

      if (counsellorId) {
        const coUser = await db.prepare('SELECT user_id FROM counsellors WHERE id = ?').get(counsellorId) as { user_id: number } | undefined;
        if (coUser) {
          await db.prepare(`
            INSERT INTO notifications (user_id, title, message, type, link_tab, related_lead_id)
            VALUES (?, 'New Lead Assigned', ?, 'assignment', 'leads', ?)
          `).run(coUser.user_id, `${fullName} (${uid}) has been assigned to your pipeline.`, leadId);
        }
      }

      await writeAudit(req.user, 'CREATE_LEAD', 'lead', leadId, `Created student lead ${uid} (${fullName})`);
      return leadId;
    })();

    broadcastEvent('lead_created', { leadId: createdId });
    res.status(201).json({ id: createdId });
  });

  router.put('/leads/:id', requireAuth, requireRoles(...ROLES.leadWork), async (req: AuthedRequest, res: Response) => {
    const leadId = Number(req.params.id);
    const existing = await db.prepare('SELECT * FROM leads WHERE id = ?').get(leadId) as { id: number; student_id: number; stage: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Lead not found' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const courseIds = parseCourseIds(body);
    if (courseIds && courseIds.length === 0) {
      res.status(400).json({ error: 'Select at least one course' });
      return;
    }
    if (!String(body.notes ?? '').trim()) {
      res.status(400).json({ error: 'Counsellor notes are required' });
      return;
    }
    const now = new Date().toISOString();

    await db.transaction(async () => {
      await db.prepare(`
        UPDATE students SET
          full_name = COALESCE(?, full_name),
          email = COALESCE(?, email),
          phone = COALESCE(?, phone),
          alt_phone = ?,
          dob = ?,
          gender = ?,
          city = ?,
          state = ?,
          guardian_name = ?,
          guardian_phone = ?,
          guardian_relation = ?,
          previous_institution = ?,
          qualification = ?,
          percentage_gpa = ?,
          entrance_score = ?,
          occupation = COALESCE(?, occupation),
          country = COALESCE(?, country),
          updated_at = ?
        WHERE id = ?
      `).run(
        body.full_name ? String(body.full_name).trim() : null,
        body.email ? String(body.email).trim() : null,
        body.phone ? String(body.phone).trim() : null,
        body.alt_phone ? String(body.alt_phone) : null,
        body.dob ? String(body.dob) : null,
        body.gender ? String(body.gender) : null,
        body.city ? String(body.city) : null,
        body.state ? String(body.state) : null,
        body.guardian_name ? String(body.guardian_name) : null,
        body.guardian_phone ? String(body.guardian_phone) : null,
        body.guardian_relation ? String(body.guardian_relation) : null,
        body.previous_institution ? String(body.previous_institution) : null,
        body.qualification ? String(body.qualification) : null,
        body.percentage_gpa ? String(body.percentage_gpa) : null,
        body.entrance_score ? String(body.entrance_score) : null,
        ['Student', 'Working Professional'].includes(String(body.occupation)) ? String(body.occupation) : null,
        String(body.country ?? '').trim().slice(0, 100) || null,
        now,
        existing.student_id
      );

      await db.prepare(`
        UPDATE leads SET
          course_id = COALESCE(?, course_id),
          branch_id = COALESCE(?, branch_id),
          counsellor_id = ?,
          source_id = ?,
          campaign_id = ?,
          session_id = ?,
          priority = COALESCE(?, priority),
          classification = COALESCE(?, classification),
          notes = ?,
          updated_at = ?
        WHERE id = ?
      `).run(
        courseIds && courseIds.length > 0 ? courseIds[0] : null,
        body.branch_id ? Number(body.branch_id) : null,
        body.counsellor_id ? Number(body.counsellor_id) : null,
        body.source_id ? Number(body.source_id) : null,
        body.campaign_id ? Number(body.campaign_id) : null,
        body.session_id ? Number(body.session_id) : null,
        body.priority ? String(body.priority) : null,
        body.classification ? String(body.classification) : null,
        body.notes ? String(body.notes) : null,
        now,
        leadId
      );

      if (courseIds && courseIds.length > 0) {
        await setLeadCourses(leadId, courseIds);
      }

      await writeAudit(req.user, 'UPDATE_LEAD', 'lead', leadId, `Updated student & lead record #${leadId}`);
    })();

    broadcastEvent('lead_updated', { leadId });
    res.json({ ok: true });
  });

  router.patch('/leads/:id/stage', requireAuth, requireRoles(...ROLES.leadWork), async (req: AuthedRequest, res: Response) => {
    const leadId = Number(req.params.id);
    const { stage, note, lost_reason } = req.body as { stage?: string; note?: string; lost_reason?: string };
    if (!stage || !VALID_STAGES.has(stage)) {
      res.status(400).json({ error: 'Valid pipeline stage is required' });
      return;
    }

    const existing = await db.prepare(`
      SELECT l.*, s.full_name, s.student_uid
      FROM leads l
      JOIN students s ON s.id = l.student_id
      WHERE l.id = ?
    `).get(leadId) as { id: number; stage: string; counsellor_id: number | null; is_sample: number; full_name: string; student_uid: string } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Lead not found' });
      return;
    }

    const now = new Date().toISOString();
    await db.transaction(async () => {
      await db.prepare(`
        UPDATE leads SET stage = ?, lost_reason = COALESCE(?, lost_reason), updated_at = ? WHERE id = ?
      `).run(stage, lost_reason || null, now, leadId);

      await db.prepare(`
        INSERT INTO admission_history (lead_id, from_stage, to_stage, changed_by_user_id, note, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(leadId, existing.stage, stage, req.user?.id ?? null, note || `Moved from ${existing.stage} to ${stage}`, now);

      const autoFollowStages: Record<string, { type: string; hours: number; title: string }> = {
        'Contacted': { type: 'WhatsApp', hours: 48, title: `Share Goethe Kolleg brochure & demo invite: ${existing.full_name}` },
        'Counselling Scheduled': { type: 'Counselling Session', hours: 24, title: `Conduct counselling session: ${existing.full_name}` },
        'Fee Related Issues': { type: 'Call', hours: 24, title: `Resolve fee related issue: ${existing.full_name}` },
        'Application in Progress': { type: 'Document Check', hours: 48, title: `Verify registration documents: ${existing.full_name}` },
        'Fee Pending': { type: 'Call', hours: 24, title: `Confirm course fee payment: ${existing.full_name}` },
        'Future Follow-up': { type: 'Call', hours: 168, title: `Next batch re-engagement: ${existing.full_name}` },
      };

      const rule = autoFollowStages[stage];
      if (rule) {
        const dueAt = hoursFromNowIso(rule.hours);
        await db.prepare(`
          INSERT INTO follow_up_tasks (lead_id, counsellor_id, title, task_type, due_at, status, priority, is_sample, created_at)
          VALUES (?, ?, ?, ?, ?, 'Pending', 'Medium', ?, ?)
        `).run(leadId, existing.counsellor_id, rule.title, rule.type, dueAt, existing.is_sample, now);
        await db.prepare('UPDATE leads SET next_followup_at = ? WHERE id = ?').run(dueAt, leadId);
      }

      if (stage === 'Enrolled') {
        await db.prepare(`
          INSERT INTO notifications (user_id, title, message, type, link_tab, related_lead_id)
          VALUES (NULL, 'New Admission Confirmed', ?, 'admission', 'pipeline', ?)
        `).run(`${existing.full_name} (${existing.student_uid}) has been admitted!`, leadId);
      }

      await writeAudit(req.user, 'STAGE_CHANGE', 'lead', leadId, `${existing.student_uid}: ${existing.stage} -> ${stage}`);
    })();

    broadcastEvent('pipeline_changed', { leadId, stage });
    res.json({ ok: true, stage });
  });

  router.delete('/leads/:id', requireAuth, requireRoles(...ROLES.managers), async (req: AuthedRequest, res: Response) => {
    const leadId = Number(req.params.id);
    const lead = await db.prepare('SELECT l.id, l.student_id, s.student_uid FROM leads l JOIN students s ON s.id = l.student_id WHERE l.id = ?').get(leadId) as
      | { id: number; student_id: number; student_uid: string }
      | undefined;
    if (!lead) {
      res.status(404).json({ error: 'Lead not found' });
      return;
    }
    await db.transaction(async () => {
      await db.prepare('DELETE FROM leads WHERE id = ?').run(leadId);
      await db.prepare('DELETE FROM students WHERE id = ?').run(lead.student_id);
      await writeAudit(req.user, 'DELETE_LEAD', 'lead', leadId, `Deleted student lead ${lead.student_uid}`);
    })();
    broadcastEvent('lead_deleted', { leadId });
    res.json({ ok: true });
  });

  router.post('/leads/import', requireAuth, requireRoles(...ROLES.leadCreate), async (req: AuthedRequest, res: Response) => {
    const { rows, branch_id, course_id, source_id, session_id, skipDuplicates = true } = req.body as {
      rows?: Array<Record<string, string>>;
      branch_id?: number;
      course_id?: number;
      source_id?: number;
      session_id?: number;
      skipDuplicates?: boolean;
    };

    if (!Array.isArray(rows) || rows.length === 0) {
      res.status(400).json({ error: 'No student rows provided for import' });
      return;
    }

    const defaultBranch = branch_id || null;
    const defaultCourse = course_id || (await db.prepare('SELECT id FROM courses LIMIT 1').get() as { id: number }).id;
    const defaultSource = source_id || null;
    const defaultSession = session_id || null;

    let imported = 0;
    let skipped = 0;
    const errors: string[] = [];

    await db.transaction(async () => {
      const existingRows = await db.prepare('SELECT email, phone FROM students').all() as Array<{ email: string; phone: string }>;
      const existingEmails = new Set(existingRows.map((r) => r.email.toLowerCase()));
      const existingPhones = new Set(existingRows.map((r) => r.phone.replace(/\D/g, '').slice(-8)));

      const now = new Date().toISOString();
      for (const [idx, r] of rows.entries()) {
        const name = (r.full_name || r.name || '').trim();
        const email = (r.email || '').trim();
        const phone = (r.phone || '').trim();
        if (!name || !email || !phone) {
          errors.push(`Row ${idx + 1}: missing name, email, or phone`);
          continue;
        }
        const phoneKey = phone.replace(/\D/g, '').slice(-8);
        if (skipDuplicates && (existingEmails.has(email.toLowerCase()) || (phoneKey.length >= 6 && existingPhones.has(phoneKey)))) {
          skipped += 1;
          continue;
        }

        const uid = await generateStudentUid();
        const stId = (await db.prepare(`
          INSERT INTO students (student_uid, full_name, email, phone, city, guardian_name, guardian_phone, qualification, percentage_gpa, is_sample, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
        `).run(uid, name, email, phone, r.city || null, r.guardian_name || null, r.guardian_phone || null, r.qualification || null, r.gpa || null, now, now)).lastInsertRowid;

        const leadId = (await db.prepare(`
          INSERT INTO leads (student_id, course_id, branch_id, counsellor_id, source_id, session_id, stage, priority, classification, lead_score, notes, is_sample, created_at, updated_at, created_by)
          VALUES (?, ?, ?, ?, ?, ?, 'New Lead', 'Medium', 'Warm', 60, ?, 0, ?, ?, ?)
        `).run(stId, defaultCourse, defaultBranch, req.user?.counsellor_id ?? null, defaultSource, defaultSession, r.notes || 'Imported institutional batch record', now, now, req.user?.id ?? null)).lastInsertRowid;

        await setLeadCourses(Number(leadId), [defaultCourse]);

        await db.prepare(`
          INSERT INTO admission_history (lead_id, from_stage, to_stage, changed_by_user_id, note, created_at)
          VALUES (?, NULL, 'New Lead', ?, 'Imported via batch upload', ?)
        `).run(leadId, req.user?.id ?? null, now);

        existingEmails.add(email.toLowerCase());
        if (phoneKey) existingPhones.add(phoneKey);
        imported += 1;
      }

      await writeAudit(req.user, 'IMPORT_LEADS', 'lead', null, `Imported ${imported} real institutional leads (${skipped} duplicates skipped)`);
    })();

    broadcastEvent('leads_imported', { imported });
    res.json({ imported, skipped, errors });
  });

  // ---------------- Lead Detail, Applications, Docs, Payments ----------------
  router.get('/leads/:id/detail', requireAuth, async (req: AuthedRequest, res: Response) => {
    const leadId = Number(req.params.id);
    const lead = await db.prepare(`
      SELECT l.*, s.student_uid, s.full_name, s.email, s.phone, s.alt_phone, s.dob, s.gender,
             s.city, s.state, s.guardian_name, s.guardian_phone, s.guardian_relation,
             s.previous_institution, s.qualification, s.percentage_gpa, s.entrance_score, s.occupation, s.country,
             COALESCE(${LEAD_COURSE_NAMES_SQL}, c.name) as course_name, ${LEAD_COURSE_IDS_SQL} as course_ids,
             c.code as course_code, c.tuition_fee, c.image_url as course_image,
             b.name as branch_name, u.full_name as counsellor_name,
             ls.name as source_name, cmp.name as campaign_name, ses.name as session_name
      FROM leads l
      JOIN students s ON s.id = l.student_id
      JOIN courses c ON c.id = l.course_id
      LEFT JOIN branches b ON b.id = l.branch_id
      LEFT JOIN counsellors co ON co.id = l.counsellor_id
      LEFT JOIN users u ON u.id = co.user_id
      LEFT JOIN lead_sources ls ON ls.id = l.source_id
      LEFT JOIN campaigns cmp ON cmp.id = l.campaign_id
      LEFT JOIN academic_sessions ses ON ses.id = l.session_id
      WHERE l.id = ?
    `).get(leadId) as Record<string, unknown> | undefined;

    if (!lead || (onlyOwnLeads(req.user) && lead.created_by !== req.user.id)) {
      res.status(404).json({ error: 'Lead not found' });
      return;
    }

    const history = await db.prepare(`
      SELECT ah.*, u.full_name as changed_by_name
      FROM admission_history ah
      LEFT JOIN users u ON u.id = ah.changed_by_user_id
      WHERE ah.lead_id = ?
      ORDER BY ah.created_at DESC
    `).all(leadId);

    const tasks = await db.prepare(`
      SELECT f.*, u.full_name as counsellor_name
      FROM follow_up_tasks f
      LEFT JOIN counsellors c ON c.id = f.counsellor_id
      LEFT JOIN users u ON u.id = c.user_id
      WHERE f.lead_id = ?
      ORDER BY f.due_at ASC
    `).all(leadId);

    const communications = await db.prepare(`
      SELECT cl.*, COALESCE(u.full_name, 'Deleted user') as user_name
      FROM communication_logs cl
      LEFT JOIN users u ON u.id = cl.user_id
      WHERE cl.lead_id = ?
      ORDER BY cl.created_at DESC
    `).all(leadId);

    const application = await db.prepare(`
      SELECT a.*, c.name as course_name
      FROM applications a
      JOIN courses c ON c.id = a.course_id
      WHERE a.lead_id = ?
    `).get(leadId) || null;

    const documents = await db.prepare(`
      SELECT d.*, u.full_name as verified_by_name
      FROM documents d
      LEFT JOIN users u ON u.id = d.verified_by_user_id
      WHERE d.lead_id = ?
      ORDER BY d.uploaded_at DESC
    `).all(leadId);

    const showFinance = canSeeFinance(req.user);
    const payments = showFinance
      ? await db.prepare('SELECT * FROM payments WHERE lead_id = ? ORDER BY id DESC').all(leadId)
      : [];
    if (!showFinance && lead) (lead as Record<string, unknown>).tuition_fee = null;

    res.json({ lead, history, tasks, communications, application, documents, payments });
  });

  router.post('/leads/:id/application', requireAuth, requireRoles(...ROLES.leadWork), async (req: AuthedRequest, res: Response) => {
    const leadId = Number(req.params.id);
    const { status = 'Submitted', notes = '' } = req.body as { status?: string; notes?: string };
    const lead = await db.prepare('SELECT id, student_id, course_id FROM leads WHERE id = ?').get(leadId) as
      | { id: number; student_id: number; course_id: number }
      | undefined;
    if (!lead) {
      res.status(404).json({ error: 'Lead not found' });
      return;
    }

    const existing = await db.prepare('SELECT id FROM applications WHERE lead_id = ?').get(leadId) as { id: number } | undefined;
    const now = new Date().toISOString();
    if (existing) {
      await db.prepare('UPDATE applications SET status = ?, notes = ?, submitted_at = COALESCE(submitted_at, ?) WHERE id = ?').run(
        status,
        notes,
        status === 'Submitted' ? now : null,
        existing.id
      );
    } else {
      const appNo = `GK-APP-${new Date().getFullYear()}-${1000 + leadId}`;
      await db.prepare(`
        INSERT INTO applications (lead_id, student_id, course_id, application_no, status, submitted_at, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(leadId, lead.student_id, lead.course_id, appNo, status, status === 'Submitted' ? now : null, notes);
    }
    broadcastEvent('lead_updated', { leadId });
    res.json({ ok: true });
  });

  router.post('/leads/:id/documents', requireAuth, requireRoles(...ROLES.leadWork), async (req: AuthedRequest, res: Response) => {
    const leadId = Number(req.params.id);
    const { doc_type, file_name } = req.body as { doc_type?: string; file_name?: string };
    if (!doc_type || !file_name) {
      res.status(400).json({ error: 'Document type and file name are required' });
      return;
    }
    const id = (await db.prepare(`
      INSERT INTO documents (lead_id, doc_type, file_name, status) VALUES (?, ?, ?, 'Pending')
    `).run(leadId, doc_type.trim(), file_name.trim())).lastInsertRowid;
    broadcastEvent('lead_updated', { leadId });
    res.status(201).json({ id });
  });

  router.patch('/documents/:id', requireAuth, requireRoles(...ROLES.leadWork), async (req: AuthedRequest, res: Response) => {
    const docId = Number(req.params.id);
    const { status } = req.body as { status?: string };
    if (!['Pending', 'Verified', 'Rejected'].includes(String(status))) {
      res.status(400).json({ error: 'Invalid document status' });
      return;
    }
    await db.prepare('UPDATE documents SET status = ?, verified_by_user_id = ? WHERE id = ?').run(status, req.user?.id ?? null, docId);
    res.json({ ok: true });
  });

  router.post('/leads/:id/payments', requireAuth, requireRoles(...ROLES.payments), async (req: AuthedRequest, res: Response) => {
    const leadId = Number(req.params.id);
    const { payment_type, amount, payment_method, status = 'Paid' } = req.body as {
      payment_type?: string;
      amount?: number;
      payment_method?: string;
      status?: string;
    };
    if (!payment_type || !amount || Number(amount) <= 0) {
      res.status(400).json({ error: 'Valid payment type and positive amount are required' });
      return;
    }
    const receiptNo = `GK-RCPT-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const paidAt = status === 'Paid' ? new Date().toISOString() : null;
    const id = (await db.prepare(`
      INSERT INTO payments (lead_id, receipt_no, payment_type, amount, currency, status, payment_method, paid_at)
      VALUES (?, ?, ?, ?, 'INR', ?, ?, ?)
    `).run(leadId, receiptNo, payment_type, Number(amount), status, payment_method || 'UPI / Bank Transfer', paidAt)).lastInsertRowid;

    await writeAudit(req.user, 'RECORD_PAYMENT', 'payment', id, `Recorded ${payment_type} of INR ${amount} (${status}) for lead #${leadId}`);
    broadcastEvent('payment_recorded', { leadId });
    res.status(201).json({ id, receipt_no: receiptNo });
  });

  // ---------------- Follow-ups ----------------
  router.get('/followups', requireAuth, async (req: AuthedRequest, res: Response) => {
    const { status = 'all', scope = 'all', counsellorId = 'all' } = req.query;
    const conds: string[] = [buildScopeWhere(scope, 'f')];
    const params: unknown[] = [];

    if (onlyOwnLeads(req.user)) {
      conds.push('l.created_by = ?');
      params.push(req.user.id);
    }
    if (req.user?.role === 'counsellor' && req.user.counsellor_id) {
      conds.push('f.counsellor_id = ?');
      params.push(req.user.counsellor_id);
    } else if (counsellorId !== 'all') {
      conds.push('f.counsellor_id = ?');
      params.push(Number(counsellorId));
    }

    if (status !== 'all') {
      if (status === 'Overdue') {
        conds.push("(f.status = 'Overdue' OR (f.status = 'Pending' AND f.due_at < ?))");
        params.push(new Date().toISOString());
      } else {
        conds.push('f.status = ?');
        params.push(String(status));
      }
    }

    const tasks = await db.prepare(`
      SELECT f.*, s.student_uid, s.full_name as student_name, s.phone as student_phone,
             COALESCE(${LEAD_COURSE_NAMES_SQL}, cr.name) as course_name, u.full_name as counsellor_name,
             eu.full_name as escalated_to_name
      FROM follow_up_tasks f
      JOIN leads l ON l.id = f.lead_id
      JOIN students s ON s.id = l.student_id
      JOIN courses cr ON cr.id = l.course_id
      LEFT JOIN counsellors c ON c.id = f.counsellor_id
      LEFT JOIN users u ON u.id = c.user_id
      LEFT JOIN users eu ON eu.id = f.escalated_to_user_id
      WHERE ${conds.join(' AND ')}
      ORDER BY CASE WHEN f.status = 'Completed' THEN 1 ELSE 0 END, f.due_at ASC
    `).all(...params);

    res.json({ tasks });
  });

  router.post('/followups', requireAuth, requireRoles(...ROLES.leadWork), async (req: AuthedRequest, res: Response) => {
    const { lead_id, counsellor_id, title, task_type = 'Call', due_at, priority = 'Medium' } = req.body as Record<string, unknown>;
    if (!lead_id || !title || !due_at) {
      res.status(400).json({ error: 'Lead, task title, and due date/time are required' });
      return;
    }
    const lead = await db.prepare('SELECT is_sample, counsellor_id FROM leads WHERE id = ?').get(Number(lead_id)) as
      | { is_sample: number; counsellor_id: number | null }
      | undefined;
    if (!lead) {
      res.status(404).json({ error: 'Lead not found' });
      return;
    }
    const cid = counsellor_id ? Number(counsellor_id) : lead.counsellor_id;
    const dueStr = String(due_at);
    const id = (await db.prepare(`
      INSERT INTO follow_up_tasks (lead_id, counsellor_id, title, task_type, due_at, status, priority, is_sample)
      VALUES (?, ?, ?, ?, ?, 'Pending', ?, ?)
    `).run(Number(lead_id), cid, String(title).trim(), String(task_type), dueStr, String(priority), lead.is_sample)).lastInsertRowid;

    await db.prepare('UPDATE leads SET next_followup_at = ? WHERE id = ?').run(dueStr, Number(lead_id));
    broadcastEvent('followup_created', { leadId: Number(lead_id) });
    res.status(201).json({ id });
  });

  router.patch('/followups/:id', requireAuth, requireRoles(...ROLES.leadWork), async (req: AuthedRequest, res: Response) => {
    const taskId = Number(req.params.id);
    const task = await db.prepare('SELECT * FROM follow_up_tasks WHERE id = ?').get(taskId) as
      | { id: number; lead_id: number; title: string; status: string }
      | undefined;
    if (!task) {
      res.status(404).json({ error: 'Task not found' });
      return;
    }
    const { action, outcome_notes, due_at, escalated_to_user_id, escalation_reason } = req.body as {
      action: 'complete' | 'reschedule' | 'escalate';
      outcome_notes?: string;
      due_at?: string;
      escalated_to_user_id?: number;
      escalation_reason?: string;
    };

    const now = new Date().toISOString();
    if (action === 'complete') {
      await db.prepare(`
        UPDATE follow_up_tasks SET status = 'Completed', outcome_notes = ?, completed_at = ? WHERE id = ?
      `).run(outcome_notes || 'Completed', now, taskId);
      await writeAudit(req.user, 'COMPLETE_FOLLOWUP', 'follow_up_task', taskId, `Completed follow-up: ${task.title}`);
    } else if (action === 'reschedule' && due_at) {
      await db.prepare(`
        UPDATE follow_up_tasks SET status = 'Pending', due_at = ?, outcome_notes = COALESCE(?, outcome_notes) WHERE id = ?
      `).run(due_at, outcome_notes || null, taskId);
      await db.prepare('UPDATE leads SET next_followup_at = ? WHERE id = ?').run(due_at, task.lead_id);
    } else if (action === 'escalate') {
      const manager = escalated_to_user_id
        ? { id: escalated_to_user_id }
        : (await db.prepare("SELECT id FROM users WHERE role IN ('admin', 'super_admin') AND is_active = 1 LIMIT 1").get() as { id: number } | undefined);

      await db.prepare(`
        UPDATE follow_up_tasks SET status = 'Escalated', escalated_to_user_id = ?, escalation_reason = ? WHERE id = ?
      `).run(manager?.id ?? null, escalation_reason || 'Escalated for manager intervention', taskId);

      if (manager) {
        await db.prepare(`
          INSERT INTO notifications (user_id, title, message, type, link_tab, related_lead_id)
          VALUES (?, 'Follow-up Escalated', ?, 'escalation', 'followups', ?)
        `).run(manager.id, `${task.title}: ${escalation_reason || 'Requires manager review'}`, task.lead_id);
      }
      await writeAudit(req.user, 'ESCALATE_FOLLOWUP', 'follow_up_task', taskId, `Escalated follow-up #${taskId}`);
    } else {
      res.status(400).json({ error: 'Invalid follow-up action' });
      return;
    }

    broadcastEvent('followup_updated', { taskId });
    res.json({ ok: true });
  });

  // ---------------- Counsellors ----------------
  router.post('/counsellors/assign', requireAuth, requireRoles(...ROLES.managers), async (req: AuthedRequest, res: Response) => {
    const { lead_ids, counsellor_id } = req.body as { lead_ids?: number[]; counsellor_id?: number };
    if (!Array.isArray(lead_ids) || lead_ids.length === 0 || !counsellor_id) {
      res.status(400).json({ error: 'Lead IDs and target counsellor are required' });
      return;
    }

    const co = await db.prepare(`
      SELECT c.id, c.user_id, u.full_name FROM counsellors c JOIN users u ON u.id = c.user_id WHERE c.id = ?
    `).get(counsellor_id) as { id: number; user_id: number; full_name: string } | undefined;
    if (!co) {
      res.status(404).json({ error: 'Counsellor not found' });
      return;
    }

    await db.transaction(async () => {
      const updateLead = db.prepare('UPDATE leads SET counsellor_id = ?, updated_at = ? WHERE id = ?');
      const updateTasks = db.prepare("UPDATE follow_up_tasks SET counsellor_id = ? WHERE lead_id = ? AND status != 'Completed'");
      const now = new Date().toISOString();
      for (const lid of lead_ids) {
        await updateLead.run(counsellor_id, now, lid);
        await updateTasks.run(counsellor_id, lid);
      }
      await db.prepare(`
        INSERT INTO notifications (user_id, title, message, type, link_tab)
        VALUES (?, 'Leads Assigned', ?, 'assignment', 'leads')
      `).run(co.user_id, `${lead_ids.length} student lead(s) assigned to you.`);
      await writeAudit(req.user, 'ASSIGN_LEADS', 'counsellor', counsellor_id, `Assigned ${lead_ids.length} lead(s) to ${co.full_name}`);
    })();

    broadcastEvent('leads_assigned', { counsellor_id, count: lead_ids.length });
    res.json({ ok: true });
  });

  // ---------------- Communications Center ----------------
  router.get('/communications', requireAuth, async (req: AuthedRequest, res: Response) => {
    const { channel = 'all', scope = 'all' } = req.query;
    const conds: string[] = [buildScopeWhere(scope, 'cl')];
    const params: unknown[] = [];

    if (channel !== 'all') {
      conds.push('cl.channel = ?');
      params.push(String(channel));
    }
    if (req.user?.role === 'counsellor' && req.user.counsellor_id) {
      conds.push('l.counsellor_id = ?');
      params.push(req.user.counsellor_id);
    }
    if (onlyOwnLeads(req.user)) {
      conds.push('l.created_by = ?');
      params.push(req.user.id);
    }

    const logs = await db.prepare(`
      SELECT cl.*, s.full_name as student_name, s.student_uid, COALESCE(u.full_name, 'Deleted user') as user_name
      FROM communication_logs cl
      JOIN leads l ON l.id = cl.lead_id
      JOIN students s ON s.id = l.student_id
      LEFT JOIN users u ON u.id = cl.user_id
      WHERE ${conds.join(' AND ')}
      ORDER BY cl.created_at DESC
      LIMIT 150
    `).all(...params);

    const templates = await db.prepare('SELECT * FROM message_templates ORDER BY channel, name').all();
    res.json({ logs, templates });
  });

  router.post('/communications', requireAuth, requireRoles(...ROLES.leadWork), async (req: AuthedRequest, res: Response) => {
    const { lead_id, channel, direction = 'Outbound', subject, message_body, duration_seconds, call_outcome } = req.body as {
      lead_id?: number;
      channel?: 'WhatsApp' | 'Email' | 'Call' | 'SMS';
      direction?: 'Outbound' | 'Inbound';
      subject?: string;
      message_body?: string;
      duration_seconds?: number;
      call_outcome?: string;
    };

    if (!lead_id || !channel || !message_body?.trim()) {
      res.status(400).json({ error: 'Lead, communication channel, and message/notes are required' });
      return;
    }

    const lead = await db.prepare('SELECT id, stage, is_sample FROM leads WHERE id = ?').get(lead_id) as
      | { id: number; stage: string; is_sample: number }
      | undefined;
    if (!lead) {
      res.status(404).json({ error: 'Lead not found' });
      return;
    }

    const now = new Date().toISOString();
    const status = channel === 'Call' ? 'Logged' : 'Delivered';

    const id = await db.transaction(async () => {
      const logId = (await db.prepare(`
        INSERT INTO communication_logs (lead_id, user_id, channel, direction, subject, message_body, duration_seconds, call_outcome, status, is_sample, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        lead_id,
        req.user!.id,
        channel,
        direction,
        subject || null,
        message_body.trim(),
        duration_seconds ? Number(duration_seconds) : null,
        call_outcome || null,
        status,
        lead.is_sample,
        now
      )).lastInsertRowid;

      if (direction === 'Outbound' && (lead.stage === 'New Lead' || lead.stage === 'Not Contacted')) {
        await db.prepare("UPDATE leads SET stage = 'Contacted', last_contacted_at = ?, updated_at = ? WHERE id = ?").run(now, now, lead_id);
        await db.prepare(`
          INSERT INTO admission_history (lead_id, from_stage, to_stage, changed_by_user_id, note, created_at)
          VALUES (?, ?, 'Contacted', ?, ?, ?)
        `).run(lead_id, lead.stage, req.user!.id, `Auto-updated after ${channel} outreach`, now);
      } else {
        await db.prepare('UPDATE leads SET last_contacted_at = ?, updated_at = ? WHERE id = ?').run(now, now, lead_id);
      }

      await writeAudit(req.user, 'LOG_COMMUNICATION', 'communication_log', logId, `${channel} (${direction}) logged for lead #${lead_id}`);
      return logId;
    })();

    broadcastEvent('communication_logged', { leadId: lead_id, channel });
    res.status(201).json({ id, status });
  });

  router.post('/templates', requireAuth, requireRoles(...ROLES.managers), async (req: AuthedRequest, res: Response) => {
    const { name, channel, subject, body, category = 'General' } = req.body as Record<string, string>;
    if (!name || !channel || !body) {
      res.status(400).json({ error: 'Template name, channel, and body are required' });
      return;
    }
    const id = (await db.prepare('INSERT INTO message_templates (name, channel, subject, body, category) VALUES (?, ?, ?, ?, ?)').run(
      name.trim(),
      channel,
      subject || null,
      body.trim(),
      category
    )).lastInsertRowid;
    res.status(201).json({ id });
  });

  router.delete('/templates/:id', requireAuth, requireRoles(...ROLES.managers), async (req: AuthedRequest, res: Response) => {
    await db.prepare('DELETE FROM message_templates WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  // ---------------- AI Admission Assistant ----------------
  router.get('/ai/prompts', requireAuth, async (_req: AuthedRequest, res: Response) => {
    const prompts = await db.prepare('SELECT * FROM ai_prompt_templates ORDER BY category, name').all();
    res.json({ prompts });
  });

  router.post('/ai/prompts', requireAuth, requireRoles(...ROLES.leadWork), async (req: AuthedRequest, res: Response) => {
    const { name, category, system_prompt, user_prompt_template } = req.body as Record<string, string>;
    if (!name || !category || !system_prompt || !user_prompt_template) {
      res.status(400).json({ error: 'All prompt template fields are required' });
      return;
    }
    const id = (await db.prepare(`
      INSERT INTO ai_prompt_templates (name, category, system_prompt, user_prompt_template, is_default, updated_by_user_id)
      VALUES (?, ?, ?, ?, 0, ?)
    `).run(name.trim(), category, system_prompt.trim(), user_prompt_template.trim(), req.user!.id)).lastInsertRowid;
    res.status(201).json({ id });
  });

  router.put('/ai/prompts/:id', requireAuth, requireRoles(...ROLES.leadWork), async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const { name, category, system_prompt, user_prompt_template } = req.body as Record<string, string>;
    await db.prepare(`
      UPDATE ai_prompt_templates
      SET name = COALESCE(?, name),
          category = COALESCE(?, category),
          system_prompt = COALESCE(?, system_prompt),
          user_prompt_template = COALESCE(?, user_prompt_template),
          updated_by_user_id = ?,
          updated_at = ?
      WHERE id = ?
    `).run(name || null, category || null, system_prompt || null, user_prompt_template || null, req.user!.id, new Date().toISOString(), id);
    res.json({ ok: true });
  });

  router.delete('/ai/prompts/:id', requireAuth, requireRoles(...ROLES.managers), async (req: AuthedRequest, res: Response) => {
    await db.prepare('DELETE FROM ai_prompt_templates WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  router.post('/ai/assist', requireAuth, async (req: AuthedRequest, res: Response) => {
    const { mode, lead_id, custom_prompt, template_id } = req.body as {
      mode:
        | 'whatsapp_message'
        | 'call_script'
        | 'classify_lead'
        | 'objection_handling'
        | 'profile_summary'
        | 'next_action'
        | 'daily_performance';
      lead_id?: number;
      custom_prompt?: string;
      template_id?: number;
    };

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      res.status(503).json({
        error: 'Gemini API key is not configured on the server. Please attach GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    try {
      let leadContext = '';
      if (lead_id) {
        const lead = await db.prepare(`
          SELECT l.*, s.*, COALESCE(${LEAD_COURSE_NAMES_SQL}, c.name) as course_name, c.tuition_fee, c.duration, b.name as branch_name,
                 ls.name as source_name, u.full_name as counsellor_name
          FROM leads l
          JOIN students s ON s.id = l.student_id
          JOIN courses c ON c.id = l.course_id
          LEFT JOIN branches b ON b.id = l.branch_id
          LEFT JOIN lead_sources ls ON ls.id = l.source_id
          LEFT JOIN counsellors co ON co.id = l.counsellor_id
          LEFT JOIN users u ON u.id = co.user_id
          WHERE l.id = ?
        `).get(lead_id) as Record<string, unknown> | undefined;

        if (!lead || (onlyOwnLeads(req.user) && lead.created_by !== req.user.id)) {
          res.status(404).json({ error: 'Selected student lead not found' });
          return;
        }
        if (!canSeeFinance(req.user)) delete lead.tuition_fee;
        const recentComms = await db.prepare(
          'SELECT channel, direction, message_body, call_outcome, created_at FROM communication_logs WHERE lead_id = ? ORDER BY created_at DESC LIMIT 5'
        ).all(lead_id);
        leadContext = JSON.stringify({ student_lead: lead, recent_communications: recentComms }, null, 2);
      }

      let systemInstruction =
        'You are Goethe Kolleg Admissions Intelligence, an expert foreign-language and career-training admissions strategist. Be concrete, actionable, and concise.';
      if (template_id) {
        const tpl = await db.prepare('SELECT system_prompt FROM ai_prompt_templates WHERE id = ?').get(template_id) as { system_prompt: string } | undefined;
        if (tpl) systemInstruction = tpl.system_prompt;
      }

      if (mode === 'classify_lead') {
        if (!lead_id) {
          res.status(400).json({ error: 'A student lead must be selected for classification' });
          return;
        }
        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: `Evaluate this student lead for Goethe Kolleg and return a calibrated admission readiness classification:\n${leadContext}\n${custom_prompt || ''}`,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                classification: { type: Type.STRING, description: 'Must be exactly Hot, Warm, or Cold' },
                lead_score: { type: Type.INTEGER, description: 'Score from 0 to 100' },
                rationale: { type: Type.STRING },
                recommended_next_step: { type: Type.STRING },
              },
              required: ['classification', 'lead_score', 'rationale', 'recommended_next_step'],
            },
          },
        });

        const parsed = JSON.parse((response.text || '{}').trim()) as {
          classification: string;
          lead_score: number;
          rationale: string;
          recommended_next_step: string;
        };
        const cls = ['Hot', 'Warm', 'Cold'].includes(parsed.classification) ? parsed.classification : 'Warm';
        const score = Math.max(0, Math.min(100, Number(parsed.lead_score) || 60));

        await db.prepare('UPDATE leads SET classification = ?, lead_score = ?, updated_at = ? WHERE id = ?').run(cls, score, new Date().toISOString(), lead_id);
        broadcastEvent('lead_updated', { leadId: lead_id });

        res.json({
          mode,
          classification: cls,
          lead_score: score,
          text: `Classification: ${cls} (Score: ${score}/100)\n\nRationale:\n${parsed.rationale}\n\nRecommended Next Step:\n${parsed.recommended_next_step}`,
        });
        return;
      }

      let promptText = '';
      if (mode === 'daily_performance') {
        const stats = await db.prepare('SELECT stage, COUNT(*) as count FROM leads GROUP BY stage').all();
        const overdue = (await db.prepare("SELECT COUNT(*) as c FROM follow_up_tasks WHERE status = 'Overdue' OR (status = 'Pending' AND due_at < ?)").get(new Date().toISOString()) as { c: number }).c;
        const commsToday = (await db.prepare("SELECT COUNT(*) as c FROM communication_logs WHERE substr(created_at, 1, 10) = ?").get(new Date().toISOString().slice(0, 10)) as { c: number }).c;
        const counsellors = await db.prepare(`
          SELECT u.full_name, COUNT(l.id) as total_leads,
                 SUM(CASE WHEN l.stage IN ('Enrolled', 'Admitted') THEN 1 ELSE 0 END) as admitted
          FROM counsellors c
          JOIN users u ON u.id = c.user_id
          LEFT JOIN leads l ON l.counsellor_id = c.id
          GROUP BY c.id, u.full_name
        `).all();

        promptText = `Analyze today's Goethe Kolleg admission performance and provide:
1. Executive Pipeline Snapshot
2. Bottlenecks & Overdue Risk Areas
3. Counsellor Coaching Recommendations
4. Top 3 Priority Actions for Today

Live CRM Snapshot:
Stage distribution: ${JSON.stringify(stats)}
Overdue follow-up tasks: ${overdue}
Communications logged today: ${commsToday}
Counsellor workload: ${JSON.stringify(counsellors)}
${custom_prompt ? `Additional Manager Question: ${custom_prompt}` : ''}`;
      } else {
        const modeMap: Record<string, string> = {
          whatsapp_message: 'Draft a crisp, warm WhatsApp Business message (under 90 words) ready to send to this Goethe Kolleg enquiry, with a clear CTA.',
          call_script: 'Generate a structured 4-step Admissions Call Script (Opening, Career/Study Goal Discovery, Course Value Proposition, Next Step Close).',
          objection_handling: 'Identify the top 3 likely objections for this student profile (fees, batch timing, exam difficulty, or alternatives) and provide exact counsellor responses.',
          profile_summary: 'Provide an executive Admissions Profile Summary: Readiness, Motivation, Engagement Momentum, and Risk Factors.',
          next_action: 'Recommend the single highest-leverage personalized next action, optimal channel, timing, and talking points for this student.',
        };
        promptText = `${modeMap[mode] || ''}\n\n${custom_prompt ? `Custom Instruction: ${custom_prompt}\n\n` : ''}Student Context:\n${leadContext}`;
      }

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: promptText,
        config: { systemInstruction },
      });

      res.json({ mode, text: response.text || '' });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'AI generation failed';
      res.status(502).json({ error: msg });
    }
  });

  // ---------------- Notifications ----------------
  router.get('/notifications', requireAuth, async (req: AuthedRequest, res: Response) => {
    const items = await db.prepare(`
      SELECT * FROM notifications
      WHERE user_id IS NULL OR user_id = ?
      ORDER BY is_read ASC, created_at DESC
      LIMIT 30
    `).all(req.user!.id);
    res.json({ notifications: items });
  });

  router.patch('/notifications/:id/read', requireAuth, async (req: AuthedRequest, res: Response) => {
    await db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  router.post('/notifications/read-all', requireAuth, async (req: AuthedRequest, res: Response) => {
    await db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id IS NULL OR user_id = ?').run(req.user!.id);
    res.json({ ok: true });
  });

  // ---------------- Administration ----------------
  router.get('/admin/overview', requireAuth, requireRoles(...ROLES.managers), async (_req: AuthedRequest, res: Response) => {
    const sources = await db.prepare('SELECT * FROM lead_sources ORDER BY id').all();
    const campaigns = await db.prepare(`
      SELECT cmp.*, ls.name as source_name FROM campaigns cmp LEFT JOIN lead_sources ls ON ls.id = cmp.source_id ORDER BY cmp.id
    `).all();
    const users = await db.prepare(`
      SELECT u.id, u.email, u.full_name, u.role, u.avatar_url, u.branch_id, b.name as branch_name, u.is_active, u.created_at
      FROM users u
      LEFT JOIN branches b ON b.id = u.branch_id
      ORDER BY u.id
    `).all();
    const branches = await db.prepare('SELECT * FROM branches ORDER BY id').all();
    const courses = await db.prepare(`
      SELECT c.*, b.name as branch_name FROM courses c LEFT JOIN branches b ON b.id = c.branch_id ORDER BY c.id
    `).all();
    const sessions = await db.prepare('SELECT * FROM academic_sessions ORDER BY is_current DESC, start_date DESC').all();
    const settings = await db.prepare('SELECT * FROM notification_settings WHERE id = 1').get();
    const audit_logs = await db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 80').all();

    res.json({ users, branches, courses, sessions, sources, campaigns, settings, audit_logs });
  });

  router.post('/admin/sources', requireAuth, requireRoles(...ROLES.managers), async (req: AuthedRequest, res: Response) => {
    const { name, channel_type } = req.body as { name?: string; channel_type?: string };
    if (!name?.trim() || !channel_type?.trim()) {
      res.status(400).json({ error: 'Source name and channel type are required' });
      return;
    }
    const id = (await db.prepare('INSERT INTO lead_sources (name, channel_type) VALUES (?, ?)').run(name.trim(), channel_type.trim())).lastInsertRowid;
    await writeAudit(req.user, 'CREATE_SOURCE', 'lead_source', id, `Added lead source ${name.trim()}`);
    broadcastEvent('lookups_updated', {});
    res.status(201).json({ id });
  });

  router.post('/admin/campaigns', requireAuth, requireRoles(...ROLES.managers), async (req: AuthedRequest, res: Response) => {
    const { name, code, source_id, budget, start_date, end_date } = req.body as Record<string, unknown>;
    if (!String(name ?? '').trim() || !String(code ?? '').trim() || !source_id || !start_date || !end_date) {
      res.status(400).json({ error: 'Name, code, source, start date and end date are required' });
      return;
    }
    try {
      const id = (await db.prepare(`
        INSERT INTO campaigns (name, code, source_id, budget, start_date, end_date, status) VALUES (?, ?, ?, ?, ?, ?, 'Active')
      `).run(String(name).trim(), String(code).trim().toUpperCase(), Number(source_id), Number(budget) || 0, String(start_date), String(end_date))).lastInsertRowid;
      await writeAudit(req.user, 'CREATE_CAMPAIGN', 'campaign', id, `Added campaign ${String(name).trim()}`);
      broadcastEvent('lookups_updated', {});
      res.status(201).json({ id });
    } catch {
      res.status(400).json({ error: 'A campaign with this code already exists' });
    }
  });

  router.patch('/admin/campaigns/:id', requireAuth, requireRoles(...ROLES.managers), async (req: AuthedRequest, res: Response) => {
    const status = String((req.body as { status?: string }).status ?? '');
    if (!['Active', 'Paused', 'Completed'].includes(status)) {
      res.status(400).json({ error: 'Status must be Active, Paused or Completed' });
      return;
    }
    await db.prepare('UPDATE campaigns SET status = ? WHERE id = ?').run(status, Number(req.params.id));
    await writeAudit(req.user, 'UPDATE_CAMPAIGN', 'campaign', Number(req.params.id), `Campaign status set to ${status}`);
    broadcastEvent('lookups_updated', {});
    res.json({ ok: true });
  });

  router.post('/admin/users', requireAuth, requireRoles('super_admin'), async (req: AuthedRequest, res: Response) => {
    const { email, full_name, password, role, branch_id, specialization } = req.body as Record<string, string>;
    if (!email || !full_name || !password || !role) {
      res.status(400).json({ error: 'Name, email, password, and role are required' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters' });
      return;
    }
    if (!VALID_ROLES.has(role)) {
      res.status(400).json({ error: 'Unknown role' });
      return;
    }
    try {
      const uid = await db.transaction(async () => {
        const userId = (await db.prepare(`
          INSERT INTO users (email, password_hash, full_name, role, branch_id, is_active)
          VALUES (?, ?, ?, ?, ?, 1)
        `).run(email.trim(), hashPassword(password), full_name.trim(), role, branch_id ? Number(branch_id) : null)).lastInsertRowid;

        if (role === 'counsellor' || role === 'admin') {
          await db.prepare(`
            INSERT INTO counsellors (user_id, employee_code, specialization, branch_id)
            VALUES (?, ?, ?, ?)
          `).run(userId, `GK-${100 + userId}`, specialization || 'Admissions Counselling', branch_id ? Number(branch_id) : null);
        }
        await writeAudit(req.user, 'CREATE_USER', 'user', userId, `Created user ${full_name} (${role})`);
        return userId;
      })();
      res.status(201).json({ id: uid });
    } catch {
      res.status(409).json({ error: 'A user with that email already exists' });
    }
  });

  router.patch('/admin/users/:id', requireAuth, requireRoles('super_admin'), async (req: AuthedRequest, res: Response) => {
    const userId = Number(req.params.id);
    const { role, is_active, branch_id } = req.body as { role?: string; is_active?: number; branch_id?: number | null };
    const target = await db.prepare('SELECT id, role, branch_id FROM users WHERE id = ?').get(userId) as
      | { id: number; role: string; branch_id: number | null }
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (role && !VALID_ROLES.has(role)) {
      res.status(400).json({ error: 'Unknown role' });
      return;
    }
    const losesSuperAdmin = target.role === 'super_admin' && ((role && role !== 'super_admin') || is_active === 0);
    if (losesSuperAdmin && (await countActiveSuperAdmins()) <= 1) {
      res.status(400).json({ error: 'There must always be at least one active Super Admin' });
      return;
    }
    if (userId === req.user?.id && (role && role !== req.user.role || is_active === 0)) {
      res.status(400).json({ error: 'You cannot change your own role or disable your own account' });
      return;
    }

    await db.transaction(async () => {
      await db.prepare(`
        UPDATE users SET
          role = COALESCE(?, role),
          is_active = COALESCE(?, is_active),
          branch_id = ?
        WHERE id = ?
      `).run(role || null, is_active !== undefined ? is_active : null, branch_id === undefined ? target.branch_id : branch_id, userId);

      // Counsellors and admins need a counsellor profile to be assigned leads
      if (role === 'counsellor' || role === 'admin') {
        const hasProfile = await db.prepare('SELECT id FROM counsellors WHERE user_id = ?').get(userId);
        if (!hasProfile) {
          await db.prepare(`
            INSERT INTO counsellors (user_id, employee_code, specialization, branch_id) VALUES (?, ?, 'Admissions Counselling', ?)
          `).run(userId, `GK-${100 + userId}`, target.branch_id);
        }
      }
      await writeAudit(req.user, 'UPDATE_USER', 'user', userId, `Updated user #${userId}${role ? ` role to ${role}` : ''}${is_active !== undefined ? ` (${is_active ? 'enabled' : 'disabled'})` : ''}`);
    })();
    broadcastEvent('lookups_updated', {});
    res.json({ ok: true });
  });

  router.delete('/admin/users/:id', requireAuth, requireRoles('super_admin'), async (req: AuthedRequest, res: Response) => {
    const userId = Number(req.params.id);
    const target = await db.prepare('SELECT id, role, full_name, email FROM users WHERE id = ?').get(userId) as
      | { id: number; role: string; full_name: string; email: string }
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (userId === req.user?.id) {
      res.status(400).json({ error: 'You cannot delete your own account' });
      return;
    }
    if (target.role === 'super_admin' && (await countActiveSuperAdmins()) <= 1) {
      res.status(400).json({ error: 'There must always be at least one active Super Admin' });
      return;
    }
    // Their leads and follow-ups become unassigned; message history and audit entries are kept
    await db.transaction(async () => {
      await db.prepare('DELETE FROM users WHERE id = ?').run(userId);
      await writeAudit(req.user, 'DELETE_USER', 'user', userId, `Deleted user ${target.full_name} (${target.email}, ${target.role})`);
    })();
    broadcastEvent('lookups_updated', {});
    res.json({ ok: true });
  });

  router.post('/admin/branches', requireAuth, requireRoles(...ROLES.managers), async (req: AuthedRequest, res: Response) => {
    const { code, name, city, address, phone } = req.body as Record<string, string>;
    if (!code || !name || !city) {
      res.status(400).json({ error: 'Branch code, name, and city are required' });
      return;
    }
    const id = (await db.prepare(`
      INSERT INTO branches (code, name, city, address, phone, is_active, is_sample)
      VALUES (?, ?, ?, ?, ?, 1, 0)
    `).run(code.trim().toUpperCase(), name.trim(), city.trim(), address || '', phone || '')).lastInsertRowid;
    await writeAudit(req.user, 'CREATE_BRANCH', 'branch', id, `Added campus branch ${name}`);
    res.status(201).json({ id });
  });

  router.post('/admin/courses', requireAuth, requireRoles(...ROLES.managers), async (req: AuthedRequest, res: Response) => {
    const { code, name, department, degree_level, duration, tuition_fee, seats_total, image_url, branch_id } = req.body as Record<string, unknown>;
    if (!code || !name || !branch_id) {
      res.status(400).json({ error: 'Course code, name, and branch are required' });
      return;
    }
    const id = (await db.prepare(`
      INSERT INTO courses (code, name, department, degree_level, duration, tuition_fee, seats_total, image_url, branch_id, is_active, is_sample)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0)
    `).run(
      String(code).trim().toUpperCase(),
      String(name).trim(),
      String(department || 'Languages'),
      String(degree_level || 'Certification'),
      String(duration || '5 Months'),
      Number(tuition_fee) || 0,
      Number(seats_total) || 40,
      image_url ? String(image_url) : '/src/assets/images/course_post_2.jpg',
      Number(branch_id)
    )).lastInsertRowid;
    await writeAudit(req.user, 'CREATE_COURSE', 'course', id, `Created course ${code} - ${name}`);
    res.status(201).json({ id });
  });

  router.post('/admin/sessions', requireAuth, requireRoles(...ROLES.managers), async (req: AuthedRequest, res: Response) => {
    const { name, start_date, end_date, is_current } = req.body as { name?: string; start_date?: string; end_date?: string; is_current?: boolean };
    if (!name || !start_date || !end_date) {
      res.status(400).json({ error: 'Session name, start date, and end date are required' });
      return;
    }
    const id = await db.transaction(async () => {
      if (is_current) {
        await db.prepare('UPDATE academic_sessions SET is_current = 0').run();
      }
      const sid = (await db.prepare('INSERT INTO academic_sessions (name, start_date, end_date, is_current) VALUES (?, ?, ?, ?)').run(
        name.trim(),
        start_date,
        end_date,
        is_current ? 1 : 0
      )).lastInsertRowid;
      await writeAudit(req.user, 'CREATE_SESSION', 'academic_session', sid, `Added academic session ${name}`);
      return sid;
    })();
    res.status(201).json({ id });
  });

  router.put('/admin/settings', requireAuth, requireRoles(...ROLES.managers), async (req: AuthedRequest, res: Response) => {
    const s = req.body as Record<string, unknown>;
    await db.prepare(`
      UPDATE notification_settings SET
        overdue_alert_hours = COALESCE(?, overdue_alert_hours),
        auto_escalate_hours = COALESCE(?, auto_escalate_hours),
        whatsapp_enabled = COALESCE(?, whatsapp_enabled),
        email_enabled = COALESCE(?, email_enabled),
        daily_digest_enabled = COALESCE(?, daily_digest_enabled),
        whatsapp_business_number = COALESCE(?, whatsapp_business_number),
        smtp_sender_email = COALESCE(?, smtp_sender_email)
      WHERE id = 1
    `).run(
      s.overdue_alert_hours != null ? Number(s.overdue_alert_hours) : null,
      s.auto_escalate_hours != null ? Number(s.auto_escalate_hours) : null,
      s.whatsapp_enabled != null ? Number(s.whatsapp_enabled) : null,
      s.email_enabled != null ? Number(s.email_enabled) : null,
      s.daily_digest_enabled != null ? Number(s.daily_digest_enabled) : null,
      s.whatsapp_business_number ? String(s.whatsapp_business_number) : null,
      s.smtp_sender_email ? String(s.smtp_sender_email) : null
    );
    await writeAudit(req.user, 'UPDATE_SETTINGS', 'notification_settings', 1, 'Updated Goethe Kolleg notification & gateway settings');
    res.json({ ok: true });
  });

  router.post('/admin/clear-sample-data', requireAuth, requireRoles('super_admin'), async (req: AuthedRequest, res: Response) => {
    await db.transaction(async () => {
      await db.prepare('DELETE FROM communication_logs WHERE is_sample = 1').run();
      await db.prepare('DELETE FROM follow_up_tasks WHERE is_sample = 1').run();
      await db.prepare('DELETE FROM leads WHERE is_sample = 1').run();
      await db.prepare('DELETE FROM students WHERE is_sample = 1').run();
      await writeAudit(req.user, 'PURGE_SAMPLE_DATA', 'system', null, 'Cleared demonstration sample leads and tasks for pure institutional production mode');
    })();
    broadcastEvent('sample_cleared', {});
    res.json({ ok: true });
  });

  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('API error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  return router;
}
