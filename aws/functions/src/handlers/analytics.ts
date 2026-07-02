import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { documentClassifications, type DocumentClassification } from '../domain/models.js';
import { getAnalyticsSummary } from '../services/analytics.js';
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

  if (!principal.roles.includes('SYSTEM_ADMIN')) {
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
    const departmentId = parseDepartmentId(query.departmentId);
    const classification = parseClassification(query.classification);

    if (query.days && days === undefined) {
      return errorResponse(400, {
        code: 'INVALID_ANALYTICS_FILTER',
        message: 'Bộ lọc phân tích không hợp lệ.',
        requestId,
      });
    }

    if (query.departmentId && departmentId === undefined) {
      return errorResponse(400, {
        code: 'INVALID_ANALYTICS_FILTER',
        message: 'Bộ lọc phân tích không hợp lệ.',
        requestId,
      });
    }

    if (query.classification && classification === undefined) {
      return errorResponse(400, {
        code: 'INVALID_ANALYTICS_FILTER',
        message: 'Bộ lọc phân tích không hợp lệ.',
        requestId,
      });
    }

    const input: { days?: number; departmentId?: string; classification?: DocumentClassification } =
      {};
    if (days !== undefined) input.days = days;
    if (departmentId !== undefined) input.departmentId = departmentId;
    if (classification !== undefined) input.classification = classification;

    const summary = await getAnalyticsSummary({ dynamodb, tableName: process.env.TABLE_NAME }, input);
    return jsonResponse(200, summary);
  } catch (err) {
    console.error('getAnalyticsSummary failed', { requestId, err });
    return errorResponse(500, {
      code: 'ANALYTICS_SUMMARY_FAILED',
      message: 'Không thể tải dữ liệu phân tích. Vui lòng thử lại.',
      requestId,
    });
  }
};
