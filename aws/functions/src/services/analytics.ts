import { randomUUID } from 'node:crypto';
import { PutItemCommand, QueryCommand, type DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import type {
  AnalyticsEventType,
  AnalyticsMetricSet,
  AnalyticsSummaryBucket,
  AnalyticsSummaryResponse,
  AuditOutcome,
  DocumentClassification,
  DocumentStatus,
  UserRole,
} from '../domain/models.js';

const analyticsEventToMetric: Record<AnalyticsEventType, keyof AnalyticsMetricSet> = {
  DOCUMENT_UPLOAD_INTENT_CREATED: 'uploadIntentCreated',
  DOCUMENT_READY: 'ready',
  DOCUMENT_REJECTED: 'rejected',
  DOCUMENT_DOWNLOAD_REQUESTED: 'downloadRequested',
  DOCUMENT_SHARE_REQUESTED: 'shareRequested',
  DOCUMENT_SHARE_GRANTED: 'shareGranted',
  DOCUMENT_SHARE_APPROVED: 'shareApproved',
  DOCUMENT_SHARE_REJECTED: 'shareRejected',
  DOCUMENT_SHARE_REVOKED: 'shareRevoked',
};

export interface WriteAnalyticsEventInput {
  eventType: AnalyticsEventType;
  actorId: string;
  actorEmail?: string;
  actorDepartmentId?: string;
  actorRoles?: UserRole[];
  documentId?: string;
  documentDepartmentId?: string;
  classification?: DocumentClassification;
  fileType?: string;
  sizeBytes?: number;
  status?: DocumentStatus | string;
  outcome: AuditOutcome;
  reason?: string;
  occurredAt?: string;
  eventId?: string;
}

export interface AnalyticsDeps {
  dynamodb: Pick<DynamoDBClient, 'send'>;
  tableName: string;
  now?: () => Date;
  createId?: () => string;
}

interface AnalyticsEventRecord extends WriteAnalyticsEventInput {
  schemaVersion: 1;
  eventId: string;
  occurredAt: string;
  date: string;
}

export interface ListAnalyticsSummaryInput {
  days?: number;
  departmentId?: string;
  classification?: DocumentClassification;
}

function emptyMetrics(): AnalyticsMetricSet {
  return {
    uploadIntentCreated: 0,
    ready: 0,
    rejected: 0,
    downloadRequested: 0,
    shareRequested: 0,
    shareGranted: 0,
    shareApproved: 0,
    shareRejected: 0,
    shareRevoked: 0,
  };
}

function addMetric(target: AnalyticsMetricSet, eventType: AnalyticsEventType): void {
  target[analyticsEventToMetric[eventType]] += 1;
}

function dateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function toEventRecord(input: WriteAnalyticsEventInput, deps: AnalyticsDeps): AnalyticsEventRecord {
  const occurredAt = input.occurredAt ?? (deps.now?.() ?? new Date()).toISOString();
  return {
    ...input,
    schemaVersion: 1,
    eventId: input.eventId ?? deps.createId?.() ?? randomUUID(),
    occurredAt,
    date: occurredAt.slice(0, 10),
  };
}

function toItem(record: AnalyticsEventRecord): Record<string, unknown> {
  const item: Record<string, unknown> = {
    pk: `ANALYTICS#DATE#${record.date}`,
    sk: `EVENT#${record.eventType}#${record.occurredAt}#${record.eventId}`,
    entityType: 'AnalyticsEvent',
    schemaVersion: record.schemaVersion,
    eventId: record.eventId,
    eventType: record.eventType,
    occurredAt: record.occurredAt,
    date: record.date,
    actorId: record.actorId,
    outcome: record.outcome,
  };
  if (record.actorEmail) item.actorEmail = record.actorEmail.toLowerCase();
  if (record.actorDepartmentId) item.actorDepartmentId = record.actorDepartmentId;
  if (record.actorRoles?.length) item.actorRoles = record.actorRoles;
  if (record.documentId) item.documentId = record.documentId;
  if (record.documentDepartmentId) item.documentDepartmentId = record.documentDepartmentId;
  if (record.classification) item.classification = record.classification;
  if (record.fileType) item.fileType = record.fileType;
  if (record.sizeBytes !== undefined) item.sizeBytes = record.sizeBytes;
  if (record.status) item.status = record.status;
  if (record.reason) item.reason = record.reason.slice(0, 500);
  return item;
}

export async function writeAnalyticsEvent(
  input: WriteAnalyticsEventInput,
  deps: AnalyticsDeps,
): Promise<boolean> {
  const record = toEventRecord(input, deps);
  try {
    await deps.dynamodb.send(
      new PutItemCommand({
        TableName: deps.tableName,
        Item: marshall(toItem(record), { removeUndefinedValues: true }),
        ConditionExpression: 'attribute_not_exists(pk) AND attribute_not_exists(sk)',
      }),
    );
    return true;
  } catch (err) {
    if (err instanceof Error && err.name === 'ConditionalCheckFailedException') {
      return false;
    }
    throw err;
  }
}

export async function writeAnalyticsEventBestEffort(
  input: WriteAnalyticsEventInput,
  deps: AnalyticsDeps,
): Promise<void> {
  try {
    await writeAnalyticsEvent(input, deps);
  } catch (err) {
    console.warn('Analytics event write skipped', {
      eventType: input.eventType,
      documentId: input.documentId,
      err,
    });
  }
}

function bucketFor(
  map: Map<string, AnalyticsSummaryBucket>,
  key: string | undefined,
  fallbackLabel: string,
): AnalyticsSummaryBucket {
  const normalizedKey = key && key.length > 0 ? key : 'UNKNOWN';
  const existing = map.get(normalizedKey);
  if (existing) return existing;
  const bucket: AnalyticsSummaryBucket = {
    key: normalizedKey,
    label: normalizedKey === 'UNKNOWN' ? fallbackLabel : normalizedKey,
    ...emptyMetrics(),
  };
  map.set(normalizedKey, bucket);
  return bucket;
}

function toAnalyticsEvent(raw: Record<string, unknown>): {
  eventType: AnalyticsEventType;
  date: string;
  documentDepartmentId?: string;
  actorDepartmentId?: string;
  classification?: string;
} | null {
  const eventType = raw.eventType;
  const date = raw.date;
  if (typeof eventType !== 'string' || !(eventType in analyticsEventToMetric)) return null;
  if (typeof date !== 'string') return null;
  const event: {
    eventType: AnalyticsEventType;
    date: string;
    documentDepartmentId?: string;
    actorDepartmentId?: string;
    classification?: string;
  } = {
    eventType: eventType as AnalyticsEventType,
    date,
  };
  if (typeof raw.documentDepartmentId === 'string') {
    event.documentDepartmentId = raw.documentDepartmentId;
  }
  if (typeof raw.actorDepartmentId === 'string') {
    event.actorDepartmentId = raw.actorDepartmentId;
  }
  if (typeof raw.classification === 'string') {
    event.classification = raw.classification;
  }
  return event;
}

function matchesAnalyticsFilter(
  event: NonNullable<ReturnType<typeof toAnalyticsEvent>>,
  input: ListAnalyticsSummaryInput,
): boolean {
  if (input.departmentId) {
    const eventDepartmentId = event.documentDepartmentId ?? event.actorDepartmentId;
    if (eventDepartmentId !== input.departmentId) return false;
  }

  if (input.classification && event.classification !== input.classification) {
    return false;
  }

  return true;
}

export async function getAnalyticsSummary(
  deps: AnalyticsDeps,
  input: ListAnalyticsSummaryInput = {},
): Promise<AnalyticsSummaryResponse> {
  const days = Math.min(Math.max(input.days ?? 7, 1), 30);
  const today = startOfUtcDay(deps.now?.() ?? new Date());
  const dates = Array.from({ length: days }, (_, index) => {
    const date = new Date(today);
    date.setUTCDate(today.getUTCDate() - (days - index - 1));
    return dateKey(date);
  });

  const totals = emptyMetrics();
  const dayBuckets = new Map<string, AnalyticsSummaryBucket>();
  const departmentBuckets = new Map<string, AnalyticsSummaryBucket>();
  const classificationBuckets = new Map<string, AnalyticsSummaryBucket>();
  for (const date of dates) {
    dayBuckets.set(date, { key: date, label: date, ...emptyMetrics() });
  }

  for (const date of dates) {
    const response = await deps.dynamodb.send(
      new QueryCommand({
        TableName: deps.tableName,
        KeyConditionExpression: 'pk = :pk AND begins_with(sk, :eventPrefix)',
        ExpressionAttributeValues: {
          ':pk': { S: `ANALYTICS#DATE#${date}` },
          ':eventPrefix': { S: 'EVENT#' },
        },
      }),
    );

    for (const item of response.Items ?? []) {
      const event = toAnalyticsEvent(unmarshall(item));
      if (!event) continue;
      if (!matchesAnalyticsFilter(event, input)) continue;
      addMetric(totals, event.eventType);
      addMetric(bucketFor(dayBuckets, event.date, event.date), event.eventType);
      addMetric(
        bucketFor(
          departmentBuckets,
          event.documentDepartmentId ?? event.actorDepartmentId,
          'Không xác định',
        ),
        event.eventType,
      );
      addMetric(
        bucketFor(classificationBuckets, event.classification, 'Không phân loại'),
        event.eventType,
      );
    }
  }

  return {
    range: {
      days,
      from: dates[0] ?? dateKey(today),
      to: dates[dates.length - 1] ?? dateKey(today),
    },
    totals,
    byDay: [...dayBuckets.values()],
    byDepartment: [...departmentBuckets.values()].sort((left, right) =>
      left.label.localeCompare(right.label, 'vi'),
    ),
    byClassification: [...classificationBuckets.values()].sort((left, right) =>
      left.label.localeCompare(right.label, 'vi'),
    ),
  };
}
