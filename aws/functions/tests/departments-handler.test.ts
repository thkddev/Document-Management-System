import type { APIGatewayProxyEvent } from 'aws-lambda';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  archiveDepartment,
  createDepartment,
  listDepartments,
  updateDepartment,
  writeAdminAuditEvent,
} = vi.hoisted(() => ({
  archiveDepartment: vi.fn(),
  createDepartment: vi.fn(),
  listDepartments: vi.fn(),
  updateDepartment: vi.fn(),
  writeAdminAuditEvent: vi.fn(),
}));

vi.mock('../src/services/departments.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  archiveDepartment,
  createDepartment,
  listDepartments,
  updateDepartment,
}));

vi.mock('../src/services/admin-audit.js', () => ({
  writeAdminAuditEvent,
}));

const { handler } = await import('../src/handlers/departments.js');
const { DepartmentConflictError, DepartmentValidationError } = await import(
  '../src/services/departments.js'
);

function createEvent(
  claims?: Record<string, unknown>,
  method = 'GET',
  resource = '/departments',
  body: string | null = null,
  pathParameters: Record<string, string> | null = null,
): APIGatewayProxyEvent {
  return {
    body,
    headers: {},
    httpMethod: method,
    isBase64Encoded: false,
    multiValueHeaders: {},
    multiValueQueryStringParameters: null,
    path: resource.replace('{departmentId}', pathParameters?.departmentId ?? ''),
    pathParameters,
    queryStringParameters: null,
    resource,
    stageVariables: null,
    requestContext: {
      accountId: '123456789012',
      apiId: 'api-id',
      authorizer: claims ? { claims } : undefined,
      protocol: 'HTTP/1.1',
      httpMethod: method,
      identity: {
        accessKey: null,
        accountId: null,
        apiKey: null,
        apiKeyId: null,
        caller: null,
        clientCert: null,
        cognitoAuthenticationProvider: null,
        cognitoAuthenticationType: null,
        cognitoIdentityId: null,
        cognitoIdentityPoolId: null,
        principalOrgId: null,
        sourceIp: '127.0.0.1',
        user: null,
        userAgent: 'vitest',
        userArn: null,
      },
      path: resource,
      requestId: 'request-123',
      requestTimeEpoch: 0,
      resourceId: 'resource-id',
      resourcePath: resource,
      stage: 'test',
    },
  };
}

const adminClaims = {
  sub: 'admin-1',
  email: 'admin@example.com',
  'custom:departmentId': 'TECH',
  'cognito:groups': 'SYSTEM_ADMIN',
};

const department = {
  departmentId: 'FIN',
  name: 'Tài chính',
  status: 'ACTIVE' as const,
  isSystem: false,
  documentCount: 0,
  createdAt: '2026-07-04T08:00:00.000Z',
  updatedAt: '2026-07-04T08:00:00.000Z',
};

describe('departments handler', () => {
  beforeEach(() => {
    process.env.TABLE_NAME = 'dms-test';
    archiveDepartment.mockReset();
    createDepartment.mockReset();
    listDepartments.mockReset();
    updateDepartment.mockReset();
    writeAdminAuditEvent.mockReset();
    writeAdminAuditEvent.mockResolvedValue(true);
  });

  it('trả danh mục phòng ban cho user đã đăng nhập', async () => {
    listDepartments.mockResolvedValue([department]);

    const response = await handler(createEvent(adminClaims), {} as never, () => undefined);

    expect(response?.statusCode).toBe(200);
    expect(JSON.parse(response?.body ?? '{}')).toEqual({ items: [department] });
    expect(listDepartments).toHaveBeenCalledWith(
      { userId: 'admin-1', email: 'admin@example.com', departmentId: 'TECH', roles: ['SYSTEM_ADMIN'] },
      expect.objectContaining({ tableName: 'dms-test' }),
    );
  });

  it('tạo phòng ban và ghi audit quản trị', async () => {
    createDepartment.mockResolvedValue(department);

    const response = await handler(
      createEvent(
        adminClaims,
        'POST',
        '/admin/departments',
        JSON.stringify({ departmentId: 'FIN', name: 'Tài chính' }),
      ),
      {} as never,
      () => undefined,
    );

    expect(response?.statusCode).toBe(201);
    expect(JSON.parse(response?.body ?? '{}')).toEqual({ item: department });
    expect(createDepartment).toHaveBeenCalledWith(
      { userId: 'admin-1', email: 'admin@example.com', departmentId: 'TECH', roles: ['SYSTEM_ADMIN'] },
      { departmentId: 'FIN', name: 'Tài chính' },
      expect.objectContaining({ tableName: 'dms-test' }),
    );
    expect(writeAdminAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'DEPARTMENT_CREATED',
        targetEmail: 'Phòng ban FIN',
        targetDepartmentId: 'FIN',
        outcome: 'SUCCESS',
      }),
      expect.objectContaining({ tableName: 'dms-test' }),
    );
  });

  it('cập nhật phòng ban theo path parameter', async () => {
    updateDepartment.mockResolvedValue({ ...department, name: 'Tài chính kế toán' });

    const response = await handler(
      createEvent(
        adminClaims,
        'PATCH',
        '/admin/departments/{departmentId}',
        JSON.stringify({ name: 'Tài chính kế toán' }),
        { departmentId: 'FIN' },
      ),
      {} as never,
      () => undefined,
    );

    expect(response?.statusCode).toBe(200);
    expect(updateDepartment).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'admin-1' }),
      'FIN',
      { name: 'Tài chính kế toán' },
      expect.objectContaining({ tableName: 'dms-test' }),
    );
    expect(writeAdminAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'DEPARTMENT_UPDATED' }),
      expect.anything(),
    );
  });

  it('map lỗi validate và conflict thành HTTP rõ ràng', async () => {
    createDepartment.mockRejectedValueOnce(
      new DepartmentValidationError([{ field: 'name', message: 'Tên phòng ban không hợp lệ.' }]),
    );
    const validationResponse = await handler(
      createEvent(adminClaims, 'POST', '/admin/departments', JSON.stringify({})),
      {} as never,
      () => undefined,
    );
    expect(validationResponse?.statusCode).toBe(400);

    archiveDepartment.mockRejectedValueOnce(
      new DepartmentConflictError('Không thể xóa phòng ban đang có tài liệu.'),
    );
    const conflictResponse = await handler(
      createEvent(adminClaims, 'DELETE', '/admin/departments/{departmentId}', null, {
        departmentId: 'FIN',
      }),
      {} as never,
      () => undefined,
    );
    expect(conflictResponse?.statusCode).toBe(409);
  });
});
