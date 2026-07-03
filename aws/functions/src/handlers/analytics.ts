import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import {
  analyticsEventTypes,
  documentClassifications,
  type AnalyticsEventType,
  type DocumentClassification,
} from '../domain/models.js';
import { getAnalyticsSummary, listAnalyticsEvents } from '../services/analytics.js';
import { documentPrincipalFromClaims } from '../shared/auth.js';
import { errorResponse, jsonResponse } from '../shared/http.js';

const dynamodb = new DynamoDBClient({});

function parseDays(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseDepartmentId(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const normalized = raw.trim().toUpperCase();
  return /^[A-Z]{2,20}$/.test(normalized) ? normalized : undefined;
}

function parseClassification(raw: string | undefined): DocumentClassification | undefined {
  if (!raw) return undefined;
  const normalized = raw.trim().toUpperCase();
  return documentClassifications.includes(normalized as DocumentClassification)
    ? (normalized as DocumentClassification)
    : undefined;
}

function parseEventType(raw: string | undefined): AnalyticsEventType | undefined {
  if (!raw) return undefined;
  const normalized = raw.trim().toUpperCase();
  return analyticsEventTypes.includes(normalized as AnalyticsEventType)
    ? (normalized as AnalyticsEventType)
    : undefined;
}

function parseDate(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const normalized = raw.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(normalized) ? normalized : undefined;
}

function parseLimit(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) return undefined;
  return parsed;
}

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const requestId = event.requestContext.requestId;
  const principal = documentPrincipalFromClaims(event.requestContext.authorizer?.claims);
  if (!principal) {
    return errorResponse(401, {
      code: 'UNAUTHORIZED',
      message: 'Thông tin xác thực không hợp lệ hoặc tài khoản chưa đủ hồ sơ.',
      requestId,
    });
  }

  const canViewAnalytics =
    principal.roles.includes('SYSTEM_ADMIN') || principal.roles.includes('DEPARTMENT_ADMIN');
  if (!canViewAnalytics) {
    return errorResponse(403, {
      code: 'FORBIDDEN',
      message: 'Bạn không có quyền xem phân tích hệ thống.',
      requestId,
    });
  }

  if (event.httpMethod !== 'GET') {
    return errorResponse(405, {
      code: 'METHOD_NOT_ALLOWED',
      message: 'Phương thức không được hỗ trợ.',
      requestId,
    });
  }

  if (!process.env.TABLE_NAME) {
    return errorResponse(500, {
      code: 'CONFIGURATION_ERROR',
      message: 'Dịch vụ phân tích chưa được cấu hình đầy đủ.',
      requestId,
    });
  }

  try {
    const query = event.queryStringParameters ?? {};
    const days = parseDays(query.days);
    const requestedDepartmentId = parseDepartmentId(query.departmentId);
    const departmentId = principal.roles.includes('SYSTEM_ADMIN')
      ? requestedDepartmentId
      : principal.departmentId;
    const classification = parseClassification(query.classification);
    const eventType = parseEventType(query.eventType);
    const date = parseDate(query.date);
    const limit = parseLimit(query.limit);

    if (
      (query.days && days === undefined) ||
      (query.departmentId && requestedDepartmentId === undefined) ||
      (query.classification && classification === undefined) ||
      (query.eventType && eventType === undefined) ||
      (query.date && date === undefined) ||
      (query.limit && limit === undefined)
    ) {
      return errorResponse(400, {
        code: 'INVALID_ANALYTICS_FILTER',
        message: 'Bộ lọc phân tích không hợp lệ.',
        requestId,
      });
    }

    const input: {
      days?: number;
      departmentId?: string;
      classification?: DocumentClassification;
      eventType?: AnalyticsEventType;
      date?: string;
      actorEmail?: string;
      limit?: number;
    } = {};
    if (days !== undefined) input.days = days;
    if (departmentId !== undefined) input.departmentId = departmentId;
    if (classification !== undefined) input.classification = classification;
    if (eventType !== undefined) input.eventType = eventType;
    if (date !== undefined) input.date = date;
    if (query.actorEmail?.trim()) input.actorEmail = query.actorEmail.trim().toLowerCase();
    if (limit !== undefined) input.limit = limit;

    const path = event.resource ?? event.path;
    if (path.endsWith('/events')) {
      const events = await listAnalyticsEvents(
        { dynamodb, tableName: process.env.TABLE_NAME },
        input,
      );
      return jsonResponse(200, events);
    }

    const summary = await getAnalyticsSummary(
      { dynamodb, tableName: process.env.TABLE_NAME },
      input,
    );
    return jsonResponse(200, summary);
  } catch (err) {
    console.error('analytics request failed', { requestId, err });
    return errorResponse(500, {
      code: 'ANALYTICS_REQUEST_FAILED',
      message: 'Không thể tải dữ liệu phân tích. Vui lòng thử lại.',
      requestId,
    });
  }
};
