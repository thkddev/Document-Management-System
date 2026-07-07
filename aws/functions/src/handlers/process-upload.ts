import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import type { EventBridgeEvent } from 'aws-lambda';
import {
  MalwareScanPendingError,
  processUploadedObject,
} from '../services/upload-processor.js';

const dynamodb = new DynamoDBClient({});
const s3 = new S3Client({});

type GuardDutyScanDetail = {
  bucketName?: string;
  objectKey?: string;
  s3ObjectDetails?: {
    bucketName?: string;
    objectKey?: string;
  };
  scanResultDetails?: {
    scanResultStatus?: string;
  };
};

type GuardDutyScanEvent = EventBridgeEvent<
  'GuardDuty Malware Protection Object Scan Result',
  GuardDutyScanDetail
>;

function decodeS3Key(key: string): string {
  return decodeURIComponent(key.replace(/\+/g, ' '));
}

function parseGuardDutyScanEvent(event: GuardDutyScanEvent): {
  bucketName: string;
  objectKey: string;
  scanResultStatus?: string;
} {
  const bucketName = event.detail.s3ObjectDetails?.bucketName ?? event.detail.bucketName;
  const objectKey = event.detail.s3ObjectDetails?.objectKey ?? event.detail.objectKey;
  if (!bucketName || !objectKey) {
    throw new Error('EventBridge event khong chua ket qua quet GuardDuty hop le.');
  }
  const parsed = {
    bucketName,
    objectKey: decodeS3Key(objectKey),
  };
  const scanResultStatus = event.detail.scanResultDetails?.scanResultStatus;
  return scanResultStatus ? { ...parsed, scanResultStatus } : parsed;
}

export const handler = async (event: GuardDutyScanEvent): Promise<void> => {
  if (!process.env.TABLE_NAME || !process.env.DOCUMENTS_BUCKET_NAME || !process.env.QUARANTINE_BUCKET_NAME) {
    throw new Error(
      'Upload processor chua duoc cau hinh TABLE_NAME/DOCUMENTS_BUCKET_NAME/QUARANTINE_BUCKET_NAME.',
    );
  }

  const { bucketName, objectKey, scanResultStatus } = parseGuardDutyScanEvent(event);
  if (bucketName !== process.env.QUARANTINE_BUCKET_NAME || !objectKey.startsWith('quarantine/')) {
    console.info('Ignored GuardDuty scan result outside quarantine scope', {
      bucketName,
      objectKey,
      scanResultStatus,
    });
    return;
  }

  try {
    const result = await processUploadedObject(
      { bucketName, objectKey },
      {
        dynamodb,
        s3,
        tableName: process.env.TABLE_NAME,
        documentsBucketName: process.env.DOCUMENTS_BUCKET_NAME,
      },
    );
    console.info('Processed GuardDuty scan result', {
      bucketName,
      objectKey,
      scanResultStatus,
      result,
    });
  } catch (err) {
    if (err instanceof MalwareScanPendingError) {
      console.info('GuardDuty scan tag is not ready; EventBridge will retry', {
        objectKey,
        reason: err.message,
      });
    } else {
      console.error('Failed to process GuardDuty scan result', {
        bucketName,
        objectKey,
        err,
      });
    }
    throw err;
  }
};
