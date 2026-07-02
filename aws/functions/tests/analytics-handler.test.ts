import type { APIGatewayProxyEvent } from 'aws-lambda';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getAnalyticsSummary } = vi.hoisted(() => ({
  getAnalyticsSummary: vi.fn(),
}));

vi.mock('../src/services/analytics.js', () => ({ getAnalyticsSummary }));

const { handler } = await import('../src/handlers/analytics.js');

function createEvent(
  claims?: Record<string, unknown>,
  queryStringParameters: APIGatewayProxyEvent['queryStringParameters'] = { days: '7' },
): APIGatewayProxyEvent {
  return {
    body: null,
    headers: {},
    httpMethod: 'GET',
    isBase64Encoded: false,
    multiValueHeaders: {},
    multiValueQueryStringParameters: null,
    path: '/analytics/summary',
    pathParameters: null,
    queryStringParameters,
    resource: '/analytics/summary',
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
      path: '/analytics/summary',
      requestId: 'request-123',
      requestTimeEpoch: 0,
      resourceId: 'resource-id',
      resourcePath: '/analytics/summary',
      stage: 'test',
    },
  };
}

describe('GET /analytics/summary handler', () => {
  beforeEach(() => {
    process.env.TABLE_NAME = 'dms-test';
    getAnalyticsSummary.mockReset();
    getAnalyticsSummary.mockResolvedValue({ totals: {}, byDay: [] });
  });

  it('chỉ cho System Admin xem số liệu phân tích', async () => {
    const response = await handler(
      createEvent({
        sub: 'admin-1',
        email: 'admin@example.com',
        'custom:departmentId': 'TECH',
        'cognito:groups': 'SYSTEM_ADMIN',
      }),
      {} as never,
      () => undefined,
    );

    expect(response?.statusCode).toBe(200);
    expect(getAnalyticsSummary).toHaveBeenCalledWith(
      expect.objectContaining({ tableName: 'dms-test' }),
      { days: 7 },
    );
  });

  it('truyền bộ lọc phòng ban và phân loại vào service', async () => {
    const response = await handler(
      createEvent(
        {
          sub: 'admin-1',
          email: 'admin@example.com',
          'custom:departmentId': 'TECH',
          'cognito:groups': 'SYSTEM_ADMIN',
        },
        { days: '14', departmentId: 'hr', classification: 'internal' },
      ),
      {} as never,
      () => undefined,
    );

    expect(response?.statusCode).toBe(200);
    expect(getAnalyticsSummary).toHaveBeenCalledWith(
      expect.objectContaining({ tableName: 'dms-test' }),
      { days: 14, departmentId: 'HR', classification: 'INTERNAL' },
    );
  });

  it('báo lỗi khi bộ lọc không hợp lệ', async () => {
    const response = await handler(
      createEvent(
        {
          sub: 'admin-1',
          email: 'admin@example.com',
          'custom:departmentId': 'TECH',
          'cognito:groups': 'SYSTEM_ADMIN',
        },
        { classification: 'SECRET' },
      ),
      {} as never,
      () => undefined,
    );

    expect(response?.statusCode).toBe(400);
    expect(getAnalyticsSummary).not.toHaveBeenCalled();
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
  });
});
