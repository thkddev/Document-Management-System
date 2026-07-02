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
}

export interface AnalyticsSummaryFilters {
  days?: number;
  departmentId?: string;
  classification?: string;
}

export function getAnalyticsSummary(filters: AnalyticsSummaryFilters = {}): Promise<AnalyticsSummary> {
  const params = new URLSearchParams({ days: String(filters.days ?? 7) });
  if (filters.departmentId) params.set('departmentId', filters.departmentId);
  if (filters.classification) params.set('classification', filters.classification);
  return apiFetch<AnalyticsSummary>(`/analytics/summary?${params.toString()}`);
}
