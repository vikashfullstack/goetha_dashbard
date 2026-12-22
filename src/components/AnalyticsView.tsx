import React from 'react';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import { exportReportToPDF, exportRowsToExcel, formatCurrency, GOETHE_ASSETS } from '../lib/api';
import type { DashboardAnalytics, DataScope, LeadRecord } from '../types';

interface AnalyticsViewProps {
  analytics: DashboardAnalytics | null;
  leads: LeadRecord[];
  scope: DataScope;
  onScopeChange: (s: DataScope) => void;
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({
  analytics,
  leads,
  scope,
  onScopeChange,
}) => {
  if (!analytics) {
    return <div className="p-8 text-center text-xs text-slate-500">Loading analytics...</div>;
  }

  const handleExportExcel = () => {
    exportRowsToExcel('goethe-kolleg-admissions-analytics', [
      {
        name: 'Course Conversion',
        rows: analytics.course_breakdown.map((c) => ({
          Code: c.code,
          Course: c.course,
          Enquiries: c.total,
          Enrolled: c.admitted,
          'Conversion %': c.conversion_rate,
        })),
      },
      {
        name: 'Lead Sources',
        rows: analytics.source_breakdown.map((s) => ({
          Source: s.source,
          Enquiries: s.total,
          Enrolled: s.admitted,
          'Conversion %': s.conversion_rate,
        })),
      },
      {
        name: 'Campuses',
        rows: analytics.branch_breakdown.map((b) => ({
          Campus: b.branch,
          Enquiries: b.total,
          Enrolled: b.admitted,
          'Conversion %': b.conversion_rate,
        })),
      },
      {
        name: 'Counsellors',
        rows: analytics.counsellor_performance.map((c) => ({
          Counsellor: c.full_name,
          Code: c.employee_code,
          Leads: c.total_leads ?? 0,
          Enrolled: c.admitted_count ?? 0,
          'Conversion %': c.conversion_rate ?? 0,
          'Calls Today': c.calls_today ?? 0,
        })),
      },
      {
        name: 'All Leads',
        rows: leads.map((l) => ({
          UID: l.student_uid,
          Name: l.full_name,
          Course: l.course_name || '',
          Campus: l.branch_name || '',
          Stage: l.stage,
          Source: l.source_name || '',
          Counsellor: l.counsellor_name || '',
          Scope: l.is_sample ? 'Sample' : 'Institutional',
        })),
      },
    ]);
  };

  const handleExportPDF = () => {
    exportReportToPDF(
      'goethe-kolleg-admissions-report',
      'Goethe Kolleg — Admissions Performance Report',
      `Scope: ${scope.toUpperCase()} | Total Enquiries: ${analytics.summary.total_enquiries} | Enrolled: ${analytics.summary.admitted} (${analytics.summary.conversion_rate}%) | Collected: ${formatCurrency(analytics.summary.revenue_collected)}`,
      ['Course Code', 'Course Name', 'Total Enquiries', 'Enrolled', 'Conversion Rate (%)'],
      analytics.course_breakdown.map((c) => [c.code, c.course, c.total, c.admitted, `${c.conversion_rate}%`])
    );
  };

  return (
    <div className="space-y-6">
      {/* Header & Exports */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 text-xs bg-slate-50 dark:bg-slate-950">
          {(['all', 'real', 'sample'] as const).map((sc) => (
            <button
              key={sc}
              type="button"
              onClick={() => onScopeChange(sc)}
              className={`px-3 py-1.5 rounded-md capitalize cursor-pointer ${
                scope === sc ? 'bg-amber-600 text-white font-medium' : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {sc === 'real' ? 'Institutional Only' : sc}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-xs">
          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
            Export Excel (.xlsx)
          </button>
          <button
            type="button"
            onClick={handleExportPDF}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-medium cursor-pointer"
          >
            <FileText className="w-4 h-4" />
            Export PDF Report
          </button>
        </div>
      </div>

      {/* Course-wise Conversion Table with Goethe Kolleg Thumbnails */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Course-wise Conversion Report
            </h2>
            <p className="text-xs text-slate-500">Enquiry volume and confirmed enrollment yield per Goethe Kolleg course</p>
          </div>
          <Download className="w-4 h-4 text-slate-400" />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-[11px] text-slate-500">
                <th className="pb-2.5 font-medium">Program</th>
                <th className="pb-2.5 font-medium text-right">Enquiries</th>
                <th className="pb-2.5 font-medium text-right">Enrolled</th>
                <th className="pb-2.5 font-medium text-right">Conversion Rate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {analytics.course_breakdown.map((c) => (
                <tr key={c.code}>
                  <td className="py-3">
                    <div className="flex items-center gap-3">
                      <img
                        src={c.image_url || GOETHE_ASSETS.heroCampus}
                        alt={c.course}
                        referrerPolicy="no-referrer"
                        className="w-12 h-8 rounded object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                      />
                      <div>
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{c.course}</div>
                        <div className="font-mono text-[10px] text-slate-400">{c.code}</div>
                      </div>
                    </div>
                  </td>
                  <td className="py-3 text-right font-mono tabular-nums">{c.total}</td>
                  <td className="py-3 text-right font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                    {c.admitted}
                  </td>
                  <td className="py-3 text-right font-mono tabular-nums">{c.conversion_rate}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Source & Campus Performance */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Lead Source Analysis
          </h3>
          <div className="space-y-3 text-xs">
            {analytics.source_breakdown.map((src) => (
              <div key={src.source} className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-slate-700 dark:text-slate-300">{src.source}</span>
                  <span className="font-mono text-[11px] text-slate-500">
                    {src.total} leads · {src.admitted} admitted ({src.conversion_rate}%)
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-amber-600 rounded-full"
                    style={{ width: `${Math.max(4, src.conversion_rate)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Branch / Campus Performance
          </h3>
          <div className="space-y-3 text-xs">
            {analytics.branch_breakdown.map((br) => (
              <div key={br.branch} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100">{br.branch}</div>
                  <div className="text-[11px] text-slate-500">{br.total} total enquiries</div>
                </div>
                <div className="text-right font-mono">
                  <div className="font-semibold text-emerald-600 dark:text-emerald-400">{br.admitted} admitted</div>
                  <div className="text-[11px] text-slate-400">{br.conversion_rate}% conv.</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Lost Lead Analysis */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
        <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
          Lost Lead Analysis
        </h3>
        {analytics.lost_reasons.length === 0 ? (
          <div className="text-xs text-slate-500">No lost leads recorded in this scope.</div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            {analytics.lost_reasons.map((lr) => (
              <div key={lr.reason} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <span className="text-slate-700 dark:text-slate-300">{lr.reason}</span>
                <span className="font-mono font-semibold text-slate-900 dark:text-white">{lr.count}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
