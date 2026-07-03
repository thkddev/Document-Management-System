import { randomUUID } from 'node:crypto';
import {
  PutItemCommand,
  QueryCommand,
  ScanCommand,
  type AttributeValue,
  type DynamoDBClient,
} from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import type {
  AnalyticsActorBucket,
  AnalyticsEventDetail,
  AnalyticsEventType,
  AnalyticsEventsResponse,
  AnalyticsMetricSet,
  AnalyticsReconciliationCheck,
  AnalyticsReconciliationStatus,
  AnalyticsReconciliationSummary,
  AnalyticsStorageBucket,
  AnalyticsStorageSummary,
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

interface AnalyticsDocumentRecord {
  documentId: string;
  originalFileName: string;
  departmentId: string;
  classification: DocumentClassification;
  sizeBytes: number;
  status: DocumentStatus;
}

export interface ListAnalyticsSummaryInput {
  days?: number;
  departmentId?: string;
  classification?: DocumentClassification;
}

export interface ListAnalyticsEventsInput extends ListAnalyticsSummaryInput {
  eventType?: AnalyticsEventType;
  date?: string;
  actorEmail?: string;
  limit?: number;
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

function totalMetricCount(bucket: AnalyticsMetricSet): number {
  return Object.keys(analyticsEventToMetric).reduce(
    (total, eventType) => total + bucket[analyticsEventToMetric[eventType as AnalyticsEventType]],
    0,
  );
}

function actorBucketFor(
  map: Map<string, AnalyticsActorBucket>,
  event: NonNullable<ReturnType<typeof toAnalyticsEvent>>,
): AnalyticsActorBucket {
  const actorId = event.actorId ?? 'UNKNOWN';
  const email = event.actorEmail?.toLowerCase();
  const key = email ?? actorId;
  const existing = map.get(key);
  if (existing) return existing;
  const bucket: AnalyticsActorBucket = {
    key,
    label: email ?? (actorId === 'UNKNOWN' ? 'Không xác định' : actorId),
    actorId,
    ...emptyMetrics(),
  };
  if (email) bucket.email = email;
  if (event.actorDepartmentId) bucket.departmentId = event.actorDepartmentId;
  map.set(key, bucket);
  return bucket;
}

function emptyStorageSummary(): AnalyticsStorageSummary {
  return {
    documentCount: 0,
    sizeBytes: 0,
    readyCount: 0,
    readySizeBytes: 0,
    rejectedCount: 0,
    rejectedSizeBytes: 0,
    byDepartment: [],
    byClassification: [],
    byFileType: [],
  };
}

function storageBucketFor(
  map: Map<string, AnalyticsStorageBucket>,
  key: string | undefined,
  fallbackLabel: string,
): AnalyticsStorageBucket {
  const normalizedKey = key && key.length > 0 ? key : 'UNKNOWN';
  const existing = map.get(normalizedKey);
  if (existing) return existing;
  const bucket: AnalyticsStorageBucket = {
    key: normalizedKey,
    label: normalizedKey === 'UNKNOWN' ? fallbackLabel : normalizedKey,
    documentCount: 0,
    sizeBytes: 0,
    readyCount: 0,
    readySizeBytes: 0,
    rejectedCount: 0,
    rejectedSizeBytes: 0,
  };
  map.set(normalizedKey, bucket);
  return bucket;
}

function addStorage(
  bucket: AnalyticsStorageBucket | AnalyticsStorageSummary,
  document: AnalyticsDocumentRecord,
): void {
  bucket.documentCount += 1;
  bucket.sizeBytes += document.sizeBytes;
  if (document.status === 'READY') {
    bucket.readyCount += 1;
    bucket.readySizeBytes += document.sizeBytes;
  }
  if (document.status === 'REJECTED') {
    bucket.rejectedCount += 1;
    bucket.rejectedSizeBytes += document.sizeBytes;
  }
}

function reconciliationCheck(
  key: string,
  label: string,
  analyticsValue: number,
  metadataValue: number,
): AnalyticsReconciliationCheck {
  const delta = analyticsValue - metadataValue;
  return {
    key,
    label,
    analyticsValue,
    metadataValue,
    delta,
    status: delta === 0 ? 'STABLE' : 'NEEDS_REVIEW',
  };
}

function buildReconciliationSummary(
  totals: AnalyticsMetricSet,
  storage: AnalyticsStorageSummary,
  checkedAt: string,
): AnalyticsReconciliationSummary {
  const completedDocuments = storage.readyCount + storage.rejectedCount;
  const checks = [
    reconciliationCheck(
      'DOCUMENT_COUNT',
      'Tổng tài liệu metadata',
      storage.documentCount,
      storage.documentCount,
    ),
    reconciliationCheck('READY_COUNT', 'Tài liệu sẵn sàng', totals.ready, storage.readyCount),
    reconciliationCheck('REJECTED_COUNT', 'Tài liệu bị từ chối', totals.rejected, storage.rejectedCount),
    reconciliationCheck(
      'COMPLETED_COUNT',
      'Tài liệu đã xử lý xong',
      totals.ready + totals.rejected,
      completedDocuments,
    ),
  ];
  const status: AnalyticsReconciliationStatus = checks.some((check) => check.status === 'NEEDS_REVIEW')
    ? 'NEEDS_REVIEW'
    : 'STABLE';
  return {
    status,
    checkedAt,
    checks,
  };
}

function stringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function numberField(record: Record<string, unknown>, key: string): number | null {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function fileTypeFromName(fileName: string): string {
  const extension = fileName.split('.').pop()?.trim().toUpperCase();
  return extension && extension.length <= 12 ? extension : 'UNKNOWN';
}

function toAnalyticsDocument(raw: Record<string, unknown>): AnalyticsDocumentRecord | null {
  if (raw.entityType !== 'Document') return null;
  const documentId = stringField(raw, 'documentId');
  const originalFileName = stringField(raw, 'originalFileName');
  const departmentId = stringField(raw, 'departmentId');
  const classification = stringField(raw, 'classification');
  const status = stringField(raw, 'status');
  const sizeBytes = numberField(raw, 'sizeBytes');
  if (
    !documentId ||
    !originalFileName ||
    !departmentId ||
    !classification ||
    !status ||
    sizeBytes === null
  ) {
    return null;
  }
  return {
    documentId,
    originalFileName,
    departmentId,
    classification: classification as DocumentClassification,
    status: status as DocumentStatus,
    sizeBytes,
  };
}

function matchesDocumentFilter(
  document: AnalyticsDocumentRecord,
  input: ListAnalyticsSummaryInput,
): boolean {
  if (input.departmentId && document.departmentId !== input.departmentId) return false;
  if (input.classification && document.classification !== input.classification) return false;
  return true;
}

async function getStorageSummary(
  deps: AnalyticsDeps,
  input: ListAnalyticsSummaryInput,
): Promise<AnalyticsStorageSummary> {
  const storage = emptyStorageSummary();
  const departmentBuckets = new Map<string, AnalyticsStorageBucket>();
  const classificationBuckets = new Map<string, AnalyticsStorageBucket>();
  const fileTypeBuckets = new Map<string, AnalyticsStorageBucket>();
  let exclusiveStartKey: Record<string, AttributeValue> | undefined;

  do {
    const response = await deps.dynamodb.send(
      new ScanCommand({
        TableName: deps.tableName,
        FilterExpression: 'entityType = :documentType',
        ExpressionAttributeValues: {
          ':documentType': { S: 'Document' },
        },
        ProjectionExpression:
          'entityType, documentId, originalFileName, departmentId, classification, sizeBytes, #status',
        ExpressionAttributeNames: {
          '#status': 'status',
        },
        Limit: 100,
        ExclusiveStartKey: exclusiveStartKey,
      }),
    );

    for (const item of response.Items ?? []) {
      const document = toAnalyticsDocument(unmarshall(item));
      if (!document || !matchesDocumentFilter(document, input)) continue;
      addStorage(storage, document);
      addStorage(
        storageBucketFor(departmentBuckets, document.departmentId, 'Không xác định'),
        document,
      );
      addStorage(
        storageBucketFor(classificationBuckets, document.classification, 'Không phân loại'),
        document,
      );
      addStorage(
        storageBucketFor(fileTypeBuckets, fileTypeFromName(document.originalFileName), 'Khác'),
        document,
      );
    }

    exclusiveStartKey = response.LastEvaluatedKey;
  } while (exclusiveStartKey);

  return {
    ...storage,
    byDepartment: [...departmentBuckets.values()].sort((left, right) =>
      left.label.localeCompare(right.label, 'vi'),
    ),
    byClassification: [...classificationBuckets.values()].sort((left, right) =>
      left.label.localeCompare(right.label, 'vi'),
    ),
    byFileType: [...fileTypeBuckets.values()].sort(
      (left, right) =>
        right.sizeBytes - left.sizeBytes || left.label.localeCompare(right.label, 'vi'),
    ),
  };
}

function toAnalyticsEvent(raw: Record<string, unknown>): AnalyticsEventDetail | null {
  const eventType = raw.eventType;
  const occurredAt = raw.occurredAt;
  const date = raw.date;
  const outcome = raw.outcome;
  if (typeof eventType !== 'string' || !(eventType in analyticsEventToMetric)) return null;
  if (typeof date !== 'string') return null;
  const normalizedOutcome =
    outcome === 'SUCCESS' || outcome === 'REJECTED' || outcome === 'FAILED' ? outcome : 'SUCCESS';
  const event: AnalyticsEventDetail = {
    eventId: typeof raw.eventId === 'string' ? raw.eventId : `${eventType}-${date}`,
    eventType: eventType as AnalyticsEventType,
    occurredAt: typeof occurredAt === 'string' ? occurredAt : `${date}T00:00:00.000Z`,
    date,
    outcome: normalizedOutcome,
  };
  if (typeof raw.actorId === 'string') {
    event.actorId = raw.actorId;
  }
  if (typeof raw.actorEmail === 'string') {
    event.actorEmail = raw.actorEmail;
  }
  if (typeof raw.documentDepartmentId === 'string') {
    event.documentDepartmentId = raw.documentDepartmentId;
  }
  if (typeof raw.actorDepartmentId === 'string') {
    event.actorDepartmentId = raw.actorDepartmentId;
  }
  if (
    raw.classification === 'PUBLIC' ||
    raw.classification === 'INTERNAL' ||
    raw.classification === 'CONFIDENTIAL' ||
    raw.classification === 'RESTRICTED'
  ) {
    event.classification = raw.classification;
  }
  if (Array.isArray(raw.actorRoles)) {
    event.actorRoles = raw.actorRoles.filter(
      (role): role is UserRole =>
        role === 'SYSTEM_ADMIN' || role === 'DEPARTMENT_ADMIN' || role === 'EMPLOYEE',
    );
  }
  if (typeof raw.documentId === 'string') {
    event.documentId = raw.documentId;
  }
  if (typeof raw.fileType === 'string') {
    event.fileType = raw.fileType;
  }
  if (typeof raw.sizeBytes === 'number' && Number.isFinite(raw.sizeBytes)) {
    event.sizeBytes = raw.sizeBytes;
  }
  if (typeof raw.status === 'string') {
    event.status = raw.status;
  }
  if (typeof raw.reason === 'string') {
    event.reason = raw.reason;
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

function matchesAnalyticsEventFilter(
  event: AnalyticsEventDetail,
  input: ListAnalyticsEventsInput,
): boolean {
  if (input.eventType && event.eventType !== input.eventType) return false;
  if (input.date && event.date !== input.date) return false;
  if (input.actorEmail && event.actorEmail?.toLowerCase() !== input.actorEmail.toLowerCase()) {
    return false;
  }
  return matchesAnalyticsFilter(event, input);
}

function dateRangeForAnalytics(deps: AnalyticsDeps, daysInput?: number): {
  days: number;
  dates: string[];
  from: string;
  to: string;
} {
  const days = Math.min(Math.max(daysInput ?? 7, 1), 30);
  const now = deps.now?.() ?? new Date();
  const today = startOfUtcDay(now);
  const dates = Array.from({ length: days }, (_, index) => {
    const date = new Date(today);
    date.setUTCDate(today.getUTCDate() - (days - index - 1));
    return dateKey(date);
  });
  return {
    days,
    dates,
    from: dates[0] ?? dateKey(today),
    to: dates[dates.length - 1] ?? dateKey(today),
  };
}

export async function listAnalyticsEvents(
  deps: AnalyticsDeps,
  input: ListAnalyticsEventsInput = {},
): Promise<AnalyticsEventsResponse> {
  const range = dateRangeForAnalytics(deps, input.days);
  const dates = input.date ? range.dates.filter((date) => date === input.date) : range.dates;
  const limit = Math.min(Math.max(input.limit ?? 20, 1), 100);
  const events: AnalyticsEventDetail[] = [];

  for (const date of dates) {
    const response = await deps.dynamodb.send(
      new QueryCommand({
        TableName: deps.tableName,
        KeyConditionExpression: 'pk = :pk AND begins_with(sk, :eventPrefix)',
        ExpressionAttributeValues: {
          ':pk': { S: `ANALYTICS#DATE#${date}` },
          ':eventPrefix': { S: input.eventType ? `EVENT#${input.eventType}#` : 'EVENT#' },
        },
        ScanIndexForward: false,
      }),
    );

    for (const item of response.Items ?? []) {
      const event = toAnalyticsEvent(unmarshall(item));
      if (!event) continue;
      if (!matchesAnalyticsEventFilter(event, input)) continue;
      events.push(event);
    }
  }

  events.sort((left, right) => right.occurredAt.localeCompare(left.occurredAt));

  return {
    range: {
      days: range.days,
      from: range.from,
      to: range.to,
    },
    items: events.slice(0, limit),
  };
}

export async function getAnalyticsSummary(
  deps: AnalyticsDeps,
  input: ListAnalyticsSummaryInput = {},
): Promise<AnalyticsSummaryResponse> {
  const now = deps.now?.() ?? new Date();
  const range = dateRangeForAnalytics(deps, input.days);
  const { dates } = range;

  const totals = emptyMetrics();
  const dayBuckets = new Map<string, AnalyticsSummaryBucket>();
  const departmentBuckets = new Map<string, AnalyticsSummaryBucket>();
  const classificationBuckets = new Map<string, AnalyticsSummaryBucket>();
  const actorBuckets = new Map<string, AnalyticsActorBucket>();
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
      addMetric(actorBucketFor(actorBuckets, event), event.eventType);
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

  const storage = await getStorageSummary(deps, input);
  const reconciliation = buildReconciliationSummary(totals, storage, now.toISOString());

  return {
    range: {
      days: range.days,
      from: range.from,
      to: range.to,
    },
    totals,
    byDay: [...dayBuckets.values()],
    byDepartment: [...departmentBuckets.values()].sort((left, right) =>
      left.label.localeCompare(right.label, 'vi'),
    ),
    byClassification: [...classificationBuckets.values()].sort((left, right) =>
      left.label.localeCompare(right.label, 'vi'),
    ),
    byActor: [...actorBuckets.values()].sort(
      (left, right) =>
        totalMetricCount(right) - totalMetricCount(left) ||
        left.label.localeCompare(right.label, 'vi'),
    ),
    storage,
    reconciliation,
  };
}
