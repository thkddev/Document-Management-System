import { beforeEach, describe, expect, it, vi } from 'vitest';

const { apiFetch } = vi.hoisted(() => ({ apiFetch: vi.fn() }));

vi.mock('./api-client', () => ({ apiFetch }));

const { getAnalyticsEvents, getAnalyticsSummary } = await import('./analytics');

describe('analytics client', () => {
  beforeEach(() => apiFetch.mockReset());

  it('lấy số liệu phân tích theo số ngày', async () => {
    apiFetch.mockResolvedValue({ totals: {}, byDay: [] });

    await getAnalyticsSummary({ days: 14, departmentId: 'TECH', classification: 'INTERNAL' });

    expect(apiFetch).toHaveBeenCalledWith(
      '/analytics/summary?days=14&departmentId=TECH&classification=INTERNAL',
    );
  });

  it('bù dữ liệu rỗng khi backend cũ chưa trả trường mới', async () => {
    apiFetch.mockResolvedValue({
      range: { days: 7, from: '2026-07-01', to: '2026-07-07' },
      totals: {},
      byDay: [],
      byDepartment: [],
      byClassification: [],
    });

    await expect(getAnalyticsSummary()).resolves.toMatchObject({
      byActor: [],
      reconciliation: {
        status: 'STABLE',
        checkedAt: '',
        checks: [],
      },
      storage: {
        documentCount: 0,
        sizeBytes: 0,
        readyCount: 0,
        readySizeBytes: 0,
        rejectedCount: 0,
        rejectedSizeBytes: 0,
        byDepartment: [],
        byClassification: [],
        byFileType: [],
      },
    });
  });

  it('lấy event chi tiết theo bộ lọc drill-down', async () => {
    apiFetch.mockResolvedValue({
      range: { days: 7, from: '2026-07-01', to: '2026-07-07' },
      items: [],
    });

    await getAnalyticsEvents({
      days: 7,
      eventType: 'DOCUMENT_DOWNLOAD_REQUESTED',
      departmentId: 'TECH',
      classification: 'INTERNAL',
      date: '2026-07-02',
      actorEmail: 'admin@example.com',
      limit: 20,
    });

    expect(apiFetch).toHaveBeenCalledWith(
      '/analytics/events?days=7&departmentId=TECH&classification=INTERNAL&eventType=DOCUMENT_DOWNLOAD_REQUESTED&date=2026-07-02&actorEmail=admin%40example.com&limit=20',
    );
  });
});
