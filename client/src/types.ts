export type EntityCode = 'VCH' | 'SCL' | 'VNR' | 'ALP';
export type EntityFilter = 'ALL' | EntityCode;
export type Role = 'STAFF' | 'ADMIN' | 'GM' | 'SENIOR_MGMT' | 'FINANCE' | 'SYS_ADMIN';

export const ALL_ROLES: Role[] = ['STAFF', 'ADMIN', 'GM', 'SENIOR_MGMT', 'FINANCE', 'SYS_ADMIN'];

export interface Entity {
  id: number;
  code: EntityCode;
  name: string;
  accent_hex: string;
  scope_summary: string;
}

export type UserStatus = 'INVITED' | 'ACTIVE' | 'DISABLED';

export interface User {
  id: number;
  primary_email: string;
  aliases: string[];
  name: string;
  job_title: string;
  avatar_url: string | null;
  active: boolean;
  status?: UserStatus;
  invite_url?: string | null;
  invite_expires_at?: string | null;
  accepted_at?: string | null;
  entity_ids: number[];
  entity_codes: EntityCode[];
  roles: Role[];
  last_login_at: string | null;
}

export interface AllowedDomain {
  id: number;
  domain: string;
  entity_id: number | null;
  entity_code: EntityCode | null;
  active: boolean;
}

export type ProcurementStatus =
  | 'PENDING_QUOTE_SELECTION'
  | 'QUOTE_SELECTED'
  | 'PENDING_GM_APPROVAL'
  | 'RETURNED_FOR_EDIT'
  | 'WITH_FINANCE'
  | 'REJECTED'
  | 'PAID_CLOSED';

export interface VendorQuote {
  id: number;
  request_id: number;
  vendor_name: string;
  currency: 'GHS' | 'USD';
  amount: number;
  notes: string | null;
  file_name: string | null;
  mime_type: string | null;
  storage_path: string | null;
  has_file?: boolean;
}

export interface FinanceMemo {
  id: number;
  request_id: number;
  ref_code: string;
  beneficiary_name: string | null;
  payment_details: string;
  memo_body: string;
  approved_amount: number | null;
  currency: 'GHS' | 'USD' | null;
  fx_rate_to_ghs: number | null;
  gm_approver_name: string | null;
  gm_approved_at: string | null;
  gm_comment: string | null;
  is_locked: boolean;
  locked_pdf_path: string | null;
  finance_paid_by_name: string | null;
  finance_paid_at: string | null;
  payment_reference: string | null;
  receipt_file_name: string | null;
  has_receipt?: boolean;
  contract_file_name?: string | null;
  contract_uploaded_at?: string | null;
  has_contract?: boolean;
}

export interface AuditLog {
  id: number;
  module: string;
  record_id: number;
  actor_name: string;
  action: string;
  is_exec_override: number;
  comment: string | null;
  created_at: string;
}

export type CostType = 'OVERHEAD' | 'PROJECT';

export interface MemoCategory {
  id: number;
  name: string;
  default_cost_type: CostType;
  sort_order: number;
}

export interface ProcurementRequest {
  id: number;
  entity_id: number | null;
  entity_code: EntityCode | null;
  entity_name: string | null;
  accent_hex: string | null;
  is_shared_split: boolean;
  splits: { entity_id: number; code: EntityCode; name: string; percentage: number; accent_hex: string }[];
  requester_id: number;
  requester_name: string;
  requester_title: string | null;
  requester_avatar: string | null;
  title: string;
  justification: string | null;
  sole_source_flag: boolean;
  sole_source_reason: string | null;
  requires_contract?: boolean;
  cost_type?: CostType | null;
  category_id?: number | null;
  category_name?: string | null;
  status: ProcurementStatus;
  priority?: 'STANDARD' | 'URGENT' | 'SCHEDULED';
  due_date?: string | null;
  stage_entered_at?: string | null;
  stage_due_at?: string | null;
  selected_quote_id: number | null;
  exec_approver_name: string | null;
  exec_decided_at: string | null;
  exec_comment: string | null;
  drive_folder_id?: string | null;
  drive_folder_url?: string | null;
  created_at: string;
  quotes: VendorQuote[];
  memo: FinanceMemo | null;
  audit: AuditLog[];
}

export type LeaveType =
  | 'ANNUAL'
  | 'SICK'
  | 'CASUAL'
  | 'BEREAVEMENT'
  | 'MATERNITY_PATERNITY'
  | 'STUDY'
  | 'UNPAID';

export type LeaveStatus = 'PENDING_ADMIN' | 'PENDING_EXEC' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface LeaveRequest {
  id: number;
  ref_code: string;
  user_id: number;
  employee_name: string;
  employee_title: string | null;
  employee_avatar: string | null;
  entity_id: number;
  entity_code: EntityCode;
  entity_name: string;
  accent_hex: string;
  leave_type: LeaveType;
  start_date: string;
  end_date: string;
  working_days: number;
  day_part?: 'FULL' | 'HALF_AM' | 'HALF_PM';
  reason: string;
  handover_user_id: number | null;
  handover_name: string | null;
  handover_notes: string | null;
  status: LeaveStatus;
  admin_approver_name: string | null;
  admin_decided_at: string | null;
  admin_comment: string | null;
  exec_approver_name: string | null;
  exec_decided_at: string | null;
  exec_comment: string | null;
  recalled_at?: string | null;
  recall_reason?: string | null;
  attachment_name: string | null;
  has_attachment: boolean;
  has_approval_pdf?: boolean;
  drive_folder_url: string | null;
  drive_file_url: string | null;
  approval_pdf_drive_url?: string | null;
  gcal_event_url?: string | null;
  stage_due_at: string | null;
  created_at: string;
}

export interface LeaveBalance {
  year: number;
  annual_days: number;
  carry_over_days: number;
  total_entitled: number;
  used_annual: number;
  pending_annual: number;
  remaining_annual: number;
  used_sick: number;
  used_other: number;
}

export interface PublicHoliday {
  id: number;
  holiday_date: string;
  name: string;
  year: number;
}

export interface LeaveEntitlementRow {
  user_id: number;
  name: string;
  email: string;
  annual_days: number;
  carry_over_days: number;
  used_annual: number;
  remaining_annual: number;
  notes: string | null;
}
