import { apiFetch } from './api-client';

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

export interface AnalyticsSummary {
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

export type AnalyticsEventType =
  | 'DOCUMENT_UPLOAD_INTENT_CREATED'
  | 'DOCUMENT_READY'
  | 'DOCUMENT_REJECTED'
  | 'DOCUMENT_DOWNLOAD_REQUESTED'
  | 'DOCUMENT_SHARE_REQUESTED'
  | 'DOCUMENT_SHARE_GRANTED'
  | 'DOCUMENT_SHARE_APPROVED'
  | 'DOCUMENT_SHARE_REJECTED'
  | 'DOCUMENT_SHARE_REVOKED';

export interface AnalyticsEventDetail {
  eventId: string;
  eventType: AnalyticsEventType;
  occurredAt: string;
  date: string;
  outcome: 'SUCCESS' | 'REJECTED' | 'FAILED';
  actorId?: string;
  actorEmail?: string;
  actorDepartmentId?: string;
  actorRoles?: string[];
  documentId?: string;
  documentDepartmentId?: string;
  classification?: string;
  fileType?: string;
  sizeBytes?: number;
  status?: string;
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

type AnalyticsSummaryApiResponse = Omit<AnalyticsSummary, 'byActor' | 'storage' | 'reconciliation'> & {
  byActor?: AnalyticsActorBucket[];
  storage?: AnalyticsStorageSummary;
  reconciliation?: AnalyticsReconciliationSummary;
};

export interface AnalyticsSummaryFilters {
  days?: number;
  departmentId?: string;
  classification?: string;
}

export interface AnalyticsEventsFilters extends AnalyticsSummaryFilters {
  eventType?: AnalyticsEventType;
  date?: string;
  actorEmail?: string;
  limit?: number;
}

const emptyStorageSummary: AnalyticsStorageSummary = {
  documentCount: 0,
  sizeBytes: 0,
  readyCount: 0,
  readySizeBytes: 0,
  rejectedCount: 0,
  rejectedSizeBytes: 0,
  byDepartment: [],
  byClassification: [],
  byFileType: [],
};

const emptyReconciliationSummary: AnalyticsReconciliationSummary = {
  status: 'STABLE',
  checkedAt: '',
  checks: [],
};

export function getAnalyticsSummary(
  filters: AnalyticsSummaryFilters = {},
): Promise<AnalyticsSummary> {
  const params = new URLSearchParams({ days: String(filters.days ?? 7) });
  if (filters.departmentId) params.set('departmentId', filters.departmentId);
  if (filters.classification) params.set('classification', filters.classification);
  return apiFetch<AnalyticsSummaryApiResponse>(`/analytics/summary?${params.toString()}`).then(
    (summary) => ({
      ...summary,
      byActor: summary.byActor ?? [],
      storage: summary.storage ?? emptyStorageSummary,
      reconciliation: summary.reconciliation ?? emptyReconciliationSummary,
    }),
  );
}

export function getAnalyticsEvents(
  filters: AnalyticsEventsFilters = {},
): Promise<AnalyticsEventsResponse> {
  const params = new URLSearchParams({ days: String(filters.days ?? 7) });
  if (filters.departmentId) params.set('departmentId', filters.departmentId);
  if (filters.classification) params.set('classification', filters.classification);
  if (filters.eventType) params.set('eventType', filters.eventType);
  if (filters.date) params.set('date', filters.date);
  if (filters.actorEmail) params.set('actorEmail', filters.actorEmail);
  if (filters.limit) params.set('limit', String(filters.limit));
  return apiFetch<AnalyticsEventsResponse>(`/analytics/events?${params.toString()}`);
}
