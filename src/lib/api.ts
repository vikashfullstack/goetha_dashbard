import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';

const TOKEN_KEY = 'goethe_kolleg_crm_token';

export const GOETHE_ASSETS = {
  logo: '/src/assets/images/goethe_logo_light.png',
  heroCampus: '/src/assets/images/course_post_2.jpg',
  courseImages: [
    { label: 'German Language (Classroom Collaboration)', url: '/src/assets/images/course_post_2.jpg' },
    { label: 'French Language (Live Online Lesson)', url: '/src/assets/images/course_post_3.jpg' },
    { label: 'Spanish Language (Interactive Learning)', url: '/src/assets/images/course_post_4.jpg' },
    { label: 'Japanese Language (Study Desk)', url: '/src/assets/images/course_post_1.jpg' },
    { label: 'Italian Language (Online Study Portal)', url: '/src/assets/images/course_post_5.jpg' },
    { label: 'Web Development (Coursework & Books)', url: '/src/assets/images/course_post_6.jpg' },
  ],
};

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(url, { ...options, headers });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text };
  }

  if (!res.ok) {
    const errMsg = (data as { error?: string })?.error || `Request failed (${res.status})`;
    throw new Error(errMsg);
  }
  return data as T;
}

export function exportRowsToExcel(filename: string, sheets: Array<{ name: string; rows: Array<Record<string, unknown>> }>): void {
  const wb = XLSX.utils.book_new();
  for (const sheet of sheets) {
    const ws = XLSX.utils.json_to_sheet(sheet.rows);
    XLSX.utils.book_append_sheet(wb, ws, sheet.name.slice(0, 31));
  }
  XLSX.writeFile(wb, `${filename}.xlsx`);
}

export function exportReportToPDF(
  filename: string,
  title: string,
  subtitle: string,
  columns: string[],
  rows: Array<Array<string | number>>
): void {
  const doc = new jsPDF({ orientation: 'landscape' });
  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text(title, 14, 18);
  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  doc.text(subtitle, 14, 25);

  autoTable(doc, {
    startY: 32,
    head: [columns],
    body: rows,
    styles: { fontSize: 8.5, cellPadding: 3 },
    headStyles: { fillColor: [217, 119, 6], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
  });

  doc.save(`${filename}.pdf`);
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(amount || 0);
}
