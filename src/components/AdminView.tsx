import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Building2,
  Calendar,
  FileClock,
  Plus,
  Settings,
  Trash2,
  Users,
} from 'lucide-react';
import { apiFetch, formatCurrency, formatDateTime, GOETHE_ASSETS } from '../lib/api';
import type {
  AcademicSession,
  AuditLogItem,
  Branch,
  Course,
  NotificationSettings,
  User,
} from '../types';

interface AdminViewProps {
  currentUser: User;
  onRefreshGlobal: () => void;
}

interface AdminOverview {
  users: User[];
  branches: Branch[];
  courses: Course[];
  sessions: AcademicSession[];
  settings: NotificationSettings;
  audit_logs: AuditLogItem[];
}

export const AdminView: React.FC<AdminViewProps> = ({ currentUser, onRefreshGlobal }) => {
  const [tab, setTab] = useState<'courses' | 'users' | 'branches' | 'sessions' | 'settings' | 'audit'>('courses');
  const [data, setData] = useState<AdminOverview | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // Forms
  const [uName, setUName] = useState('');
  const [uEmail, setUEmail] = useState('');
  const [uPass, setUPass] = useState('');
  const [uRole, setURole] = useState<User['role']>('counsellor');
  const [uBranch, setUBranch] = useState('');

  const [bCode, setBCode] = useState('');
  const [bName, setBName] = useState('');
  const [bCity, setBCity] = useState('');
  const [bPhone, setBPhone] = useState('');

  const [cCode, setCCode] = useState('');
  const [cName, setCName] = useState('');
  const [cDept, setCDept] = useState('European Languages');
  const [cDuration, setCDuration] = useState('5 Months');
  const [cFee, setCFee] = useState('22000');
  const [cSeats, setCSeats] = useState('40');
  const [cBranch, setCBranch] = useState('');
  const [cImage, setCImage] = useState(GOETHE_ASSETS.courseImages[0].url);

  const [sName, setSName] = useState('');
  const [sStart, setSStart] = useState('');
  const [sEnd, setSEnd] = useState('');
  const [sCurrent, setSCurrent] = useState(true);

  const [settingsForm, setSettingsForm] = useState<NotificationSettings | null>(null);

  const isSuperAdmin = currentUser.role === 'super_admin';

  const loadAdmin = async () => {
    try {
      const res = await apiFetch<AdminOverview>('/api/admin/overview');
      setData(res);
      setSettingsForm(res.settings);
      if (!cBranch && res.branches[0]) setCBranch(String(res.branches[0].id));
      if (!uBranch && res.branches[0]) setUBranch(String(res.branches[0].id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load administration data');
    }
  };

  useEffect(() => {
    void loadAdmin();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const flash = (msg: string) => {
    setError('');
    setMessage(msg);
    setTimeout(() => setMessage(''), 3000);
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          full_name: uName,
          email: uEmail,
          password: uPass,
          role: uRole,
          branch_id: uBranch || undefined,
        }),
      });
      setUName('');
      setUEmail('');
      setUPass('');
      flash('Staff user account created.');
      await loadAdmin();
      onRefreshGlobal();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create user');
    }
  };

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/admin/branches', {
      method: 'POST',
      body: JSON.stringify({ code: bCode, name: bName, city: bCity, phone: bPhone }),
    });
    setBCode('');
    setBName('');
    setBCity('');
    setBPhone('');
    flash('Campus branch added.');
    await loadAdmin();
    onRefreshGlobal();
  };

  const handleCreateCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/admin/courses', {
      method: 'POST',
      body: JSON.stringify({
        code: cCode,
        name: cName,
        department: cDept,
        duration: cDuration,
        tuition_fee: Number(cFee),
        seats_total: Number(cSeats),
        branch_id: Number(cBranch),
        image_url: cImage,
      }),
    });
    setCCode('');
    setCName('');
    flash('Goethe Kolleg course added.');
    await loadAdmin();
    onRefreshGlobal();
  };

  const handleCreateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/admin/sessions', {
      method: 'POST',
      body: JSON.stringify({ name: sName, start_date: sStart, end_date: sEnd, is_current: sCurrent }),
    });
    setSName('');
    setSStart('');
    setSEnd('');
    flash('Academic session created.');
    await loadAdmin();
    onRefreshGlobal();
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settingsForm) return;
    await apiFetch('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify(settingsForm),
    });
    flash('Notification & gateway settings saved.');
    await loadAdmin();
  };

  const handleClearSample = async () => {
    await apiFetch('/api/admin/clear-sample-data', { method: 'POST' });
    flash('Demonstration sample records cleared. Institutional data preserved.');
    await loadAdmin();
    onRefreshGlobal();
  };

  return (
    <div className="space-y-5 text-xs">
      {/* Admin Sub-Nav */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { id: 'courses', label: 'Courses Catalog', icon: <BookOpen className="w-3.5 h-3.5" /> },
              { id: 'users', label: 'Users & RBAC', icon: <Users className="w-3.5 h-3.5" /> },
              { id: 'branches', label: 'Campuses', icon: <Building2 className="w-3.5 h-3.5" /> },
              { id: 'sessions', label: 'Sessions', icon: <Calendar className="w-3.5 h-3.5" /> },
              { id: 'settings', label: 'Notifications', icon: <Settings className="w-3.5 h-3.5" /> },
              { id: 'audit', label: 'Audit Logs', icon: <FileClock className="w-3.5 h-3.5" /> },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium cursor-pointer ${
                tab === t.id
                  ? 'bg-amber-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>

        {isSuperAdmin && (
          <button
            type="button"
            onClick={handleClearSample}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 font-medium cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Purge Sample Data
          </button>
        )}
      </div>

      {message && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300">
          {message}
        </div>
      )}
      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {!data ? (
        <div className="p-8 text-center text-slate-500">Loading administration portal...</div>
      ) : (
        <>
          {/* Courses Catalog with Goethe Kolleg Official Images */}
          {tab === 'courses' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-4">
                {data.courses.map((c) => (
                  <div
                    key={c.id}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
                  >
                    <div className="aspect-[16/9] w-full overflow-hidden bg-slate-100 dark:bg-slate-800">
                      <img
                        src={c.image_url || GOETHE_ASSETS.heroCampus}
                        alt={c.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="p-4 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-[10px] text-amber-700 dark:text-amber-400 uppercase">{c.code}</span>
                        <span className="font-mono font-semibold text-slate-900 dark:text-white">
                          {formatCurrency(c.tuition_fee)}
                        </span>
                      </div>
                      <div className="font-semibold text-sm text-slate-900 dark:text-white">{c.name}</div>
                      <div className="text-[11px] text-slate-500">
                        {c.department} · {c.duration} · {c.seats_total} seats · {c.branch_name}
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <form
                onSubmit={handleCreateCourse}
                className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 h-fit"
              >
                <div className="font-display text-sm font-semibold">Add Goethe Kolleg Course</div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    required
                    value={cCode}
                    onChange={(e) => setCCode(e.target.value)}
                    placeholder="Code (e.g. GER-B2)"
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  />
                  <input
                    required
                    value={cDuration}
                    onChange={(e) => setCDuration(e.target.value)}
                    placeholder="Duration"
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  />
                </div>
                <input
                  required
                  value={cName}
                  onChange={(e) => setCName(e.target.value)}
                  placeholder="Course Name"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
                <input
                  value={cDept}
                  onChange={(e) => setCDept(e.target.value)}
                  placeholder="Department"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    value={cFee}
                    onChange={(e) => setCFee(e.target.value)}
                    placeholder="Fee (INR)"
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono"
                  />
                  <input
                    type="number"
                    value={cSeats}
                    onChange={(e) => setCSeats(e.target.value)}
                    placeholder="Seats"
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono"
                  />
                </div>
                <select
                  value={cBranch}
                  onChange={(e) => setCBranch(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                >
                  {data.branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>

                <div className="space-y-1.5">
                  <label className="block font-medium text-slate-600 dark:text-slate-400">Course Cover Photo</label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {GOETHE_ASSETS.courseImages.map((img) => (
                      <button
                        key={img.url}
                        type="button"
                        onClick={() => setCImage(img.url)}
                        className={`rounded-md overflow-hidden border-2 cursor-pointer ${
                          cImage === img.url ? 'border-amber-600' : 'border-transparent opacity-70 hover:opacity-100'
                        }`}
                      >
                        <img src={img.url} alt={img.label} referrerPolicy="no-referrer" className="w-full h-12 object-cover" />
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="submit"
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-medium cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Course
                </button>
              </form>
            </div>
          )}

          {/* Users & RBAC */}
          {tab === 'users' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <table className="w-full">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-left text-[11px] text-slate-500">
                      <th className="p-3">Staff Member</th>
                      <th className="p-3">Role</th>
                      <th className="p-3">Campus</th>
                      <th className="p-3 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {data.users.map((u) => (
                      <tr key={u.id}>
                        <td className="p-3">
                          <div className="font-semibold">{u.full_name}</div>
                          <div className="text-[11px] text-slate-500">{u.email}</div>
                        </td>
                        <td className="p-3 capitalize">{u.role.replace('_', ' ')}</td>
                        <td className="p-3 text-slate-500">{u.branch_name || 'All Campuses'}</td>
                        <td className="p-3 text-right">
                          {isSuperAdmin ? (
                            <button
                              type="button"
                              onClick={async () => {
                                await apiFetch(`/api/admin/users/${u.id}`, {
                                  method: 'PATCH',
                                  body: JSON.stringify({ is_active: u.is_active ? 0 : 1, branch_id: u.branch_id }),
                                });
                                void loadAdmin();
                              }}
                              className={`px-2.5 py-1 rounded border text-[11px] cursor-pointer ${
                                u.is_active
                                  ? 'border-emerald-200 text-emerald-700 dark:border-emerald-800 dark:text-emerald-400'
                                  : 'border-slate-300 text-slate-500'
                              }`}
                            >
                              {u.is_active ? 'Active' : 'Disabled'}
                            </button>
                          ) : (
                            <span>{u.is_active ? 'Active' : 'Disabled'}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {isSuperAdmin && (
                <form
                  onSubmit={handleCreateUser}
                  className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 h-fit"
                >
                  <div className="font-display text-sm font-semibold">Add Staff Account</div>
                  <input
                    required
                    value={uName}
                    onChange={(e) => setUName(e.target.value)}
                    placeholder="Full Name"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  />
                  <input
                    type="email"
                    required
                    value={uEmail}
                    onChange={(e) => setUEmail(e.target.value)}
                    placeholder="staff@goethekolleg.com"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  />
                  <input
                    type="password"
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={uPass}
                    onChange={(e) => setUPass(e.target.value)}
                    placeholder="Initial Password (min. 8 characters)"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  />
                  <select
                    value={uRole}
                    onChange={(e) => setURole(e.target.value as User['role'])}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  >
                    <option value="counsellor">Counsellor</option>
                    <option value="admissions_manager">Admissions Manager</option>
                    <option value="super_admin">Super Admin</option>
                    <option value="viewer">Viewer / Auditor</option>
                  </select>
                  <select
                    value={uBranch}
                    onChange={(e) => setUBranch(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  >
                    {data.branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                  <button type="submit" className="w-full py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-medium cursor-pointer">
                    Create Account
                  </button>
                </form>
              )}
            </div>
          )}

          {/* Campuses / Branches */}
          {tab === 'branches' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-8 space-y-3">
                {data.branches.map((b) => (
                  <div key={b.id} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex items-center justify-between">
                    <div>
                      <div className="font-semibold text-sm">{b.name}</div>
                      <div className="text-slate-500 mt-0.5">{b.city} · {b.address || 'Main Office'} · {b.phone}</div>
                    </div>
                    <span className="font-mono text-amber-700 dark:text-amber-400">{b.code}</span>
                  </div>
                ))}
              </div>
              <form
                onSubmit={handleCreateBranch}
                className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 h-fit"
              >
                <div className="font-display text-sm font-semibold">Add Campus / Study Center</div>
                <input required value={bCode} onChange={(e) => setBCode(e.target.value)} placeholder="Code (e.g. GK-PAT)" className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
                <input required value={bName} onChange={(e) => setBName(e.target.value)} placeholder="Campus Name" className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
                <input required value={bCity} onChange={(e) => setBCity(e.target.value)} placeholder="City" className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
                <input value={bPhone} onChange={(e) => setBPhone(e.target.value)} placeholder="Contact Phone" className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
                <button type="submit" className="w-full py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-medium cursor-pointer">
                  Add Campus
                </button>
              </form>
            </div>
          )}

          {/* Academic Sessions */}
          {tab === 'sessions' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-8 space-y-3">
                {data.sessions.map((s) => (
                  <div key={s.id} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex items-center justify-between">
                    <div>
                      <div className="font-semibold text-sm">{s.name}</div>
                      <div className="font-mono text-[11px] text-slate-500 mt-0.5">{s.start_date} → {s.end_date}</div>
                    </div>
                    {s.is_current === 1 && (
                      <span className="font-mono text-emerald-700 dark:text-emerald-400 font-semibold">Active Intake</span>
                    )}
                  </div>
                ))}
              </div>
              <form
                onSubmit={handleCreateSession}
                className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 h-fit"
              >
                <div className="font-display text-sm font-semibold">Add Academic Session</div>
                <input required value={sName} onChange={(e) => setSName(e.target.value)} placeholder="e.g. Autumn 2026 Intake" className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
                <input type="date" required value={sStart} onChange={(e) => setSStart(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
                <input type="date" required value={sEnd} onChange={(e) => setSEnd(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={sCurrent} onChange={(e) => setSCurrent(e.target.checked)} />
                  Set as current active intake
                </label>
                <button type="submit" className="w-full py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-medium cursor-pointer">
                  Save Session
                </button>
              </form>
            </div>
          )}

          {/* Notification Settings */}
          {tab === 'settings' && settingsForm && (
            <form
              onSubmit={handleSaveSettings}
              className="max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
            >
              <div className="font-display text-sm font-semibold">Goethe Kolleg Notification & Gateway Settings</div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1 font-medium">Overdue Alert Threshold (hours)</label>
                  <input
                    type="number"
                    value={settingsForm.overdue_alert_hours}
                    onChange={(e) => setSettingsForm({ ...settingsForm, overdue_alert_hours: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-medium">Auto-Escalate Manager (hours)</label>
                  <input
                    type="number"
                    value={settingsForm.auto_escalate_hours}
                    onChange={(e) => setSettingsForm({ ...settingsForm, auto_escalate_hours: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block mb-1 font-medium">WhatsApp Business Number</label>
                <input
                  value={settingsForm.whatsapp_business_number}
                  onChange={(e) => setSettingsForm({ ...settingsForm, whatsapp_business_number: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Admissions Sender Email</label>
                <input
                  value={settingsForm.smtp_sender_email}
                  onChange={(e) => setSettingsForm({ ...settingsForm, smtp_sender_email: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
              <button type="submit" className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-medium cursor-pointer">
                Save Settings
              </button>
            </form>
          )}

          {/* Audit Logs */}
          {tab === 'audit' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <table className="w-full">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-left text-[11px] text-slate-500">
                    <th className="p-3">Timestamp</th>
                    <th className="p-3">Actor</th>
                    <th className="p-3">Action</th>
                    <th className="p-3">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {data.audit_logs.map((a) => (
                    <tr key={a.id}>
                      <td className="p-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {formatDateTime(a.created_at)}
                      </td>
                      <td className="p-3 font-medium">{a.user_name}</td>
                      <td className="p-3 font-mono text-[11px] text-amber-700 dark:text-amber-400">{a.action}</td>
                      <td className="p-3 text-slate-600 dark:text-slate-300">{a.details}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
};
