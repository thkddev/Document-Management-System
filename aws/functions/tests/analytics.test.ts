import {
  PutItemCommand,
  QueryCommand,
  ScanCommand,
  type DynamoDBClient,
} from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import {
  getAnalyticsSummary,
  listAnalyticsEvents,
  writeAnalyticsEvent,
  writeAnalyticsEventBestEffort,
} from '../src/services/analytics.js';

describe('analytics service', () => {
  it('ghi analytics event theo partition ngày và bỏ qua bản ghi trùng', async () => {
    const send = vi.fn().mockResolvedValue({});
    const deps = {
      dynamodb: { send } as unknown as Pick<DynamoDBClient, 'send'>,
      tableName: 'dms-test',
      now: () => new Date('2026-07-02T03:04:05.000Z'),
      createId: () => 'event-1',
    };

    await expect(
      writeAnalyticsEvent(
        {
          eventType: 'DOCUMENT_READY',
          actorId: 'upload-processor',
          documentId: 'document-1',
          documentDepartmentId: 'TECH',
          classification: 'INTERNAL',
          outcome: 'SUCCESS',
        },
        deps,
      ),
    ).resolves.toBe(true);

    const command = send.mock.calls[0]?.[0] as PutItemCommand;
    expect(command).toBeInstanceOf(PutItemCommand);
    expect(command.input.ConditionExpression).toBe(
      'attribute_not_exists(pk) AND attribute_not_exists(sk)',
    );
    expect(unmarshall(command.input.Item ?? {})).toMatchObject({
      pk: 'ANALYTICS#DATE#2026-07-02',
      sk: 'EVENT#DOCUMENT_READY#2026-07-02T03:04:05.000Z#event-1',
      eventType: 'DOCUMENT_READY',
      documentDepartmentId: 'TECH',
      classification: 'INTERNAL',
    });
  });

  it('best effort không làm hỏng luồng chính khi ghi analytics lỗi', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const send = vi.fn().mockRejectedValue(new Error('dynamodb down'));

    await expect(
      writeAnalyticsEventBestEffort(
        {
          eventType: 'DOCUMENT_DOWNLOAD_REQUESTED',
          actorId: 'user-1',
          documentId: 'document-1',
          outcome: 'SUCCESS',
        },
        {
          dynamodb: { send } as unknown as Pick<DynamoDBClient, 'send'>,
          tableName: 'dms-test',
        },
      ),
    ).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('tổng hợp số liệu theo ngày, phòng ban và phân loại', async () => {
    const send = vi.fn(async (command) => {
      if (command instanceof QueryCommand) {
        const date = command.input.ExpressionAttributeValues?.[':pk']?.S?.replace(
          'ANALYTICS#DATE#',
          '',
        );
        if (date === '2026-07-01') {
          return {
            Items: [
              marshall({
                eventType: 'DOCUMENT_UPLOAD_INTENT_CREATED',
                date,
                actorId: 'user-1',
                actorEmail: 'thkd811@gmail.com',
                actorDepartmentId: 'TECH',
                documentDepartmentId: 'TECH',
                classification: 'INTERNAL',
              }),
              marshall({
                eventType: 'DOCUMENT_READY',
                date,
                actorId: 'upload-processor',
                actorDepartmentId: 'TECH',
                documentDepartmentId: 'TECH',
                classification: 'INTERNAL',
              }),
            ],
          };
        }
        if (date === '2026-07-02') {
          return {
            Items: [
              marshall({
                eventType: 'DOCUMENT_REJECTED',
                date,
                actorId: 'upload-processor',
                actorDepartmentId: 'HR',
                documentDepartmentId: 'HR',
                classification: 'CONFIDENTIAL',
              }),
              marshall({
                eventType: 'DOCUMENT_DOWNLOAD_REQUESTED',
                date,
                actorId: 'user-1',
                actorEmail: 'thkd811@gmail.com',
                actorDepartmentId: 'TECH',
              }),
            ],
          };
        }
      }
      if (command instanceof ScanCommand) {
        return {
          Items: [
            marshall({
              entityType: 'Document',
              documentId: 'document-1',
              originalFileName: 'bao-cao.pdf',
              departmentId: 'TECH',
              classification: 'INTERNAL',
              sizeBytes: 1024,
              status: 'READY',
            }),
            marshall({
              entityType: 'Document',
              documentId: 'document-2',
              originalFileName: 'bang-luong.xlsx',
              departmentId: 'HR',
              classification: 'CONFIDENTIAL',
              sizeBytes: 2048,
              status: 'REJECTED',
            }),
          ],
        };
      }
      return { Items: [] };
    });

    const summary = await getAnalyticsSummary(
      {
        dynamodb: { send } as unknown as Pick<DynamoDBClient, 'send'>,
        tableName: 'dms-test',
        now: () => new Date('2026-07-02T10:00:00.000Z'),
      },
      { days: 2 },
    );

    expect(summary.range).toEqual({ days: 2, from: '2026-07-01', to: '2026-07-02' });
    expect(summary.totals).toMatchObject({
      uploadIntentCreated: 1,
      ready: 1,
      rejected: 1,
      downloadRequested: 1,
    });
    expect(summary.byDay).toHaveLength(2);
    expect(summary.byDepartment.find((bucket) => bucket.key === 'TECH')).toMatchObject({
      uploadIntentCreated: 1,
      ready: 1,
      downloadRequested: 1,
    });
    expect(summary.byClassification.find((bucket) => bucket.key === 'INTERNAL')).toMatchObject({
      uploadIntentCreated: 1,
      ready: 1,
    });
    expect(summary.byActor[0]).toMatchObject({
      key: 'thkd811@gmail.com',
      label: 'thkd811@gmail.com',
      actorId: 'user-1',
      email: 'thkd811@gmail.com',
      departmentId: 'TECH',
      uploadIntentCreated: 1,
      downloadRequested: 1,
    });
    expect(summary.storage).toMatchObject({
      documentCount: 2,
      sizeBytes: 3072,
      readyCount: 1,
      readySizeBytes: 1024,
      rejectedCount: 1,
      rejectedSizeBytes: 2048,
    });
    expect(summary.storage.byDepartment.find((bucket) => bucket.key === 'TECH')).toMatchObject({
      documentCount: 1,
      readyCount: 1,
      sizeBytes: 1024,
    });
    expect(summary.storage.byFileType.find((bucket) => bucket.key === 'PDF')).toMatchObject({
      documentCount: 1,
      sizeBytes: 1024,
    });
    expect(summary.reconciliation).toMatchObject({
      status: 'STABLE',
      checkedAt: '2026-07-02T10:00:00.000Z',
    });
    expect(summary.reconciliation.checks).toContainEqual(
      expect.objectContaining({
        key: 'COMPLETED_COUNT',
        analyticsValue: 2,
        metadataValue: 2,
        delta: 0,
        status: 'STABLE',
      }),
    );

    const filteredSummary = await getAnalyticsSummary(
      {
        dynamodb: { send } as unknown as Pick<DynamoDBClient, 'send'>,
        tableName: 'dms-test',
        now: () => new Date('2026-07-02T10:00:00.000Z'),
      },
      { days: 2, departmentId: 'TECH', classification: 'INTERNAL' },
    );

    expect(filteredSummary.totals).toMatchObject({
      uploadIntentCreated: 1,
      ready: 1,
      rejected: 0,
      downloadRequested: 0,
    });
    expect(filteredSummary.byDepartment).toHaveLength(1);
    expect(filteredSummary.byClassification).toHaveLength(1);
    expect(filteredSummary.byActor.map((bucket) => bucket.key)).toEqual([
      'thkd811@gmail.com',
      'upload-processor',
    ]);
    expect(filteredSummary.storage).toMatchObject({
      documentCount: 1,
      sizeBytes: 1024,
      readyCount: 1,
      rejectedCount: 0,
    });
  });

  it('cảnh báo khi số liệu analytics lệch metadata tài liệu', async () => {
    const send = vi.fn(async (command) => {
      if (command instanceof QueryCommand) {
        return {
          Items: [
            marshall({
              eventType: 'DOCUMENT_READY',
              date: '2026-07-02',
              actorId: 'upload-processor',
              documentDepartmentId: 'TECH',
              classification: 'INTERNAL',
            }),
          ],
        };
      }
      if (command instanceof ScanCommand) {
        return {
          Items: [
            marshall({
              entityType: 'Document',
              documentId: 'document-1',
              originalFileName: 'bao-cao.pdf',
              departmentId: 'TECH',
              classification: 'INTERNAL',
              sizeBytes: 1024,
              status: 'READY',
            }),
            marshall({
              entityType: 'Document',
              documentId: 'document-2',
              originalFileName: 'quy-trinh.pdf',
              departmentId: 'TECH',
              classification: 'INTERNAL',
              sizeBytes: 2048,
              status: 'READY',
            }),
          ],
        };
      }
      return { Items: [] };
    });

    const summary = await getAnalyticsSummary(
      {
        dynamodb: { send } as unknown as Pick<DynamoDBClient, 'send'>,
        tableName: 'dms-test',
        now: () => new Date('2026-07-02T10:00:00.000Z'),
      },
      { days: 1 },
    );

    expect(summary.reconciliation.status).toBe('NEEDS_REVIEW');
    expect(summary.reconciliation.checks).toContainEqual(
      expect.objectContaining({
        key: 'READY_COUNT',
        analyticsValue: 1,
        metadataValue: 2,
        delta: -1,
        status: 'NEEDS_REVIEW',
      }),
    );
  });

  it('liệt kê event chi tiết gần nhất theo bộ lọc', async () => {
    const send = vi.fn(async (command) => {
      if (command instanceof QueryCommand) {
        return {
          Items: [
            marshall({
              eventId: 'event-new',
              eventType: 'DOCUMENT_DOWNLOAD_REQUESTED',
              occurredAt: '2026-07-02T09:00:00.000Z',
              date: '2026-07-02',
              actorId: 'user-1',
              actorEmail: 'thkd811@gmail.com',
              actorDepartmentId: 'TECH',
              documentId: 'document-1',
              documentDepartmentId: 'TECH',
              classification: 'INTERNAL',
              outcome: 'SUCCESS',
            }),
            marshall({
              eventId: 'event-old',
              eventType: 'DOCUMENT_READY',
              occurredAt: '2026-07-02T08:00:00.000Z',
              date: '2026-07-02',
              actorId: 'upload-processor',
              documentDepartmentId: 'TECH',
              classification: 'INTERNAL',
              outcome: 'SUCCESS',
            }),
          ],
        };
      }
      return { Items: [] };
    });

    const response = await listAnalyticsEvents(
      {
        dynamodb: { send } as unknown as Pick<DynamoDBClient, 'send'>,
        tableName: 'dms-test',
        now: () => new Date('2026-07-02T10:00:00.000Z'),
      },
      {
        days: 1,
        eventType: 'DOCUMENT_DOWNLOAD_REQUESTED',
        departmentId: 'TECH',
        classification: 'INTERNAL',
        actorEmail: 'thkd811@gmail.com',
      },
    );

    expect(response.items).toEqual([
      expect.objectContaining({
        eventId: 'event-new',
        eventType: 'DOCUMENT_DOWNLOAD_REQUESTED',
        actorEmail: 'thkd811@gmail.com',
        documentId: 'document-1',
      }),
    ]);
  });
});
