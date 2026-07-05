import {
  PutItemCommand,
  ScanCommand,
  UpdateItemCommand,
  type DynamoDBClient,
} from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import type { DocumentPrincipal } from '../src/domain/models.js';
import {
  DepartmentConflictError,
  DepartmentForbiddenError,
  archiveDepartment,
  createDepartment,
  listDepartments,
} from '../src/services/departments.js';

const adminPrincipal: DocumentPrincipal = {
  userId: 'admin-1',
  email: 'admin@example.com',
  departmentId: 'TECH',
  roles: ['SYSTEM_ADMIN'],
};

const employeePrincipal: DocumentPrincipal = {
  userId: 'user-1',
  email: 'user@example.com',
  departmentId: 'HR',
  roles: ['EMPLOYEE'],
};

const depsBase = {
  tableName: 'dms-test',
  now: () => new Date('2026-07-04T08:00:00.000Z'),
};

describe('departments service', () => {
  it('liệt kê phòng ban hệ thống, phòng ban tự tạo và số tài liệu theo quyền', async () => {
    const send = vi.fn(async (command) => {
      if (command instanceof ScanCommand && command.input.ProjectionExpression) {
        return {
          Items: [
            marshall({
              entityType: 'Document',
              departmentId: 'HR',
              ownerId: 'user-1',
              accessScope: 'DEPARTMENT',
            }),
            marshall({
              entityType: 'Document',
              departmentId: 'FIN',
              ownerId: 'another-user',
              accessScope: 'ALL_EMPLOYEES',
            }),
            marshall({
              entityType: 'Document',
              departmentId: 'TECH',
              ownerId: 'another-user',
              accessScope: 'DEPARTMENT',
            }),
          ],
        };
      }
      if (command instanceof ScanCommand) {
        return {
          Items: [
            marshall({
              entityType: 'Department',
              departmentId: 'FIN',
              name: 'Tài chính',
              status: 'ACTIVE',
              isSystem: false,
              createdAt: '2026-07-04T08:00:00.000Z',
              updatedAt: '2026-07-04T08:00:00.000Z',
            }),
          ],
        };
      }
      throw new Error(`Unexpected command ${command.constructor.name}`);
    });

    const result = await listDepartments(employeePrincipal, {
      ...depsBase,
      dynamodb: { send } as unknown as Pick<DynamoDBClient, 'send'>,
    });

    expect(result.map((department) => department.departmentId)).toEqual([
      'HR',
      'TECH',
      'SA',
      'FIN',
    ]);
    expect(result.find((department) => department.departmentId === 'HR')).toMatchObject({
      documentCount: 1,
    });
    expect(result.find((department) => department.departmentId === 'TECH')).toMatchObject({
      documentCount: 0,
    });
    expect(result.find((department) => department.departmentId === 'FIN')).toMatchObject({
      documentCount: 1,
    });
  });

  it('tạo phòng ban tự tạo cho System Admin', async () => {
    const send = vi.fn(async (command) => {
      if (command instanceof ScanCommand) return { Items: [] };
      if (command instanceof PutItemCommand) return {};
      throw new Error(`Unexpected command ${command.constructor.name}`);
    });

    const result = await createDepartment(
      adminPrincipal,
      { departmentId: ' fin ', name: ' Tài chính ' },
      {
        ...depsBase,
        dynamodb: { send } as unknown as Pick<DynamoDBClient, 'send'>,
      },
    );

    expect(result).toMatchObject({
      departmentId: 'FIN',
      name: 'Tài chính',
      status: 'ACTIVE',
      isSystem: false,
      documentCount: 0,
    });
    const command = send.mock.calls.find(([item]) => item instanceof PutItemCommand)?.[0] as PutItemCommand;
    expect(unmarshall(command.input.Item ?? {})).toMatchObject({
      pk: 'DEPT#FIN',
      sk: 'META',
      entityType: 'Department',
      departmentId: 'FIN',
      name: 'Tài chính',
      createdBy: 'admin-1',
    });
  });

  it('từ chối nhân viên thường tạo phòng ban', async () => {
    await expect(
      createDepartment(
        employeePrincipal,
        { departmentId: 'FIN', name: 'Tài chính' },
        {
          ...depsBase,
          dynamodb: { send: vi.fn() } as unknown as Pick<DynamoDBClient, 'send'>,
        },
      ),
    ).rejects.toBeInstanceOf(DepartmentForbiddenError);
  });

  it('không xóa phòng ban tự tạo đang có tài liệu', async () => {
    const send = vi.fn(async (command) => {
      if (command instanceof ScanCommand && command.input.ProjectionExpression) {
        return {
          Items: [
            marshall({
              entityType: 'Document',
              departmentId: 'FIN',
              ownerId: 'owner-1',
              accessScope: 'DEPARTMENT',
            }),
          ],
        };
      }
      if (command instanceof ScanCommand) {
        return {
          Items: [
            marshall({
              entityType: 'Department',
              departmentId: 'FIN',
              name: 'Tài chính',
              status: 'ACTIVE',
              isSystem: false,
              createdAt: '2026-07-04T08:00:00.000Z',
              updatedAt: '2026-07-04T08:00:00.000Z',
            }),
          ],
        };
      }
      if (command instanceof UpdateItemCommand) return {};
      throw new Error(`Unexpected command ${command.constructor.name}`);
    });

    await expect(
      archiveDepartment(adminPrincipal, 'FIN', {
        ...depsBase,
        dynamodb: { send } as unknown as Pick<DynamoDBClient, 'send'>,
      }),
    ).rejects.toBeInstanceOf(DepartmentConflictError);
    expect(send.mock.calls.some(([command]) => command instanceof UpdateItemCommand)).toBe(false);
  });

  it('khÃ´i phá»¥c phÃ²ng ban Ä‘Ã£ xÃ³a má»m khi táº¡o láº¡i cÃ¹ng mÃ£', async () => {
    const send = vi.fn(async (command) => {
      if (command instanceof ScanCommand) {
        return {
          Items: [
            marshall({
              entityType: 'Department',
              departmentId: 'FIN',
              name: 'TÃ i chÃ­nh cÅ©',
              status: 'ARCHIVED',
              isSystem: false,
              createdAt: '2026-07-01T08:00:00.000Z',
              updatedAt: '2026-07-02T08:00:00.000Z',
            }),
          ],
        };
      }
      if (command instanceof UpdateItemCommand) return {};
      throw new Error(`Unexpected command ${command.constructor.name}`);
    });

    const result = await createDepartment(
      adminPrincipal,
      { departmentId: 'FIN', name: 'TÃ i chÃ­nh' },
      {
        ...depsBase,
        dynamodb: { send } as unknown as Pick<DynamoDBClient, 'send'>,
      },
    );

    expect(result).toMatchObject({
      departmentId: 'FIN',
      name: 'TÃ i chÃ­nh',
      status: 'ACTIVE',
      isSystem: false,
      documentCount: 0,
      createdAt: '2026-07-01T08:00:00.000Z',
      updatedAt: '2026-07-04T08:00:00.000Z',
    });
    expect(send.mock.calls.some(([command]) => command instanceof PutItemCommand)).toBe(false);
    const updateCommand = send.mock.calls.find(([command]) => command instanceof UpdateItemCommand)?.[0] as
      | UpdateItemCommand
      | undefined;
    expect(updateCommand).toBeDefined();
    expect(updateCommand?.input.Key).toEqual(marshall({ pk: 'DEPT#FIN', sk: 'META' }));
  });
});
