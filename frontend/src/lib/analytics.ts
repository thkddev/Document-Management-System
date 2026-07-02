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

export function getAnalyticsSummary(days = 7): Promise<AnalyticsSummary> {
  const params = new URLSearchParams({ days: String(days) });
  return apiFetch<AnalyticsSummary>(`/analytics/summary?${params.toString()}`);
}
