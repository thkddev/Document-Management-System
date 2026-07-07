import type { EventBridgeEvent } from 'aws-lambda';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const processUploadedObject = vi.fn();

vi.mock('../src/services/upload-processor.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  processUploadedObject,
}));

const { handler } = await import('../src/handlers/process-upload.js');

type GuardDutyScanEvent = EventBridgeEvent<
  'GuardDuty Malware Protection Object Scan Result',
  {
    s3ObjectDetails?: {
      bucketName?: string;
      objectKey?: string;
    };
    scanResultDetails?: {
      scanResultStatus?: string;
    };
  }
>;

function guardDutyScanEvent(objectKey: string, bucketName = 'quarantine-test'): GuardDutyScanEvent {
  return {
    version: '0',
    id: 'event-1',
    'detail-type': 'GuardDuty Malware Protection Object Scan Result',
    source: 'aws.guardduty',
    account: '123456789012',
    time: '2026-07-07T00:00:00Z',
    region: 'ap-southeast-1',
    resources: [],
    detail: {
      s3ObjectDetails: {
        bucketName,
        objectKey,
      },
      scanResultDetails: {
        scanResultStatus: 'NO_THREATS_FOUND',
      },
    },
  };
}

describe('process upload GuardDuty EventBridge handler', () => {
  beforeEach(() => {
    process.env.TABLE_NAME = 'dms-test';
    process.env.DOCUMENTS_BUCKET_NAME = 'documents-test';
    process.env.QUARANTINE_BUCKET_NAME = 'quarantine-test';
    processUploadedObject.mockReset();
  });

  it('processes a completed GuardDuty scan event and decodes the object key', async () => {
    processUploadedObject.mockResolvedValue({ documentId: 'document-1', status: 'READY' });

    await handler(
      guardDutyScanEvent('quarantine%2FTECH%2Fuser-1%2Fdocument-1%2Ffile+name.pdf'),
    );

    expect(processUploadedObject).toHaveBeenCalledWith(
      expect.objectContaining({
        bucketName: 'quarantine-test',
        objectKey: 'quarantine/TECH/user-1/document-1/file name.pdf',
      }),
      expect.any(Object),
    );
  });

  it('ignores GuardDuty scan results outside the quarantine scope', async () => {
    await handler(guardDutyScanEvent('quarantine/TECH/user-1/document-1/file.pdf', 'other-bucket'));
    await handler(guardDutyScanEvent('outside/TECH/user-1/document-1/file.pdf'));

    expect(processUploadedObject).not.toHaveBeenCalled();
  });

  it('throws malformed events so EventBridge can mark the invocation as failed', async () => {
    await expect(
      handler({
        ...guardDutyScanEvent('unused.pdf'),
        detail: { scanResultDetails: { scanResultStatus: 'NO_THREATS_FOUND' } },
      }),
    ).rejects.toThrow('EventBridge event khong chua ket qua quet GuardDuty hop le.');
    expect(processUploadedObject).not.toHaveBeenCalled();
  });

  it('throws processing errors so EventBridge retry policy can retry the event', async () => {
    processUploadedObject.mockRejectedValue(new Error('DynamoDB unavailable'));

    await expect(
      handler(guardDutyScanEvent('quarantine/TECH/user-1/document-1/file.pdf')),
    ).rejects.toThrow('DynamoDB unavailable');
  });
});
