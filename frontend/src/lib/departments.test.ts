import { beforeEach, describe, expect, it, vi } from 'vitest';

const { apiFetch } = vi.hoisted(() => ({ apiFetch: vi.fn() }));

vi.mock('./api-client', () => ({ apiFetch }));

const { archiveDepartment, createDepartment, listDepartments, updateDepartment } = await import(
  './departments'
);

const department = {
  departmentId: 'FIN',
  name: 'Tài chính',
  status: 'ACTIVE' as const,
  isSystem: false,
  documentCount: 0,
  createdAt: '2026-07-04T08:00:00.000Z',
  updatedAt: '2026-07-04T08:00:00.000Z',
};

describe('departments client', () => {
  beforeEach(() => apiFetch.mockReset());

  it('lấy danh mục phòng ban từ GET /departments', async () => {
    apiFetch.mockResolvedValue({ items: [department] });

    await expect(listDepartments()).resolves.toEqual([department]);
    expect(apiFetch).toHaveBeenCalledWith('/departments');
  });

  it('tạo phòng ban qua POST /admin/departments', async () => {
    const input = { departmentId: 'FIN', name: 'Tài chính' };
    apiFetch.mockResolvedValue({ item: department });

    await expect(createDepartment(input)).resolves.toEqual(department);
    expect(apiFetch).toHaveBeenCalledWith('/admin/departments', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  });

  it('cập nhật tên phòng ban qua PATCH /admin/departments/{departmentId}', async () => {
    const updated = { ...department, name: 'Tài chính kế toán' };
    apiFetch.mockResolvedValue({ item: updated });

    await expect(updateDepartment('FIN', { name: updated.name })).resolves.toEqual(updated);
    expect(apiFetch).toHaveBeenCalledWith('/admin/departments/FIN', {
      method: 'PATCH',
      body: JSON.stringify({ name: updated.name }),
    });
  });

  it('xóa mềm phòng ban qua DELETE /admin/departments/{departmentId}', async () => {
    const archived = { ...department, status: 'ARCHIVED' as const };
    apiFetch.mockResolvedValue({ item: archived });

    await expect(archiveDepartment('FIN')).resolves.toEqual(archived);
    expect(apiFetch).toHaveBeenCalledWith('/admin/departments/FIN', { method: 'DELETE' });
  });
});
