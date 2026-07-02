import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { getAnalyticsSummary } from '../services/analytics.js';
import { documentPrincipalFromClaims } from '../shared/auth.js';
import { errorResponse, jsonResponse } from '../shared/http.js';

const dynamodb = new DynamoDBClient({});

function parseDays(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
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
    const days = parseDays(event.queryStringParameters?.days);
    const summary = await getAnalyticsSummary(
      { dynamodb, tableName: process.env.TABLE_NAME },
      days === undefined ? {} : { days },
    );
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
