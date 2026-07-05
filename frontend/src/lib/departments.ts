import { apiFetch } from './api-client';

export interface DepartmentSummary {
  departmentId: string;
  name: string;
  status: 'ACTIVE' | 'ARCHIVED';
  isSystem: boolean;
  documentCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateDepartmentInput {
  departmentId: string;
  name: string;
}

export interface UpdateDepartmentInput {
  name: string;
}

interface ListDepartmentsResponse {
  items: DepartmentSummary[];
}

interface DepartmentItemResponse {
  item: DepartmentSummary;
}

export async function listDepartments(): Promise<DepartmentSummary[]> {
  const response = await apiFetch<ListDepartmentsResponse>('/departments');
  return response.items;
}

export async function createDepartment(input: CreateDepartmentInput): Promise<DepartmentSummary> {
  const response = await apiFetch<DepartmentItemResponse>('/admin/departments', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return response.item;
}

export async function updateDepartment(
  departmentId: string,
  input: UpdateDepartmentInput,
): Promise<DepartmentSummary> {
  const response = await apiFetch<DepartmentItemResponse>(
    `/admin/departments/${encodeURIComponent(departmentId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    },
  );
  return response.item;
}

export async function archiveDepartment(departmentId: string): Promise<DepartmentSummary> {
  const response = await apiFetch<DepartmentItemResponse>(
    `/admin/departments/${encodeURIComponent(departmentId)}`,
    { method: 'DELETE' },
  );
  return response.item;
}
