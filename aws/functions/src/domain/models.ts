export const userRoles = ['EMPLOYEE', 'DEPARTMENT_ADMIN', 'SYSTEM_ADMIN'] as const;

export type UserRole = (typeof userRoles)[number];

export interface CurrentUser {
  userId: string;
  email: string;
  displayName: string;
  departmentId: string;
  roles: UserRole[];
}

export interface AdminUserSummary {
  id: string;
  name: string;
  email: string;
  departmentId: string;
  roles: UserRole[];
  status: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ListAdminUsersResponse {
  items: AdminUserSummary[];
}

export interface CreateAdminUserRequest {
  email: string;
  name: string;
  departmentId: string;
  role: UserRole;
  password: string;
}

export interface CreateAdminUserResponse {
  item: AdminUserSummary;
}

export interface UpdateAdminUserRequest {
  email: string;
  departmentId: string;
  role: UserRole;
}

export interface UpdateAdminUserResponse {
  item: AdminUserSummary;
}

export const adminUserActions = ['DISABLE', 'ENABLE', 'RESET_PASSWORD'] as const;

export type AdminUserAction = (typeof adminUserActions)[number];

export interface AdminUserActionRequest {
  email: string;
  action: AdminUserAction;
  password?: string;
}

export interface AdminUserActionResponse {
  item: AdminUserSummary;
}

export const adminAuditActions = [
  'ADMIN_USER_CREATED',
  'ADMIN_USER_UPDATED',
  'ADMIN_USER_DISABLED',
  'ADMIN_USER_ENABLED',
  'ADMIN_USER_PASSWORD_RESET',
  'DEPARTMENT_CREATED',
  'DEPARTMENT_UPDATED',
  'DEPARTMENT_ARCHIVED',
] as const;

export type AdminAuditAction = (typeof adminAuditActions)[number];

export interface AdminAuditEvent {
  eventId: string;
  action: AdminAuditAction;
  actorId: string;
  actorEmail?: string;
  targetEmail: string;
  targetDepartmentId?: string;
  targetRoles?: UserRole[];
  outcome: AuditOutcome;
  occurredAt: string;
  requestId?: string;
}

export interface ListAdminAuditEventsResponse {
  items: AdminAuditEvent[];
  nextCursor?: string;
}

export interface DepartmentSummary {
  departmentId: string;
  name: string;
  status: 'ACTIVE' | 'ARCHIVED';
  isSystem: boolean;
  documentCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ListDepartmentsResponse {
  items: DepartmentSummary[];
}

export interface CreateDepartmentRequest {
  departmentId: string;
  name: string;
}

export interface UpdateDepartmentRequest {
  name: string;
}

export interface DepartmentResponse {
  item: DepartmentSummary;
}

export const documentClassifications = [
  'PUBLIC',
  'INTERNAL',
  'CONFIDENTIAL',
  'RESTRICTED',
] as const;

export type DocumentClassification = (typeof documentClassifications)[number];

export const documentAccessScopes = ['DEPARTMENT', 'ALL_EMPLOYEES'] as const;

export type DocumentAccessScope = (typeof documentAccessScopes)[number];

export const departmentShareStatuses = ['PENDING', 'APPROVED', 'REJECTED'] as const;

export type DepartmentShareStatus = (typeof departmentShareStatuses)[number];

export const documentStatuses = [
  'UPLOAD_PENDING',
  'UPLOADED',
  'VALIDATING',
  'SCANNING',
  'READY',
  'INFECTED',
  'REJECTED',
  'FAILED',
] as const;

export type DocumentStatus = (typeof documentStatuses)[number];

export interface CreateUploadIntentRequest {
  title: string;
  departmentId: string;
  classification: DocumentClassification;
  accessScope: DocumentAccessScope;
  originalFileName: string;
  contentType: string;
  sizeBytes: number;
  checksumSha256: string;
  tags?: string[];
}

export interface UploadIntent {
  uploadIntentId: string;
  documentId: string;
  versionNumber: number;
  uploadUrl: string;
  expiresAt: string;
  uploadHeaders: Record<string, string>;
}

export interface DocumentSummary {
  documentId: string;
  title: string;
  originalFileName: string;
  contentType: string;
  classification: DocumentClassification;
  departmentId: string;
  ownerId: string;
  ownerEmail: string;
  accessScope: DocumentAccessScope;
  sizeBytes: number;
  currentVersion: number;
  status: DocumentStatus;
  statusReason?: string;
  updatedAt: string;
}

export interface DocumentDetail extends DocumentSummary {
  createdAt: string;
}

export interface DownloadIntent {
  downloadUrl: string;
  expiresAt: string;
  fileName: string;
}

export interface DocumentAuditEvent {
  eventId: string;
  action: AuditAction;
  actorType: AuditActorType;
  actorId: string;
  source: AuditSource;
  outcome: AuditOutcome;
  occurredAt: string;
  versionNumber: number;
  reason?: string;
  details?: Record<string, string | number | boolean>;
}

export interface ListDocumentAuditEventsResponse {
  items: DocumentAuditEvent[];
}

export interface DocumentPrincipal {
  userId: string;
  departmentId: string;
  roles: UserRole[];
  email?: string;
}

export interface ListDocumentsResponse {
  items: DocumentSummary[];
}

export const auditActions = [
  'UPLOAD_INTENT_CREATED',
  'UPLOAD_VALIDATED',
  'MALWARE_SCAN_STARTED',
  'DOCUMENT_READY',
  'DOCUMENT_REJECTED',
  'MALWARE_DETECTED',
  'PROCESSING_FAILED',
  'MESSAGE_DEAD_LETTERED',
  'DOCUMENT_DOWNLOAD_REQUESTED',
  'DOCUMENT_SHARE_REQUESTED',
  'DOCUMENT_SHARE_GRANTED',
  'DOCUMENT_SHARE_APPROVED',
  'DOCUMENT_SHARE_REJECTED',
  'DOCUMENT_SHARE_REVOKED',
] as const;

export type AuditAction = (typeof auditActions)[number];
export type AuditActorType = 'USER' | 'SYSTEM';
export type AuditSource = 'API' | 'UPLOAD_PROCESSOR' | 'DLQ_PROCESSOR';
export type AuditOutcome = 'SUCCESS' | 'REJECTED' | 'FAILED';

export const analyticsEventTypes = [
  'DOCUMENT_UPLOAD_INTENT_CREATED',
  'DOCUMENT_READY',
  'DOCUMENT_REJECTED',
  'DOCUMENT_DOWNLOAD_REQUESTED',
  'DOCUMENT_SHARE_REQUESTED',
  'DOCUMENT_SHARE_GRANTED',
  'DOCUMENT_SHARE_APPROVED',
  'DOCUMENT_SHARE_REJECTED',
  'DOCUMENT_SHARE_REVOKED',
] as const;

export type AnalyticsEventType = (typeof analyticsEventTypes)[number];

export interface AnalyticsMetricSet {
  uploadIntentCreated: number;
  ready: number;
  rejected: number;
  downloadRequested: number;
  shareRequested: number;
  shareGranted: number;
  shareApproved: number;
  shareRejected: number;
  shareRevoked: number;
}

export interface AnalyticsSummaryBucket extends AnalyticsMetricSet {
  key: string;
  label: string;
}

export interface AnalyticsActorBucket extends AnalyticsSummaryBucket {
  actorId: string;
  email?: string;
  departmentId?: string;
}

export interface AnalyticsStorageBucket {
  key: string;
  label: string;
  documentCount: number;
  sizeBytes: number;
  readyCount: number;
  readySizeBytes: number;
  rejectedCount: number;
  rejectedSizeBytes: number;
}

export interface AnalyticsStorageSummary {
  documentCount: number;
  sizeBytes: number;
  readyCount: number;
  readySizeBytes: number;
  rejectedCount: number;
  rejectedSizeBytes: number;
  byDepartment: AnalyticsStorageBucket[];
  byClassification: AnalyticsStorageBucket[];
  byFileType: AnalyticsStorageBucket[];
}

export type AnalyticsReconciliationStatus = 'STABLE' | 'NEEDS_REVIEW';

export interface AnalyticsReconciliationCheck {
  key: string;
  label: string;
  analyticsValue: number;
  metadataValue: number;
  delta: number;
  status: AnalyticsReconciliationStatus;
}

export interface AnalyticsReconciliationSummary {
  status: AnalyticsReconciliationStatus;
  checkedAt: string;
  checks: AnalyticsReconciliationCheck[];
}

export interface AnalyticsSummaryResponse {
  range: {
    days: number;
    from: string;
    to: string;
  };
  totals: AnalyticsMetricSet;
  byDay: AnalyticsSummaryBucket[];
  byDepartment: AnalyticsSummaryBucket[];
  byClassification: AnalyticsSummaryBucket[];
  byActor: AnalyticsActorBucket[];
  storage: AnalyticsStorageSummary;
  reconciliation: AnalyticsReconciliationSummary;
}

export interface AnalyticsEventDetail {
  eventId: string;
  eventType: AnalyticsEventType;
  occurredAt: string;
  date: string;
  outcome: AuditOutcome;
  actorId?: string;
  actorEmail?: string;
  actorDepartmentId?: string;
  actorRoles?: UserRole[];
  documentId?: string;
  documentDepartmentId?: string;
  classification?: DocumentClassification;
  fileType?: string;
  sizeBytes?: number;
  status?: DocumentStatus | string;
  reason?: string;
}

export interface AnalyticsEventsResponse {
  range: {
    days: number;
    from: string;
    to: string;
  };
  items: AnalyticsEventDetail[];
}
