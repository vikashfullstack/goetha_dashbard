import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Edit3,
  Eye,
  Plus,
  Search,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { apiFetch, exportRowsToExcel, formatDateTime, GOETHE_ASSETS } from '../lib/api';
import { COUNTRIES, DEFAULT_COUNTRY } from '../lib/countries';
import { can } from '../lib/permissions';
import {
  PIPELINE_STAGES,
  type AcademicSession,
  type Branch,
  type Campaign,
  type Counsellor,
  type Course,
  type DataScope,
  type LeadRecord,
  type LeadSource,
  type Occupation,
  type User,
} from '../types';

interface LeadsViewProps {
  currentUser: User;
  leads: LeadRecord[];
  loading: boolean;
  branches: Branch[];
  courses: Course[];
  counsellors: Counsellor[];
  sources: LeadSource[];
  campaigns: Campaign[];
  sessions: AcademicSession[];
  scope: DataScope;
  onScopeChange: (s: DataScope) => void;
  onRefresh: () => void;
  onOpenLead: (leadId: number) => void;
  openCreateTrigger: number;
}

interface DuplicateMatch {
  id: number;
  student_uid: string;
  full_name: string;
  email: string;
  phone: string;
  stage: string;
  lead_id: number;
}

const emptyForm = {
  full_name: '',
  email: '',
  phone: '',
  alt_phone: '',
  dob: '',
  gender: 'Female',
  city: 'Jamshedpur',
  state: 'Jharkhand',
  guardian_name: '',
  guardian_phone: '',
  guardian_relation: 'Parent',
  previous_institution: '',
  qualification: '12th / Higher Secondary',
  percentage_gpa: '',
  entrance_score: '',
  occupation: 'Student' as Occupation,
  country: DEFAULT_COUNTRY,
  course_ids: [] as number[],
  branch_id: 0,
  counsellor_id: 0,
  source_id: 0,
  campaign_id: 0,
  session_id: 0,
  stage: 'New Lead',
  priority: 'Medium',
  classification: 'Warm',
  notes: '',
};

const phoneCountryCodes = [
  ['IN', 'India', '+91'], ['US', 'United States', '+1'], ['GB', 'United Kingdom', '+44'],
  ['CA', 'Canada', '+1'], ['AU', 'Australia', '+61'], ['NZ', 'New Zealand', '+64'],
  ['AE', 'United Arab Emirates', '+971'], ['SA', 'Saudi Arabia', '+966'], ['QA', 'Qatar', '+974'],
  ['OM', 'Oman', '+968'], ['KW', 'Kuwait', '+965'], ['BH', 'Bahrain', '+973'],
  ['SG', 'Singapore', '+65'], ['MY', 'Malaysia', '+60'], ['PK', 'Pakistan', '+92'],
  ['BD', 'Bangladesh', '+880'], ['NP', 'Nepal', '+977'], ['LK', 'Sri Lanka', '+94'],
  ['DE', 'Germany', '+49'], ['FR', 'France', '+33'], ['IT', 'Italy', '+39'],
  ['ES', 'Spain', '+34'], ['NL', 'Netherlands', '+31'], ['IE', 'Ireland', '+353'],
  ['ZA', 'South Africa', '+27'], ['NG', 'Nigeria', '+234'], ['KE', 'Kenya', '+254'],
  ['BR', 'Brazil', '+55'], ['MX', 'Mexico', '+52'], ['JP', 'Japan', '+81'],
  ['CN', 'China', '+86'], ['KR', 'South Korea', '+82'], ['PH', 'Philippines', '+63'],
  ['ID', 'Indonesia', '+62'], ['TH', 'Thailand', '+66'], ['TR', 'Türkiye', '+90'],
  ['RU', 'Russia', '+7'],
];

function PhoneInput({ value, onChange, required = false, placeholder = 'Phone number' }: {
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  placeholder?: string;
}) {
  const match = value.match(/^\+(\d{1,3})(?:\s+|$)/);
  const matchedCountry = match && phoneCountryCodes.find(([, , dial]) => dial === `+${match[1]}`);
  const country = matchedCountry ?? phoneCountryCodes[0];
  const dial = country[2];
  const localValue = value.startsWith(dial) ? value.slice(dial.length).trimStart() : value.replace(/^\+\d{1,3}\s*/, '');

  return (
    <div className="flex w-full">
      <select
        aria-label="Country calling code"
        value={dial}
        onChange={(event) => onChange(`${event.target.value}${localValue ? ` ${localValue}` : ''}`)}
        className="max-w-[145px] px-2 py-2 rounded-l-lg border border-r-0 border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-xs"
      >
        {phoneCountryCodes.map(([code, name, callingCode]) => (
          <option key={code} value={callingCode}>{name} ({callingCode})</option>
        ))}
      </select>
      <input
        type="tel"
        required={required}
        value={localValue}
        onChange={(event) => onChange(`${dial}${event.target.value ? ` ${event.target.value}` : ''}`)}
        placeholder={placeholder}
        className="min-w-0 flex-1 px-3 py-2 rounded-r-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
      />
    </div>
  );
}

export const LeadsView: React.FC<LeadsViewProps> = ({
  currentUser,
  leads,
  loading,
  branches,
  courses,
  counsellors,
  sources,
  sessions,
  scope,
  onScopeChange,
  onRefresh,
  onOpenLead,
  openCreateTrigger,
}) => {
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState('all');
  const [courseFilter, setCourseFilter] = useState('all');
  const [branchFilter, setBranchFilter] = useState('all');
  const [counsellorFilter, setCounsellorFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkCounsellorId, setBulkCounsellorId] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingLead, setEditingLead] = useState<LeadRecord | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [duplicates, setDuplicates] = useState<DuplicateMatch[]>([]);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const [importOpen, setImportOpen] = useState(false);
  const [importRows, setImportRows] = useState<Array<Record<string, string>>>([]);
  const [importCourseId, setImportCourseId] = useState<number>(0);
  const [importSourceId, setImportSourceId] = useState<number>(0);
  const [importStatus, setImportStatus] = useState('');

  const canEdit = can(currentUser, 'workLeads');
  const canCreate = can(currentUser, 'createLeads');
  const canDelete = can(currentUser, 'manage');

  const openCreateModal = () => {
    setEditingLead(null);
    setForm({
      ...emptyForm,
      counsellor_id: counsellors[0]?.id || 0,
    });
    setDuplicates([]);
    setFormError('');
    setModalOpen(true);
  };

  useEffect(() => {
    if (openCreateTrigger > 0 && canCreate) {
      openCreateModal();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openCreateTrigger]);

  // Live duplicate detection
  useEffect(() => {
    if (!modalOpen) return;
    if (!form.email.trim() && form.phone.replace(/\D/g, '').length < 6) {
      setDuplicates([]);
      return;
    }
    const timer = setTimeout(() => {
      const qs = new URLSearchParams({
        email: form.email.trim(),
        phone: form.phone.trim(),
      });
      if (editingLead?.student_id) {
        qs.set('excludeStudentId', String(editingLead.student_id));
      }
      apiFetch<{ duplicates: DuplicateMatch[] }>(`/api/leads/check-duplicate?${qs}`)
        .then((res) => setDuplicates(res.duplicates))
        .catch(() => setDuplicates([]));
    }, 350);
    return () => clearTimeout(timer);
  }, [form.email, form.phone, modalOpen, editingLead]);

  const filteredLeads = useMemo(() => {
    const q = search.trim().toLowerCase();
    return leads.filter((l) => {
      if (stageFilter !== 'all' && l.stage !== stageFilter) return false;
      if (courseFilter !== 'all' && !(l.course_ids ?? [l.course_id]).map(String).includes(courseFilter)) return false;
      if (branchFilter !== 'all' && String(l.branch_id) !== branchFilter) return false;
      if (counsellorFilter !== 'all' && String(l.counsellor_id || '') !== counsellorFilter) return false;
      if (sourceFilter !== 'all' && String(l.source_id) !== sourceFilter) return false;
      const createdDate = l.created_at.slice(0, 10);
      if (dateFrom && createdDate < dateFrom) return false;
      if (dateTo && createdDate > dateTo) return false;
      if (q) {
        const hay = `${l.full_name} ${l.email} ${l.phone} ${l.student_uid} ${l.course_name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [leads, search, stageFilter, courseFilter, branchFilter, counsellorFilter, sourceFilter, dateFrom, dateTo]);

  const openEditModal = (lead: LeadRecord) => {
    setEditingLead(lead);
    setForm({
      full_name: lead.full_name,
      email: lead.email,
      phone: lead.phone,
      alt_phone: lead.alt_phone || '',
      dob: lead.dob || '',
      gender: lead.gender || 'Female',
      city: lead.city || '',
      state: lead.state || '',
      guardian_name: lead.guardian_name || '',
      guardian_phone: lead.guardian_phone || '',
      guardian_relation: lead.guardian_relation || 'Parent',
      previous_institution: lead.previous_institution || '',
      qualification: lead.qualification || '',
      percentage_gpa: lead.percentage_gpa || '',
      entrance_score: lead.entrance_score || '',
      occupation: lead.occupation || 'Student',
      country: lead.country || DEFAULT_COUNTRY,
      course_ids: lead.course_ids?.length ? lead.course_ids : [lead.course_id],
      branch_id: lead.branch_id || 0,
      counsellor_id: lead.counsellor_id || 0,
      source_id: lead.source_id || 0,
      campaign_id: lead.campaign_id || 0,
      session_id: lead.session_id || 0,
      stage: lead.stage,
      priority: lead.priority,
      classification: lead.classification,
      notes: lead.notes || '',
    });
    setDuplicates([]);
    setFormError('');
    setModalOpen(true);
  };

  const handleSaveLead = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (form.course_ids.length === 0) {
      setFormError('Select at least one course.');
      return;
    }
    if (!form.notes.trim()) {
      setFormError('Counsellor notes are required.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        ...form,
        course_ids: form.course_ids,
        course_id: form.course_ids[0],
        branch_id: form.branch_id ? Number(form.branch_id) : null,
        counsellor_id: form.counsellor_id ? Number(form.counsellor_id) : null,
        source_id: form.source_id ? Number(form.source_id) : null,
        campaign_id: form.campaign_id ? Number(form.campaign_id) : null,
        session_id: form.session_id ? Number(form.session_id) : null,
        is_sample: 0,
      };

      if (editingLead) {
        await apiFetch(`/api/leads/${editingLead.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await apiFetch('/api/leads', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      setModalOpen(false);
      onRefresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save student lead');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (lead: LeadRecord) => {
    if (!canDelete) return;
    await apiFetch(`/api/leads/${lead.id}`, { method: 'DELETE' });
    setSelectedIds((prev) => prev.filter((id) => id !== lead.id));
    onRefresh();
  };

  const handleBulkAssign = async () => {
    if (!bulkCounsellorId || selectedIds.length === 0) return;
    await apiFetch('/api/counsellors/assign', {
      method: 'POST',
      body: JSON.stringify({
        lead_ids: selectedIds,
        counsellor_id: Number(bulkCounsellorId),
      }),
    });
    setSelectedIds([]);
    setBulkCounsellorId('');
    onRefresh();
  };

  const handleFileUpload = (file: File) => {
    const reader = new FileReader();
    reader.onload = (evt) => {
      const data = evt.target?.result;
      if (!data) return;
      const workbook = XLSX.read(data, { type: 'array' });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const json = XLSX.utils.sheet_to_json<Record<string, string>>(sheet, { defval: '' });
      const normalized = json.map((r) => {
        const lower: Record<string, string> = {};
        for (const [k, v] of Object.entries(r)) {
          lower[k.toLowerCase().trim().replace(/\s+/g, '_')] = String(v).trim();
        }
        return {
          full_name: lower.full_name || lower.name || lower.student_name || '',
          email: lower.email || '',
          phone: lower.phone || lower.mobile || lower.contact || '',
          city: lower.city || '',
          guardian_name: lower.guardian_name || lower.parent || '',
          guardian_phone: lower.guardian_phone || '',
          qualification: lower.qualification || '',
          gpa: lower.gpa || lower.percentage || '',
          notes: lower.notes || '',
        };
      });
      setImportRows(normalized);
      setImportStatus(`Parsed ${normalized.length} rows ready for import.`);
    };
    reader.readAsArrayBuffer(file);
  };

  const handleCommitImport = async () => {
    if (importRows.length === 0) return;
    setImportStatus('Importing records...');
    try {
      const res = await apiFetch<{ imported: number; skipped: number; errors: string[] }>('/api/leads/import', {
        method: 'POST',
        body: JSON.stringify({
          rows: importRows,
          course_id: importCourseId || courses[0]?.id,
          source_id: importSourceId || null,
          skipDuplicates: true,
        }),
      });
      setImportStatus(`Imported ${res.imported} real institutional leads (${res.skipped} duplicates skipped).`);
      setImportRows([]);
      onRefresh();
    } catch (err) {
      setImportStatus(err instanceof Error ? err.message : 'Import failed');
    }
  };

  const handleExportExcel = () => {
    exportRowsToExcel('goethe-kolleg-student-leads', [
      {
        name: 'Student Leads',
        rows: filteredLeads.map((l) => ({
          'Student ID': l.student_uid,
          'Full Name': l.full_name,
          Email: l.email,
          Phone: l.phone,
          Course: l.course_name || '',
          Campus: l.branch_name || '',
          Stage: l.stage,
          Classification: l.classification,
          Score: l.lead_score,
          Counsellor: l.counsellor_name || 'Unassigned',
          Source: l.source_name || '',
          'Data Type': l.is_sample ? 'Sample' : 'Institutional',
          Created: l.created_at,
        })),
      },
    ]);
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by Student ID, name, phone, email, or course..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:border-amber-600"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 text-xs bg-slate-50 dark:bg-slate-950">
              {(['all', 'real', 'sample'] as const).map((sc) => (
                <button
                  key={sc}
                  type="button"
                  onClick={() => onScopeChange(sc)}
                  className={`px-2.5 py-1 rounded-md capitalize cursor-pointer ${
                    scope === sc ? 'bg-amber-600 text-white font-medium' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {sc === 'real' ? 'Institutional' : sc}
                </button>
              ))}
            </div>

            {canCreate && (
              <button
                type="button"
                onClick={() => {
                  setImportCourseId(courses[0]?.id || 0);
                  setImportSourceId(0);
                  setImportRows([]);
                  setImportStatus('');
                  setImportOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                Import CSV/XLSX
              </button>
            )}

            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export Excel
            </button>

            {canCreate && (
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-amber-600 hover:bg-amber-700 text-white cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Student Lead
              </button>
            )}
          </div>
        </div>

        {/* Multi-Filters Row */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <select
            value={stageFilter}
            onChange={(e) => setStageFilter(e.target.value)}
            className="text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
          >
            <option value="all">All Stages</option>
            {PIPELINE_STAGES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>

          <select
            value={courseFilter}
            onChange={(e) => setCourseFilter(e.target.value)}
            className="text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
          >
            <option value="all">All Goethe Kolleg Courses</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            className="text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
          >
            <option value="all">All Campuses</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>

          <select
            value={counsellorFilter}
            onChange={(e) => setCounsellorFilter(e.target.value)}
            className="text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
          >
            <option value="all">All Counsellors</option>
            {counsellors.map((c) => (
              <option key={c.id} value={c.id}>
                {c.full_name}
              </option>
            ))}
          </select>

          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            className="text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
          >
            <option value="all">All Lead Sources</option>
            {sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
            From
            <input
              type="date"
              aria-label="Filter leads created from date"
              value={dateFrom}
              max={dateTo || undefined}
              onChange={(e) => setDateFrom(e.target.value)}
              className="text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5"
            />
          </label>
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
            To
            <input
              type="date"
              aria-label="Filter leads created to date"
              value={dateTo}
              min={dateFrom || undefined}
              onChange={(e) => setDateTo(e.target.value)}
              className="text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5"
            />
          </label>

          <span className="ml-auto text-xs text-slate-500 font-mono">
            {filteredLeads.length} record{filteredLeads.length === 1 ? '' : 's'}
          </span>
        </div>

        {/* Bulk Assign Action Bar */}
        {canDelete && selectedIds.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-xs">
            <span className="font-semibold text-amber-900 dark:text-amber-200">
              {selectedIds.length} lead(s) selected
            </span>
            <select
              value={bulkCounsellorId}
              onChange={(e) => setBulkCounsellorId(e.target.value)}
              className="rounded-md border border-amber-300 dark:border-amber-800 bg-white dark:bg-slate-950 px-2.5 py-1 text-xs"
            >
              <option value="">Assign to counsellor...</option>
              {counsellors.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.full_name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleBulkAssign}
              disabled={!bulkCounsellorId}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-md bg-amber-600 text-white font-medium disabled:opacity-50 cursor-pointer"
            >
              <UserCheck className="w-3.5 h-3.5" />
              Assign
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 ml-auto cursor-pointer"
            >
              Clear selection
            </button>
          </div>
        )}
      </div>

      {/* Leads Data Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-left text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {canDelete && (
                  <th className="py-3 px-3 w-8">
                    <input
                      type="checkbox"
                      checked={filteredLeads.length > 0 && selectedIds.length === filteredLeads.length}
                      onChange={(e) =>
                        setSelectedIds(e.target.checked ? filteredLeads.map((l) => l.id) : [])
                      }
                    />
                  </th>
                )}
                <th className="py-3 px-3">Student & ID</th>
                <th className="py-3 px-3">Course & Campus</th>
                <th className="py-3 px-3">Pipeline Stage</th>
                <th className="py-3 px-3">Score & Intent</th>
                <th className="py-3 px-3">Counsellor</th>
                <th className="py-3 px-3">Source & Follow-up</th>
                <th className="py-3 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading && filteredLeads.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500">
                    Loading student leads...
                  </td>
                </tr>
              ) : filteredLeads.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500">
                    No student leads match the active filters.
                  </td>
                </tr>
              ) : (
                filteredLeads.map((lead) => (
                  <tr key={lead.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    {canDelete && (
                      <td className="py-3 px-3">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(lead.id)}
                          onChange={(e) =>
                            setSelectedIds((prev) =>
                              e.target.checked ? [...prev, lead.id] : prev.filter((id) => id !== lead.id)
                            )
                          }
                        />
                      </td>
                    )}
                    <td className="py-3 px-3">
                      <button
                        type="button"
                        onClick={() => onOpenLead(lead.id)}
                        className="font-semibold text-slate-900 dark:text-slate-100 hover:text-amber-600 dark:hover:text-amber-400 text-left cursor-pointer"
                      >
                        {lead.full_name}
                      </button>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                        {lead.student_uid} · {lead.phone}
                        {lead.is_sample === 1 && (
                          <span className="ml-1.5 text-[10px] font-sans text-amber-700 dark:text-amber-400">
                            [Sample]
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <div className="flex items-center gap-2.5">
                        <img
                          src={lead.course_image || GOETHE_ASSETS.heroCampus}
                          alt={lead.course_name || 'Course'}
                          referrerPolicy="no-referrer"
                          className="w-9 h-6 rounded object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                        />
                        <div className="min-w-0">
                          <div className="font-medium text-slate-800 dark:text-slate-200 truncate max-w-[190px]" title={lead.course_name}>
                            {lead.course_name}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {lead.branch_name}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`font-medium ${
                          lead.stage === 'Enrolled'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : lead.stage === 'Not Interested / Lost'
                            ? 'text-slate-500'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {lead.stage}
                      </span>
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                        {lead.lead_score}/100
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {lead.classification} · {lead.priority}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-slate-700 dark:text-slate-300">
                      {lead.counsellor_name || <span className="text-slate-400">Unassigned</span>}
                    </td>
                    <td className="py-3 px-3">
                      <div className="text-slate-700 dark:text-slate-300">{lead.source_name || '—'}</div>
                      <div className="font-mono text-[10px] text-slate-400 mt-0.5">
                        Next: {formatDateTime(lead.next_followup_at)}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onOpenLead(lead.id)}
                          title="Open 360 Student Profile"
                          className="p-1.5 rounded-md text-slate-500 hover:text-amber-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openEditModal(lead)}
                            title="Edit Student Lead"
                            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => handleDelete(lead)}
                            title="Delete Lead"
                            className="p-1.5 rounded-md text-slate-500 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit Lead Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold">
                {editingLead ? `Edit Student Record (${editingLead.student_uid})` : 'Add New Institutional Student Lead'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveLead} className="overflow-y-auto p-5 space-y-5 text-xs">
              {duplicates.length > 0 && (
                <div className="p-3 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 space-y-1">
                  <div className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4" />
                    Potential Duplicate Detected ({duplicates.length})
                  </div>
                  {duplicates.map((d) => (
                    <div key={d.id} className="flex items-center justify-between">
                      <span>
                        {d.full_name} ({d.student_uid}) · {d.email} · {d.phone} — {d.stage}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setModalOpen(false);
                          onOpenLead(d.lead_id);
                        }}
                        className="underline font-medium cursor-pointer"
                      >
                        Open Record
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {formError && (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300">
                  {formError}
                </div>
              )}

              {/* Student Contact */}
              <div className="space-y-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Student Contact Details
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block mb-1 font-medium">Full Name *</label>
                    <input
                      required
                      value={form.full_name}
                      onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 font-medium">Email *</label>
                    <input
                      type="email"
                      required
                      value={form.email}
                      onChange={(e) => setForm({ ...form, email: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 font-medium">Phone / WhatsApp *</label>
                    <PhoneInput
                      required
                      value={form.phone}
                      onChange={(phone) => setForm({ ...form, phone })}
                      placeholder="98..."
                    />
                  </div>
                  <div>
                    <label className="block mb-1 font-medium">City</label>
                    <input
                      value={form.city}
                      onChange={(e) => setForm({ ...form, city: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 font-medium">State</label>
                    <input
                      value={form.state}
                      onChange={(e) => setForm({ ...form, state: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label htmlFor="lead-country" className="block mb-1 font-medium">Country</label>
                    <select
                      id="lead-country"
                      value={form.country}
                      onChange={(e) => setForm({ ...form, country: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                    >
                      {!COUNTRIES.includes(form.country) && <option value={form.country}>{form.country}</option>}
                      {COUNTRIES.map((country) => (
                        <option key={country} value={country}>{country}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block mb-1 font-medium">Gender</label>
                    <select
                      value={form.gender}
                      onChange={(e) => setForm({ ...form, gender: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                    >
                      <option value="Female">Female</option>
                      <option value="Male">Male</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                  <div className="sm:col-span-3" role="group" aria-label="Occupation">
                    <div className="mb-1 font-medium">
                      Occupation <span className="font-normal text-slate-500">(optional; defaults to Student)</span>
                    </div>
                    <div className="flex flex-wrap gap-4">
                      {(['Student', 'Working Professional'] as const).map((option) => (
                        <label key={option} className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={form.occupation === option}
                            // Only one applies at a time; clearing a box falls back to Student
                            onChange={(e) => setForm({ ...form, occupation: e.target.checked ? option : 'Student' })}
                          />
                          {option}
                        </label>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Guardian & Academic */}
              <div className="space-y-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Guardian & Academic Background
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block mb-1 font-medium">Guardian Name</label>
                    <input
                      value={form.guardian_name}
                      onChange={(e) => setForm({ ...form, guardian_name: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 font-medium">Guardian Phone</label>
                    <PhoneInput
                      value={form.guardian_phone}
                      onChange={(guardian_phone) => setForm({ ...form, guardian_phone })}
                      placeholder="Phone number"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 font-medium">Qualification</label>
                    <input
                      value={form.qualification}
                      onChange={(e) => setForm({ ...form, qualification: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 font-medium">Previous Institution</label>
                    <input
                      value={form.previous_institution}
                      onChange={(e) => setForm({ ...form, previous_institution: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                    />
                  </div>
                </div>
              </div>

              {/* Course, Campus, Source & Pipeline */}
              <div className="space-y-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Goethe Kolleg Program & Routing
                </div>
                <div className="mb-3">
                  <label className="block mb-1 font-medium">
                    Courses * <span className="font-normal text-slate-500">(select one or more; the first one picked is the primary course)</span>
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 max-h-44 overflow-y-auto">
                    {courses.map((c) => {
                      const checked = form.course_ids.includes(c.id);
                      const isPrimary = form.course_ids[0] === c.id;
                      return (
                        <label key={c.id} className="flex items-center gap-2 px-2 py-1 rounded cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setForm({
                                ...form,
                                course_ids: checked
                                  ? form.course_ids.filter((id) => id !== c.id)
                                  : [...form.course_ids, c.id],
                              })
                            }
                          />
                          <span className="truncate">{c.name}</span>
                          {isPrimary && form.course_ids.length > 1 && (
                            <span className="ml-auto text-[10px] font-semibold uppercase text-indigo-600 dark:text-indigo-400">Primary</span>
                          )}
                        </label>
                      );
                    })}
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block mb-1 font-medium">Academic Session</label>
                    <select
                      value={form.session_id}
                      onChange={(e) => setForm({ ...form, session_id: Number(e.target.value) })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                    >
                      <option value={0}>Not specified</option>
                      {sessions.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block mb-1 font-medium">Lead Source</label>
                    <select
                      value={form.source_id}
                      onChange={(e) => setForm({ ...form, source_id: Number(e.target.value) })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                    >
                      <option value={0}>Not specified</option>
                      {sources.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block mb-1 font-medium">Assigned Counsellor</label>
                    <select
                      value={form.counsellor_id}
                      onChange={(e) => setForm({ ...form, counsellor_id: Number(e.target.value) })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                    >
                      <option value={0}>Unassigned</option>
                      {counsellors.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.full_name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block mb-1 font-medium">Priority</label>
                    <select
                      value={form.priority}
                      onChange={(e) => setForm({ ...form, priority: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                    >
                      <option value="High">High</option>
                      <option value="Medium">Medium</option>
                      <option value="Low">Low</option>
                    </select>
                  </div>
                  {!editingLead && (
                    <div>
                      <label className="block mb-1 font-medium">Initial Stage</label>
                      <select
                        value={form.stage}
                        onChange={(e) => setForm({ ...form, stage: e.target.value })}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                      >
                        {PIPELINE_STAGES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                <div>
                  <label className="block mb-1 font-medium">Counsellor Notes *</label>
                  <textarea
                    required
                    rows={2}
                    value={form.notes}
                    onChange={(e) => setForm({ ...form, notes: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-medium disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Saving...' : editingLead ? 'Save Changes' : 'Create Student Lead'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Batch Import Modal */}
      {importOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-lg p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold">Import Student Leads (CSV / XLSX)</h3>
              <button type="button" onClick={() => setImportOpen(false)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-slate-500 dark:text-slate-400">
              Upload a CSV or Excel sheet containing columns: <code className="font-mono">full_name</code>, <code className="font-mono">email</code>, <code className="font-mono">phone</code> (optional: city, guardian_name, qualification, notes). Duplicate emails/phones are skipped automatically.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <select
                value={importCourseId}
                onChange={(e) => setImportCourseId(Number(e.target.value))}
                className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              >
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select
                value={importSourceId}
                onChange={(e) => setImportSourceId(Number(e.target.value))}
                className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              >
                <option value={0}>Source: not specified</option>
                {sources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            <input
              type="file"
              accept=".csv,.xlsx,.xls"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFileUpload(f);
              }}
              className="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-amber-50 file:text-amber-800 hover:file:bg-amber-100"
            />

            {importStatus && (
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                {importStatus}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                disabled={importRows.length === 0}
                onClick={handleCommitImport}
                className="px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-medium disabled:opacity-50 cursor-pointer"
              >
                Import {importRows.length} Rows
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
