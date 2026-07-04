import { beforeEach, describe, expect, it, vi } from 'vitest';

const { apiFetch } = vi.hoisted(() => ({ apiFetch: vi.fn() }));

vi.mock('./api-client', () => ({ apiFetch }));

const {
  createAdminUser,
  listAdminAuditEvents,
  listAdminUsers,
  runAdminUserAction,
  updateAdminUser,
} = await import('./admin-users');

describe('admin users client', () => {
  beforeEach(() => apiFetch.mockReset());

  it('lấy danh sách người dùng quản trị từ GET /admin/users', async () => {
    const items = [
      {
        id: 'user-1',
        name: 'Duy Admin',
        email: 'admin@example.com',
        departmentId: 'TECH',
        roles: ['SYSTEM_ADMIN', 'EMPLOYEE'],
        status: 'CONFIRMED',
        enabled: true,
        createdAt: '2026-06-30T04:36:48.000Z',
        updatedAt: '2026-06-30T04:36:48.000Z',
      },
    ];
    apiFetch.mockResolvedValue({ items });

    await expect(listAdminUsers()).resolves.toEqual(items);
    expect(apiFetch).toHaveBeenCalledWith('/admin/users');
  });

  it('tạo người dùng quản trị qua POST /admin/users', async () => {
    const item = {
      id: 'user-1',
      name: 'Test Employee',
      email: 'employee@example.com',
      departmentId: 'TECH',
      roles: ['EMPLOYEE'],
      status: 'CONFIRMED',
      enabled: true,
      createdAt: '2026-06-30T04:36:48.000Z',
      updatedAt: '2026-06-30T04:36:48.000Z',
    };
    apiFetch.mockResolvedValue({ item });

    const input = {
      email: 'employee@example.com',
      name: 'Test Employee',
      departmentId: 'TECH',
      role: 'EMPLOYEE' as const,
      password: 'ExamplePassw0rd!A',
    };

    await expect(createAdminUser(input)).resolves.toEqual(item);
    expect(apiFetch).toHaveBeenCalledWith('/admin/users', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  });

  it('cập nhật người dùng quản trị qua PATCH /admin/users', async () => {
    const item = {
      id: 'user-1',
      name: 'Test Employee',
      email: 'employee@example.com',
      departmentId: 'HR',
      roles: ['DEPARTMENT_ADMIN'],
      status: 'CONFIRMED',
      enabled: true,
      createdAt: '2026-06-30T04:36:48.000Z',
      updatedAt: '2026-06-30T05:36:48.000Z',
    };
    apiFetch.mockResolvedValue({ item });

    const input = {
      email: 'employee@example.com',
      departmentId: 'HR',
      role: 'DEPARTMENT_ADMIN' as const,
    };

    await expect(updateAdminUser(input)).resolves.toEqual(item);
    expect(apiFetch).toHaveBeenCalledWith('/admin/users', {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  });

  it('chạy thao tác tài khoản qua POST /admin/users/actions', async () => {
    const item = {
      id: 'user-1',
      name: 'Test Employee',
      email: 'employee@example.com',
      departmentId: 'TECH',
      roles: ['EMPLOYEE'],
      status: 'DISABLED',
      enabled: false,
      createdAt: '',
      updatedAt: '2026-06-30T05:36:48.000Z',
    };
    apiFetch.mockResolvedValue({ item });

    const input = { email: 'employee@example.com', action: 'DISABLE' as const };

    await expect(runAdminUserAction(input)).resolves.toEqual(item);
    expect(apiFetch).toHaveBeenCalledWith('/admin/users/actions', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  });

  it('fetches admin audit events with filters and cursor', async () => {
    const items = [
      {
        eventId: 'event-1',
        action: 'ADMIN_USER_CREATED',
        actorId: 'admin-1',
        actorEmail: 'admin@example.com',
        targetEmail: 'user@example.com',
        outcome: 'SUCCESS',
        occurredAt: '2026-07-01T05:00:00.000Z',
      },
    ];
    apiFetch.mockResolvedValue({ items, nextCursor: 'cursor-2' });

    await expect(
      listAdminAuditEvents({
        query: 'user@example.com',
        action: 'ADMIN_USER_CREATED',
        outcome: 'SUCCESS',
        limit: 10,
        cursor: 'cursor-1',
      }),
    ).resolves.toEqual({ items, nextCursor: 'cursor-2' });
    expect(apiFetch).toHaveBeenCalledWith(
      '/admin/users/audit-events?query=user%40example.com&action=ADMIN_USER_CREATED&outcome=SUCCESS&limit=10&cursor=cursor-1',
    );
  });
});
