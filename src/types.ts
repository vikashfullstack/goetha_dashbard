export type UserRole = 'super_admin' | 'admin' | 'counsellor' | 'accountant' | 'marketing';

export const PIPELINE_STAGES = [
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
] as const;

export type PipelineStage = (typeof PIPELINE_STAGES)[number];

export type LeadClassification = 'Hot' | 'Warm' | 'Cold' | 'Unclassified';
export type PriorityLevel = 'High' | 'Medium' | 'Low';
export type DataScope = 'all' | 'real' | 'sample';

export interface User {
  id: number;
  email: string;
  full_name: string;
  role: UserRole;
  avatar_url: string | null;
  branch_id: number | null;
  branch_name?: string;
  is_active: number;
  created_at: string;
}

export interface Branch {
  id: number;
  code: string;
  name: string;
  city: string;
  address: string;
  phone: string;
  is_active: number;
  is_sample: number;
}

export interface AcademicSession {
  id: number;
  name: string;
  start_date: string;
  end_date: string;
  is_current: number;
}

export interface Course {
  id: number;
  code: string;
  name: string;
  department: string;
  degree_level: string;
  duration: string;
  tuition_fee: number;
  seats_total: number;
  image_url: string | null;
  branch_id: number;
  branch_name?: string;
  is_active: number;
  is_sample: number;
}

export interface Counsellor {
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
  total_leads?: number;
  active_leads?: number;
  admitted_count?: number;
  conversion_rate?: number;
  calls_today?: number;
  comms_count?: number;
  overdue_tasks?: number;
}

export interface LeadSource {
  id: number;
  name: string;
  channel_type: string;
}

export interface Campaign {
  id: number;
  name: string;
  code: string;
  source_id: number;
  source_name?: string;
  budget: number;
  start_date: string;
  end_date: string;
  status: string;
}

export type Occupation = 'Student' | 'Working Professional';

export interface LeadRecord {
  id: number;
  student_id: number;
  student_uid: string;
  full_name: string;
  email: string;
  phone: string;
  alt_phone: string | null;
  dob: string | null;
  gender: string | null;
  city: string | null;
  state: string | null;
  guardian_name: string | null;
  guardian_phone: string | null;
  guardian_relation: string | null;
  previous_institution: string | null;
  qualification: string | null;
  percentage_gpa: string | null;
  entrance_score: string | null;
  occupation: Occupation;
  country: string;

  stage: PipelineStage;
  priority: PriorityLevel;
  classification: LeadClassification;
  lead_score: number;
  lost_reason: string | null;
  notes: string | null;

  /** Primary course (first selected); course_ids holds every course of the lead. */
  course_id: number;
  course_ids?: number[] | null;
  course_name?: string;
  course_code?: string;
  course_image?: string | null;
  tuition_fee?: number;
  branch_id: number | null;
  branch_name?: string;
  counsellor_id: number | null;
  counsellor_name?: string | null;
  counsellor_avatar?: string | null;
  source_id: number | null;
  source_name?: string;
  campaign_id: number | null;
  campaign_name?: string | null;
  session_id: number | null;
  session_name?: string;

  last_contacted_at: string | null;
  next_followup_at: string | null;
  is_sample: number;
  created_at: string;
  updated_at: string;
}

export interface FollowUpTask {
  id: number;
  lead_id: number;
  student_uid?: string;
  student_name?: string;
  student_phone?: string;
  course_name?: string;
  counsellor_id: number | null;
  counsellor_name?: string | null;
  title: string;
  task_type: 'Call' | 'WhatsApp' | 'Email' | 'Counselling Session' | 'Document Check';
  due_at: string;
  status: 'Pending' | 'Completed' | 'Overdue' | 'Escalated';
  priority: PriorityLevel;
  outcome_notes: string | null;
  escalated_to_user_id: number | null;
  escalated_to_name?: string | null;
  escalation_reason: string | null;
  completed_at: string | null;
  is_sample: number;
  created_at: string;
}

export interface CommunicationLog {
  id: number;
  lead_id: number;
  student_name?: string;
  student_uid?: string;
  user_id: number;
  user_name?: string;
  channel: 'WhatsApp' | 'Email' | 'Call' | 'SMS';
  direction: 'Outbound' | 'Inbound';
  subject: string | null;
  message_body: string;
  duration_seconds: number | null;
  call_outcome: string | null;
  status: 'Sent' | 'Delivered' | 'Logged' | 'Failed';
  is_sample: number;
  created_at: string;
}

export interface ApplicationRecord {
  id: number;
  lead_id: number;
  student_id: number;
  course_id: number;
  course_name?: string;
  application_no: string;
  status: 'Draft' | 'Submitted' | 'Under Review' | 'Approved' | 'Rejected';
  submitted_at: string | null;
  notes: string | null;
  created_at: string;
}

export interface DocumentRecord {
  id: number;
  lead_id: number;
  doc_type: string;
  file_name: string;
  status: 'Pending' | 'Verified' | 'Rejected';
  verified_by_name?: string | null;
  uploaded_at: string;
}

export interface PaymentRecord {
  id: number;
  lead_id: number;
  receipt_no: string;
  payment_type: 'Application Fee' | 'Registration Deposit' | 'Tuition Installment';
  amount: number;
  currency: string;
  status: 'Pending' | 'Paid' | 'Refunded';
  payment_method: string | null;
  paid_at: string | null;
}

export interface AdmissionHistoryItem {
  id: number;
  lead_id: number;
  from_stage: string | null;
  to_stage: string;
  changed_by_name?: string;
  note: string | null;
  created_at: string;
}

export interface AIPromptTemplate {
  id: number;
  name: string;
  category: 'WhatsApp' | 'Call Script' | 'Objection Handling' | 'Lead Classification' | 'Profile Summary' | 'Next Action';
  system_prompt: string;
  user_prompt_template: string;
  is_default: number;
  updated_at: string;
}

export interface MessageTemplate {
  id: number;
  name: string;
  channel: 'WhatsApp' | 'Email';
  subject: string | null;
  body: string;
  category: string;
}

export interface NotificationItem {
  id: number;
  user_id: number | null;
  title: string;
  message: string;
  type: 'overdue' | 'assignment' | 'escalation' | 'admission' | 'system';
  is_read: number;
  link_tab: string | null;
  related_lead_id: number | null;
  created_at: string;
}

export interface AuditLogItem {
  id: number;
  user_id: number | null;
  user_name: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  details: string;
  created_at: string;
}

export interface NotificationSettings {
  id: number;
  overdue_alert_hours: number;
  auto_escalate_hours: number;
  whatsapp_enabled: number;
  email_enabled: number;
  daily_digest_enabled: number;
  whatsapp_business_number: string;
  smtp_sender_email: string;
}

export interface DashboardAnalytics {
  summary: {
    total_enquiries: number;
    new_leads: number;
    active_leads: number;
    admitted: number;
    lost: number;
    conversion_rate: number;
    pending_followups: number;
    overdue_followups: number;
    sample_count: number;
    real_count: number;
    revenue_collected: number;
  };
  funnel: Array<{ stage: string; count: number; percentage: number }>;
  daily_trend: Array<{ date: string; enquiries: number; admissions: number }>;
  monthly_trend: Array<{ month: string; enquiries: number; admissions: number }>;
  source_breakdown: Array<{ source: string; total: number; admitted: number; conversion_rate: number }>;
  course_breakdown: Array<{
    course: string;
    code: string;
    image_url: string | null;
    total: number;
    admitted: number;
    conversion_rate: number;
  }>;
  branch_breakdown: Array<{ branch: string; total: number; admitted: number; conversion_rate: number }>;
  lost_reasons: Array<{ reason: string; count: number }>;
  counsellor_performance: Counsellor[];
}

export type NavTab =
  | 'dashboard'
  | 'leads'
  | 'pipeline'
  | 'followups'
  | 'counsellors'
  | 'ai_assistant'
  | 'communications'
  | 'analytics'
  | 'admin';
