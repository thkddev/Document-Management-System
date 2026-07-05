import {
  PutItemCommand,
  ScanCommand,
  UpdateItemCommand,
  type AttributeValue,
  type DynamoDBClient,
} from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import type {
  CreateDepartmentRequest,
  DepartmentSummary,
  DocumentPrincipal,
  UpdateDepartmentRequest,
} from '../domain/models.js';

export const systemDepartments: ReadonlyArray<Pick<DepartmentSummary, 'departmentId' | 'name'>> = [
  { departmentId: 'HR', name: 'Nhân sự' },
  { departmentId: 'TECH', name: 'Kỹ thuật' },
  { departmentId: 'SA', name: 'Kinh doanh' },
];

const MAX_DEPARTMENTS = 100;
const DEFAULT_TIMESTAMP = '1970-01-01T00:00:00.000Z';

export interface DepartmentDeps {
  dynamodb: Pick<DynamoDBClient, 'send'>;
  tableName: string;
  now?: () => Date;
}

export interface DepartmentValidationIssue {
  field: string;
  message: string;
}

export class DepartmentForbiddenError extends Error {
  constructor() {
    super('Tài khoản không có quyền quản trị phòng ban.');
    this.name = 'DepartmentForbiddenError';
  }
}

export class DepartmentNotFoundError extends Error {
  constructor(departmentId: string) {
    super(`Không tìm thấy phòng ban ${departmentId}.`);
    this.name = 'DepartmentNotFoundError';
  }
}

export class DepartmentConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DepartmentConflictError';
  }
}

export class DepartmentValidationError extends Error {
  constructor(public readonly issues: DepartmentValidationIssue[]) {
    super('Thông tin phòng ban không hợp lệ.');
    this.name = 'DepartmentValidationError';
  }
}

export function canManageDepartments(principal: DocumentPrincipal): boolean {
  return principal.roles.includes('SYSTEM_ADMIN');
}

export async function listDepartments(
  principal: DocumentPrincipal,
  deps: DepartmentDeps,
): Promise<DepartmentSummary[]> {
  const [storedDepartments, documentCounts] = await Promise.all([
    scanDepartmentRecords(deps),
    scanDocumentCounts(principal, deps),
  ]);
  const storedById = new Map(storedDepartments.map((department) => [department.departmentId, department]));
  const departments: DepartmentSummary[] = systemDepartments.map((department) => {
    const stored = storedById.get(department.departmentId);
    return {
      departmentId: department.departmentId,
      name: stored?.name ?? department.name,
      status: stored?.status ?? 'ACTIVE',
      isSystem: true,
      documentCount: documentCounts.get(department.departmentId) ?? 0,
      createdAt: stored?.createdAt ?? DEFAULT_TIMESTAMP,
      updatedAt: stored?.updatedAt ?? DEFAULT_TIMESTAMP,
    };
  });

  for (const stored of storedDepartments) {
    if (systemDepartments.some((department) => department.departmentId === stored.departmentId)) {
      continue;
    }
    if (stored.status !== 'ACTIVE') continue;
    departments.push({
      ...stored,
      documentCount: documentCounts.get(stored.departmentId) ?? 0,
    });
  }

  return departments
    .filter((department) => department.status === 'ACTIVE')
    .sort((left, right) => {
      const systemOrderLeft = systemDepartments.findIndex((item) => item.departmentId === left.departmentId);
      const systemOrderRight = systemDepartments.findIndex((item) => item.departmentId === right.departmentId);
      if (systemOrderLeft !== -1 || systemOrderRight !== -1) {
        return (systemOrderLeft === -1 ? 99 : systemOrderLeft) - (systemOrderRight === -1 ? 99 : systemOrderRight);
      }
      return left.name.localeCompare(right.name, 'vi');
    })
    .slice(0, MAX_DEPARTMENTS);
}

export async function createDepartment(
  principal: DocumentPrincipal,
  request: CreateDepartmentRequest,
  deps: DepartmentDeps,
): Promise<DepartmentSummary> {
  if (!canManageDepartments(principal)) {
    throw new DepartmentForbiddenError();
  }
  const normalized = normalizeCreateDepartmentRequest(request);
  if (systemDepartments.some((department) => department.departmentId === normalized.departmentId)) {
    throw new DepartmentConflictError('Mã phòng ban này đã tồn tại.');
  }

  const now = (deps.now?.() ?? new Date()).toISOString();
  const existing = (await scanDepartmentRecords(deps)).find(
    (department) => department.departmentId === normalized.departmentId,
  );
  if (existing?.status === 'ACTIVE') {
    throw new DepartmentConflictError('MÃ£ phÃ²ng ban nÃ y Ä‘Ã£ tá»“n táº¡i.');
  }
  if (existing?.status === 'ARCHIVED') {
    await deps.dynamodb.send(
      new UpdateItemCommand({
        TableName: deps.tableName,
        Key: marshall({ pk: `DEPT#${normalized.departmentId}`, sk: 'META' }),
        UpdateExpression:
          'SET #name = :name, #status = :status, isSystem = :isSystem, updatedAt = :updatedAt, updatedBy = :updatedBy',
        ConditionExpression: 'entityType = :type',
        ExpressionAttributeNames: {
          '#name': 'name',
          '#status': 'status',
        },
        ExpressionAttributeValues: marshall({
          ':type': 'Department',
          ':name': normalized.name,
          ':status': 'ACTIVE',
          ':isSystem': false,
          ':updatedAt': now,
          ':updatedBy': principal.userId,
        }),
      }),
    );

    return {
      departmentId: normalized.departmentId,
      name: normalized.name,
      status: 'ACTIVE',
      isSystem: false,
      documentCount: 0,
      createdAt: existing.createdAt,
      updatedAt: now,
    };
  }

  const item = {
    pk: `DEPT#${normalized.departmentId}`,
    sk: 'META',
    entityType: 'Department',
    schemaVersion: 1,
    departmentId: normalized.departmentId,
    name: normalized.name,
    status: 'ACTIVE',
    isSystem: false,
    createdAt: now,
    updatedAt: now,
    createdBy: principal.userId,
    updatedBy: principal.userId,
  };

  try {
    await deps.dynamodb.send(
      new PutItemCommand({
        TableName: deps.tableName,
        Item: marshall(item),
        ConditionExpression: 'attribute_not_exists(pk) AND attribute_not_exists(sk)',
      }),
    );
  } catch (err) {
    if (err instanceof Error && err.name === 'ConditionalCheckFailedException') {
      throw new DepartmentConflictError('Mã phòng ban này đã tồn tại.');
    }
    throw err;
  }

  return {
    departmentId: normalized.departmentId,
    name: normalized.name,
    status: 'ACTIVE',
    isSystem: false,
    documentCount: 0,
    createdAt: now,
    updatedAt: now,
  };
}

export async function updateDepartment(
  principal: DocumentPrincipal,
  departmentIdInput: string,
  request: UpdateDepartmentRequest,
  deps: DepartmentDeps,
): Promise<DepartmentSummary> {
  if (!canManageDepartments(principal)) {
    throw new DepartmentForbiddenError();
  }
  const departmentId = normalizeDepartmentId(departmentIdInput);
  const name = normalizeDepartmentName(request.name);
  const now = (deps.now?.() ?? new Date()).toISOString();
  const isSystem = systemDepartments.some((department) => department.departmentId === departmentId);

  if (!isSystem) {
    const existing = (await scanDepartmentRecords(deps)).find(
      (department) => department.departmentId === departmentId && department.status === 'ACTIVE',
    );
    if (!existing) throw new DepartmentNotFoundError(departmentId);
  }

  await deps.dynamodb.send(
    new UpdateItemCommand({
      TableName: deps.tableName,
      Key: marshall({ pk: `DEPT#${departmentId}`, sk: 'META' }),
      UpdateExpression:
        'SET entityType = :type, schemaVersion = :version, departmentId = :departmentId, #name = :name, #status = :status, isSystem = :isSystem, updatedAt = :updatedAt, updatedBy = :updatedBy, createdAt = if_not_exists(createdAt, :createdAt)',
      ExpressionAttributeNames: {
        '#name': 'name',
        '#status': 'status',
      },
      ExpressionAttributeValues: marshall({
        ':type': 'Department',
        ':version': 1,
        ':departmentId': departmentId,
        ':name': name,
        ':status': 'ACTIVE',
        ':isSystem': isSystem,
        ':updatedAt': now,
        ':updatedBy': principal.userId,
        ':createdAt': now,
      }),
    }),
  );

  const counts = await scanDocumentCounts(principal, deps);
  return {
    departmentId,
    name,
    status: 'ACTIVE',
    isSystem,
    documentCount: counts.get(departmentId) ?? 0,
    createdAt: now,
    updatedAt: now,
  };
}

export async function archiveDepartment(
  principal: DocumentPrincipal,
  departmentIdInput: string,
  deps: DepartmentDeps,
): Promise<DepartmentSummary> {
  if (!canManageDepartments(principal)) {
    throw new DepartmentForbiddenError();
  }
  const departmentId = normalizeDepartmentId(departmentIdInput);
  if (systemDepartments.some((department) => department.departmentId === departmentId)) {
    throw new DepartmentValidationError([
      { field: 'departmentId', message: 'Không thể xóa phòng ban mặc định.' },
    ]);
  }

  const departments = await scanDepartmentRecords(deps);
  const existing = departments.find(
    (department) => department.departmentId === departmentId && department.status === 'ACTIVE',
  );
  if (!existing) throw new DepartmentNotFoundError(departmentId);

  const documentCounts = await scanDocumentCounts(principal, deps);
  if ((documentCounts.get(departmentId) ?? 0) > 0) {
    throw new DepartmentConflictError('Không thể xóa phòng ban đang có tài liệu.');
  }

  const now = (deps.now?.() ?? new Date()).toISOString();
  await deps.dynamodb.send(
    new UpdateItemCommand({
      TableName: deps.tableName,
      Key: marshall({ pk: `DEPT#${departmentId}`, sk: 'META' }),
      UpdateExpression: 'SET #status = :status, updatedAt = :updatedAt, updatedBy = :updatedBy',
      ConditionExpression: 'entityType = :type',
      ExpressionAttributeNames: {
        '#status': 'status',
      },
      ExpressionAttributeValues: marshall({
        ':type': 'Department',
        ':status': 'ARCHIVED',
        ':updatedAt': now,
        ':updatedBy': principal.userId,
      }),
    }),
  );

  return {
    ...existing,
    status: 'ARCHIVED',
    updatedAt: now,
    documentCount: 0,
  };
}

async function scanDepartmentRecords(deps: DepartmentDeps): Promise<DepartmentSummary[]> {
  const items: DepartmentSummary[] = [];
  let exclusiveStartKey: Record<string, AttributeValue> | undefined;
  do {
    const response = await deps.dynamodb.send(
      new ScanCommand({
        TableName: deps.tableName,
        FilterExpression: 'entityType = :type',
        ExpressionAttributeValues: marshall({ ':type': 'Department' }),
        ExclusiveStartKey: exclusiveStartKey,
        Limit: 50,
      }),
    );
    for (const item of response.Items ?? []) {
      const parsed = parseDepartmentRecord(unmarshall(item));
      if (parsed) items.push(parsed);
    }
    exclusiveStartKey = response.LastEvaluatedKey;
  } while (exclusiveStartKey && items.length < MAX_DEPARTMENTS);
  return items;
}

async function scanDocumentCounts(
  principal: DocumentPrincipal,
  deps: DepartmentDeps,
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  let exclusiveStartKey: Record<string, AttributeValue> | undefined;
  do {
    const response = await deps.dynamodb.send(
      new ScanCommand({
        TableName: deps.tableName,
        FilterExpression: 'entityType = :type',
        ProjectionExpression: 'departmentId, ownerId, accessScope',
        ExpressionAttributeValues: marshall({ ':type': 'Document' }),
        ExclusiveStartKey: exclusiveStartKey,
        Limit: 100,
      }),
    );
    for (const item of response.Items ?? []) {
      const record = unmarshall(item);
      const departmentId = typeof record.departmentId === 'string' ? record.departmentId : '';
      if (!departmentId) continue;
      if (!principal.roles.includes('SYSTEM_ADMIN')) {
        const ownerId = typeof record.ownerId === 'string' ? record.ownerId : '';
        const accessScope = typeof record.accessScope === 'string' ? record.accessScope : 'DEPARTMENT';
        if (
          departmentId !== principal.departmentId &&
          ownerId !== principal.userId &&
          accessScope !== 'ALL_EMPLOYEES'
        ) {
          continue;
        }
      }
      counts.set(departmentId, (counts.get(departmentId) ?? 0) + 1);
    }
    exclusiveStartKey = response.LastEvaluatedKey;
  } while (exclusiveStartKey);
  return counts;
}

function parseDepartmentRecord(record: Record<string, unknown>): DepartmentSummary | null {
  const departmentId = typeof record.departmentId === 'string' ? record.departmentId : '';
  const name = typeof record.name === 'string' ? record.name : '';
  const status = record.status === 'ARCHIVED' ? 'ARCHIVED' : 'ACTIVE';
  if (!departmentId || !name) return null;
  return {
    departmentId,
    name,
    status,
    isSystem: Boolean(record.isSystem),
    documentCount: 0,
    createdAt: typeof record.createdAt === 'string' ? record.createdAt : DEFAULT_TIMESTAMP,
    updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : DEFAULT_TIMESTAMP,
  };
}

function normalizeCreateDepartmentRequest(request: CreateDepartmentRequest): CreateDepartmentRequest {
  return {
    departmentId: normalizeDepartmentId(request.departmentId),
    name: normalizeDepartmentName(request.name),
  };
}

function normalizeDepartmentId(value: unknown): string {
  const departmentId = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!/^[A-Z0-9_]{2,12}$/.test(departmentId)) {
    throw new DepartmentValidationError([
      { field: 'departmentId', message: 'Mã phòng ban cần 2-12 ký tự chữ hoa, số hoặc dấu gạch dưới.' },
    ]);
  }
  return departmentId;
}

function normalizeDepartmentName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : '';
  if (name.length < 2 || name.length > 80) {
    throw new DepartmentValidationError([
      { field: 'name', message: 'Tên phòng ban cần 2-80 ký tự.' },
    ]);
  }
  return name;
}
