import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import type { APIGatewayProxyEvent, APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import type { CreateDepartmentRequest, UpdateDepartmentRequest } from '../domain/models.js';
import { documentPrincipalFromClaims } from '../shared/auth.js';
import { errorResponse, jsonResponse } from '../shared/http.js';
import { writeAdminAuditEvent } from '../services/admin-audit.js';
import {
  DepartmentConflictError,
  DepartmentForbiddenError,
  DepartmentNotFoundError,
  DepartmentValidationError,
  archiveDepartment,
  createDepartment,
  listDepartments,
  updateDepartment,
} from '../services/departments.js';

const dynamodb = new DynamoDBClient({});

function parseBody(body: string | null): unknown {
  if (!body) return {};
  return JSON.parse(body) as unknown;
}

function bodyRecord(body: unknown): Record<string, unknown> {
  return body && typeof body === 'object' && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : {};
}

function parseCreateDepartmentRequest(body: unknown): CreateDepartmentRequest {
  const record = bodyRecord(body);
  return {
    departmentId: typeof record.departmentId === 'string' ? record.departmentId : '',
    name: typeof record.name === 'string' ? record.name : '',
  };
}

function parseUpdateDepartmentRequest(body: unknown): UpdateDepartmentRequest {
  const record = bodyRecord(body);
  return {
    name: typeof record.name === 'string' ? record.name : '',
  };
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

  if (!process.env.TABLE_NAME) {
    return errorResponse(500, {
      code: 'CONFIGURATION_ERROR',
      message: 'Dịch vụ phòng ban chưa được cấu hình bảng dữ liệu.',
      requestId,
    });
  }

  const deps = { dynamodb, tableName: process.env.TABLE_NAME };

  try {
    if (event.resource === '/departments') {
      if (event.httpMethod !== 'GET') {
        return errorResponse(405, {
          code: 'METHOD_NOT_ALLOWED',
          message: 'Phương thức không được hỗ trợ.',
          requestId,
        });
      }
      const items = await listDepartments(principal, deps);
      return jsonResponse(200, { items });
    }

    if (event.resource === '/admin/departments') {
      if (event.httpMethod !== 'POST') {
        return errorResponse(405, {
          code: 'METHOD_NOT_ALLOWED',
          message: 'Phương thức không được hỗ trợ.',
          requestId,
        });
      }
      const item = await createDepartment(
        principal,
        parseCreateDepartmentRequest(parseBody(event.body)),
        deps,
      );
      await writeAdminAuditEvent(
        {
          action: 'DEPARTMENT_CREATED',
          actor: principal,
          targetEmail: `Phòng ban ${item.departmentId}`,
          targetDepartmentId: item.departmentId,
          outcome: 'SUCCESS',
          requestId,
        },
        deps,
      );
      return jsonResponse(201, { item });
    }

    const departmentId = event.pathParameters?.departmentId;
    if (event.resource === '/admin/departments/{departmentId}' && departmentId) {
      if (event.httpMethod === 'PATCH') {
        const item = await updateDepartment(
          principal,
          departmentId,
          parseUpdateDepartmentRequest(parseBody(event.body)),
          deps,
        );
        await writeAdminAuditEvent(
          {
            action: 'DEPARTMENT_UPDATED',
            actor: principal,
            targetEmail: `Phòng ban ${item.departmentId}`,
            targetDepartmentId: item.departmentId,
            outcome: 'SUCCESS',
            requestId,
          },
          deps,
        );
        return jsonResponse(200, { item });
      }

      if (event.httpMethod === 'DELETE') {
        const item = await archiveDepartment(principal, departmentId, deps);
        await writeAdminAuditEvent(
          {
            action: 'DEPARTMENT_ARCHIVED',
            actor: principal,
            targetEmail: `Phòng ban ${item.departmentId}`,
            targetDepartmentId: item.departmentId,
            outcome: 'SUCCESS',
            requestId,
          },
          deps,
        );
        return jsonResponse(200, { item });
      }
    }

    return errorResponse(404, {
      code: 'NOT_FOUND',
      message: 'Không tìm thấy API phòng ban.',
      requestId,
    });
  } catch (err) {
    if (err instanceof DepartmentForbiddenError) {
      return errorResponse(403, { code: 'FORBIDDEN', message: err.message, requestId });
    }
    if (err instanceof DepartmentValidationError) {
      return errorResponse(400, {
        code: 'VALIDATION_ERROR',
        message: err.message,
        requestId,
        details: { issues: err.issues },
      });
    }
    if (err instanceof DepartmentConflictError) {
      return errorResponse(409, { code: 'DEPARTMENT_CONFLICT', message: err.message, requestId });
    }
    if (err instanceof DepartmentNotFoundError) {
      return errorResponse(404, { code: 'DEPARTMENT_NOT_FOUND', message: err.message, requestId });
    }
    if (err instanceof SyntaxError) {
      return errorResponse(400, {
        code: 'VALIDATION_ERROR',
        message: 'Body phải là JSON hợp lệ.',
        requestId,
      });
    }

    console.error('departments request failed', { requestId, method: event.httpMethod, err });
    return errorResponse(500, {
      code: 'DEPARTMENT_REQUEST_FAILED',
      message: 'Không thể xử lý phòng ban. Vui lòng thử lại.',
      requestId,
    });
  }
};

