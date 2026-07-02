import { beforeEach, describe, expect, it, vi } from 'vitest';

const { apiFetch } = vi.hoisted(() => ({ apiFetch: vi.fn() }));

vi.mock('./api-client', () => ({ apiFetch }));

const { getAnalyticsSummary } = await import('./analytics');

describe('analytics client', () => {
  beforeEach(() => apiFetch.mockReset());

  it('lấy số liệu phân tích theo số ngày', async () => {
    apiFetch.mockResolvedValue({ totals: {}, byDay: [] });

    await getAnalyticsSummary({ days: 14, departmentId: 'TECH', classification: 'INTERNAL' });

    expect(apiFetch).toHaveBeenCalledWith(
      '/analytics/summary?days=14&departmentId=TECH&classification=INTERNAL',
    );
  });
});
