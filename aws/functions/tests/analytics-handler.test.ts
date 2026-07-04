import type { APIGatewayProxyEvent } from 'aws-lambda';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getAnalyticsSummary, listAnalyticsEvents } = vi.hoisted(() => ({
  getAnalyticsSummary: vi.fn(),
  listAnalyticsEvents: vi.fn(),
}));

vi.mock('../src/services/analytics.js', () => ({ getAnalyticsSummary, listAnalyticsEvents }));

const { handler } = await import('../src/handlers/analytics.js');

function createEvent(
  claims?: Record<string, unknown>,
  queryStringParameters: APIGatewayProxyEvent['queryStringParameters'] = { days: '7' },
  path = '/analytics/summary',
): APIGatewayProxyEvent {
  return {
    body: null,
    headers: {},
    httpMethod: 'GET',
    isBase64Encoded: false,
    multiValueHeaders: {},
    multiValueQueryStringParameters: null,
    path,
    pathParameters: null,
    queryStringParameters,
    resource: path,
    stageVariables: null,
    requestContext: {
      accountId: '123456789012',
      apiId: 'api-id',
      authorizer: claims ? { claims } : undefined,
      protocol: 'HTTP/1.1',
      httpMethod: 'GET',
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
      path,
      requestId: 'request-123',
      requestTimeEpoch: 0,
      resourceId: 'resource-id',
      resourcePath: path,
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

const departmentAdminClaims = {
  sub: 'department-admin-1',
  email: 'lead.hr@example.com',
  'custom:departmentId': 'HR',
  'cognito:groups': 'DEPARTMENT_ADMIN',
};

describe('analytics handler', () => {
  beforeEach(() => {
    process.env.TABLE_NAME = 'dms-test';
    getAnalyticsSummary.mockReset();
    listAnalyticsEvents.mockReset();
    getAnalyticsSummary.mockResolvedValue({ totals: {}, byDay: [] });
    listAnalyticsEvents.mockResolvedValue({ items: [] });
  });

  it('chỉ cho System Admin xem số liệu phân tích', async () => {
    const response = await handler(createEvent(adminClaims), {} as never, () => undefined);

    expect(response?.statusCode).toBe(200);
    expect(getAnalyticsSummary).toHaveBeenCalledWith(
      expect.objectContaining({ tableName: 'dms-test' }),
      { days: 7 },
    );
  });

  it('truyền bộ lọc phòng ban và phân loại vào service summary', async () => {
    const response = await handler(
      createEvent(adminClaims, { days: '14', departmentId: 'hr', classification: 'internal' }),
      {} as never,
      () => undefined,
    );

    expect(response?.statusCode).toBe(200);
    expect(getAnalyticsSummary).toHaveBeenCalledWith(
      expect.objectContaining({ tableName: 'dms-test' }),
      { days: 14, departmentId: 'HR', classification: 'INTERNAL' },
    );
  });

  it('trả event chi tiết theo route events', async () => {
    const response = await handler(
      createEvent(
        adminClaims,
        {
          days: '7',
          eventType: 'DOCUMENT_DOWNLOAD_REQUESTED',
          departmentId: 'TECH',
          classification: 'INTERNAL',
          date: '2026-07-02',
          actorEmail: 'admin@example.com',
          limit: '20',
        },
        '/analytics/events',
      ),
      {} as never,
      () => undefined,
    );

    expect(response?.statusCode).toBe(200);
    expect(listAnalyticsEvents).toHaveBeenCalledWith(
      expect.objectContaining({ tableName: 'dms-test' }),
      {
        days: 7,
        eventType: 'DOCUMENT_DOWNLOAD_REQUESTED',
        departmentId: 'TECH',
        classification: 'INTERNAL',
        date: '2026-07-02',
        actorEmail: 'admin@example.com',
        limit: 20,
      },
    );
  });

  it('báo lỗi khi bộ lọc không hợp lệ', async () => {
    const response = await handler(
      createEvent(adminClaims, { classification: 'SECRET' }),
      {} as never,
      () => undefined,
    );

    expect(response?.statusCode).toBe(400);
    expect(getAnalyticsSummary).not.toHaveBeenCalled();
    expect(listAnalyticsEvents).not.toHaveBeenCalled();
  });

  it('từ chối nhân viên thường', async () => {
    const response = await handler(
      createEvent({
        sub: 'user-1',
        'custom:departmentId': 'TECH',
        'cognito:groups': 'EMPLOYEE',
      }),
      {} as never,
      () => undefined,
    );

    expect(response?.statusCode).toBe(403);
    expect(getAnalyticsSummary).not.toHaveBeenCalled();
    expect(listAnalyticsEvents).not.toHaveBeenCalled();
  });

  it('ép Department Admin chỉ xem dữ liệu phòng ban của mình', async () => {
    const response = await handler(
      createEvent(departmentAdminClaims, {
        days: '14',
        departmentId: 'TECH',
        classification: 'internal',
      }),
      {} as never,
      () => undefined,
    );

    expect(response?.statusCode).toBe(200);
    expect(getAnalyticsSummary).toHaveBeenCalledWith(
      expect.objectContaining({ tableName: 'dms-test' }),
      { days: 14, departmentId: 'HR', classification: 'INTERNAL' },
    );
  });

  it('ép Department Admin chỉ xem event chi tiết trong phòng ban của mình', async () => {
    const response = await handler(
      createEvent(
        departmentAdminClaims,
        {
          days: '7',
          eventType: 'DOCUMENT_DOWNLOAD_REQUESTED',
          departmentId: 'TECH',
          limit: '20',
        },
        '/analytics/events',
      ),
      {} as never,
      () => undefined,
    );

    expect(response?.statusCode).toBe(200);
    expect(listAnalyticsEvents).toHaveBeenCalledWith(
      expect.objectContaining({ tableName: 'dms-test' }),
      {
        days: 7,
        eventType: 'DOCUMENT_DOWNLOAD_REQUESTED',
        departmentId: 'HR',
        limit: 20,
      },
    );
  });
});
