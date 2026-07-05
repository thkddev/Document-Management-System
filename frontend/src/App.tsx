import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from 'react';
import { flushSync } from 'react-dom';
import { strToU8, zipSync } from 'fflate';
import {
  Archive,
  BarChart3,
  Building2,
  ChevronDown,
  ChevronRight,
  CircleUserRound,
  Clock3,
  Download,
  Eye,
  FileClock,
  FilePlus2,
  Files,
  FolderKanban,
  History,
  KeyRound,
  LogOut,
  Menu,
  MoreHorizontal,
  RefreshCw,
  Search,
  Settings,
  Share2,
  ShieldCheck,
  Star,
  Users,
  X,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from './features/auth/AuthContext';
import {
  isPasswordPolicySatisfied,
  PasswordRequirementHints,
} from './features/auth/PasswordRequirementHints';
import {
  NotificationMenu,
  persistSeenNotificationIds,
  readSeenNotificationIds,
  type AppNotification,
  type NotificationTone,
} from './features/notifications/NotificationMenu';
import {
  createAdminUser,
  listAdminAuditEvents,
  listAdminUsers,
  runAdminUserAction,
  updateAdminUser,
  type AdminAuditEvent,
  type ListAdminAuditEventsInput,
  type AdminUserRole,
  type AdminUserSummary,
} from './lib/admin-users';
import {
  getAnalyticsEvents,
  getAnalyticsSummary,
  type AnalyticsEventDetail,
  type AnalyticsEventType,
  type AnalyticsSummary,
} from './lib/analytics';
import {
  archiveDepartment,
  createDepartment,
  listDepartments,
  updateDepartment,
  type DepartmentSummary,
} from './lib/departments';
import {
  createDepartmentShare,
  createDownloadIntent as requestDownloadIntent,
  approveShareRequest,
  hasProcessingDocuments,
  listPendingShareRequests,
  listDocuments,
  rejectShareRequest,
  triggerBrowserDownload,
  type DepartmentShareRequestSummary,
  type DocumentStatus,
  type DocumentSummary,
} from './lib/documents';
import {
  calculateSha256,
  createUploadIntent,
  uploadFileToSignedUrl,
  type DocumentAccessScope,
  type DocumentClassification,
} from './lib/uploads';

type Classification = 'Công khai' | 'Nội bộ' | 'Mật' | 'Hạn chế';
type ShareRequestFilter = 'ALL' | 'CONFIDENTIAL' | 'RESTRICTED';
type DocumentStatusFilter = 'ALL' | 'PROCESSING' | 'READY' | 'BLOCKED';
type DocumentClassificationFilter = 'ALL' | DocumentClassification;
type DocumentAccessScopeFilter = 'ALL' | DocumentAccessScope;
type DocumentSort = 'UPDATED_DESC' | 'UPDATED_ASC' | 'TITLE_ASC' | 'TITLE_DESC';
export type MainView =
  | 'OVERVIEW'
  | 'ALL_DOCUMENTS'
  | 'SHARED_DOCUMENTS'
  | 'RECENT_DOCUMENTS'
  | 'BOOKMARKED_DOCUMENTS'
  | 'DEPARTMENTS'
  | 'DEPARTMENT_DOCUMENTS'
  | 'SHARE_REVIEWS'
  | 'ADMIN'
  | 'ADMIN_AUDIT'
  | 'ANALYTICS';
const pendingMainViewStorageKey = 'dms:pending-main-view';
const mainViewValues = new Set<MainView>([
  'OVERVIEW',
  'ALL_DOCUMENTS',
  'SHARED_DOCUMENTS',
  'RECENT_DOCUMENTS',
  'BOOKMARKED_DOCUMENTS',
  'DEPARTMENTS',
  'DEPARTMENT_DOCUMENTS',
  'SHARE_REVIEWS',
  'ADMIN',
  'ADMIN_AUDIT',
  'ANALYTICS',
]);

function readPendingMainView(): MainView | null {
  if (typeof window === 'undefined') return null;
  const pendingView = window.sessionStorage.getItem(pendingMainViewStorageKey);
  window.sessionStorage.removeItem(pendingMainViewStorageKey);
  return pendingView && mainViewValues.has(pendingView as MainView)
    ? (pendingView as MainView)
    : null;
}
type AdminRoleFilter = 'ALL' | 'SYSTEM_ADMIN' | 'DEPARTMENT_ADMIN' | 'EMPLOYEE';
type AdminStatusFilter = 'ALL' | 'ACTIVE' | 'LOCKED';
type AdminAuditActionFilter = 'ALL' | AdminAuditEvent['action'];
type AdminAuditOutcomeFilter = 'ALL' | AdminAuditEvent['outcome'];
type AnalyticsDaysFilter = 7 | 14 | 30;
type AnalyticsDrilldownMetricKey = keyof AnalyticsSummary['totals'] | 'shareCompleted';
type AccountDialog = 'INFO' | 'PASSWORD';
type AccountMenuAnchor = 'header' | 'sidebar';
type AdminRole = AdminUserRole;
type AdminUserPageSize = (typeof adminUserPageSizeOptions)[number];

interface DocumentItem {
  id: string;
  title: string;
  type: 'PDF' | 'DOCX' | 'XLSX' | 'PNG' | 'JPG' | 'FILE';
  department: string;
  departmentId: string;
  owner: string;
  version: number;
  size: string;
  updated: string;
  updatedAt: string;
  classification: Classification;
  accessScope: DocumentAccessScope;
  status: DocumentStatus;
  statusReason?: string;
}

interface DashboardActivity {
  time: string;
  action: string;
  target: string;
}

interface AnalyticsDrilldownRow {
  label: string;
  value: number | string;
  note?: string;
}

interface AnalyticsDrilldownSelection {
  id: string;
  title: string;
  context: string;
  total: number | string;
  rows: AnalyticsDrilldownRow[];
  eventType?: AnalyticsEventType | undefined;
  date?: string | undefined;
  departmentId?: string | undefined;
  classification?: DocumentClassification | undefined;
  actorEmail?: string | undefined;
}

interface AdminUserRow {
  id: string;
  name: string;
  email: string;
  departmentId: string;
  roles: AdminRole[];
  status: string;
  enabled: boolean;
  updatedAt: string;
}

interface CreateAdminUserForm {
  email: string;
  name: string;
  departmentId: DepartmentId;
  role: AdminRole;
  password: string;
}

interface EditAdminUserForm {
  email: string;
  name: string;
  departmentId: DepartmentId;
  role: AdminRole;
}

export const classificationLabels: Record<DocumentSummary['classification'], Classification> = {
  PUBLIC: 'Công khai',
  INTERNAL: 'Nội bộ',
  CONFIDENTIAL: 'Mật',
  RESTRICTED: 'Hạn chế',
};

export const accessScopeLabels: Record<DocumentAccessScope, string> = {
  DEPARTMENT: 'Phòng ban',
  ALL_EMPLOYEES: 'Toàn bộ nhân viên',
};

export const statusLabels: Record<DocumentStatus, string> = {
  UPLOAD_PENDING: 'Đang tải lên',
  UPLOADED: 'Đã nhận',
  VALIDATING: 'Đang xác minh',
  SCANNING: 'Đang quét',
  READY: 'Sẵn sàng',
  INFECTED: 'Có mã độc',
  REJECTED: 'Bị từ chối',
  FAILED: 'Xử lý lỗi',
};

export function fileType(document: DocumentSummary): DocumentItem['type'] {
  const extension = document.originalFileName.split('.').pop()?.toUpperCase();
  if (extension === 'PDF' || extension === 'DOCX' || extension === 'XLSX' || extension === 'PNG') {
    return extension;
  }
  return extension === 'JPG' || extension === 'JPEG' ? 'JPG' : 'FILE';
}

export function formatSize(sizeBytes: number): string {
  if (sizeBytes < 1024 * 1024) return `${Math.max(1, Math.round(sizeBytes / 1024))} KB`;
  return `${(sizeBytes / (1024 * 1024)).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} MB`;
}

function formatAnalyticsStorageSize(sizeBytes: number): string {
  if (sizeBytes <= 0) return '0 KB';
  return formatSize(sizeBytes);
}

function formatAnalyticsDayLabel(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;
  const [, year, month, day] = match;
  return `${day}/${month}/${year}`;
}

function formatStorageGb(
  sizeBytes: number,
  options: { minimumFractionDigits?: number } = {},
): string {
  return (sizeBytes / 1024 ** 3).toLocaleString('vi-VN', {
    maximumFractionDigits: 1,
    minimumFractionDigits: options.minimumFractionDigits ?? (sizeBytes > 0 ? 1 : 0),
  });
}

export function formatUpdatedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function formatActivityTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '--:--';
  return new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function formatRefreshTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '--:--';
  return new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date);
}

function activityActionForStatus(status: DocumentStatus): string {
  if (status === 'READY') return 'Tài liệu đã sẵn sàng';
  if (processingStatuses.has(status)) return 'Tài liệu đang được kiểm tra';
  if (status === 'REJECTED') return 'Tài liệu bị từ chối';
  if (status === 'INFECTED') return 'Phát hiện rủi ro an toàn';
  if (status === 'FAILED') return 'Xử lý tài liệu thất bại';
  return 'Cập nhật trạng thái tài liệu';
}

function isSharedDocument(document: DocumentSummary, currentDepartmentId: string): boolean {
  return document.accessScope === 'ALL_EMPLOYEES' || document.departmentId !== currentDepartmentId;
}

function toDocumentItem(document: DocumentSummary): DocumentItem {
  const item: DocumentItem = {
    id: document.documentId,
    title: document.title,
    type: fileType(document),
    department: document.departmentId,
    departmentId: document.departmentId,
    owner: document.ownerEmail,
    version: document.currentVersion,
    size: formatSize(document.sizeBytes),
    updated: formatUpdatedAt(document.updatedAt),
    updatedAt: document.updatedAt,
    classification: classificationLabels[document.classification],
    accessScope: document.accessScope,
    status: document.status,
  };
  if (document.statusReason) {
    item.statusReason = document.statusReason;
  }
  return item;
}

function toAdminUserRow(user: AdminUserSummary): AdminUserRow {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    departmentId: user.departmentId,
    roles: user.roles,
    status: user.status,
    enabled: user.enabled,
    updatedAt: user.updatedAt || user.createdAt,
  };
}

const navItems = [
  { label: 'Tổng quan', icon: FolderKanban, view: 'OVERVIEW' as MainView },
  { label: 'Tất cả tài liệu', icon: Files, view: 'ALL_DOCUMENTS' as MainView },
  { label: 'Được chia sẻ', icon: Users, view: 'SHARED_DOCUMENTS' as MainView },
  { label: 'Phòng ban', icon: Building2, view: 'DEPARTMENTS' as MainView },
  { label: 'Gần đây', icon: Clock3, view: 'RECENT_DOCUMENTS' as MainView },
  { label: 'Đã đánh dấu', icon: Star, view: 'BOOKMARKED_DOCUMENTS' as MainView },
];

export const departmentOptions = [
  { id: 'HR', label: 'Nhân sự' },
  { id: 'TECH', label: 'Kỹ thuật' },
  { id: 'SA', label: 'Kinh doanh' },
] as const;

interface DepartmentOption {
  id: string;
  label: string;
  isSystem: boolean;
  documentCount: number;
}

type DepartmentId = string;

function departmentLabelFor(departmentId: string): string {
  return (
    departmentOptions.find((department) => department.id === departmentId)?.label ?? departmentId
  );
}

function escapeCsvCell(value: string | number): string {
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function csvRow(values: Array<string | number>): string {
  return values.map(escapeCsvCell).join(',');
}

function analyticsRows(
  title: string,
  rows: AnalyticsSummary['byDay'],
  firstColumnLabel: string,
  formatLabel: (bucket: AnalyticsSummary['byDay'][number]) => string,
): string[] {
  return [
    title,
    csvRow([firstColumnLabel, ...analyticsMetricColumns.map((column) => column.label)]),
    ...rows.map((bucket) =>
      csvRow([formatLabel(bucket), ...analyticsMetricColumns.map((column) => bucket[column.key])]),
    ),
  ];
}

function analyticsStorageRows(
  title: string,
  rows: AnalyticsSummary['storage']['byDepartment'],
  firstColumnLabel: string,
  formatLabel: (bucket: AnalyticsSummary['storage']['byDepartment'][number]) => string,
): string[] {
  return [
    title,
    csvRow([
      firstColumnLabel,
      'Số tài liệu',
      'Dung lượng',
      'Tài liệu sẵn sàng',
      'Dung lượng sẵn sàng',
      'Bị từ chối',
      'Dung lượng bị từ chối',
    ]),
    ...rows.map((bucket) =>
      csvRow([
        formatLabel(bucket),
        bucket.documentCount,
        bucket.sizeBytes,
        bucket.readyCount,
        bucket.readySizeBytes,
        bucket.rejectedCount,
        bucket.rejectedSizeBytes,
      ]),
    ),
  ];
}

function analyticsActorTotal(bucket: AnalyticsSummary['byActor'][number]): number {
  return analyticsMetricColumns.reduce((total, column) => total + bucket[column.key], 0);
}

function analyticsActorLabel(bucket: AnalyticsSummary['byActor'][number]): string {
  return bucket.email ?? bucket.label ?? bucket.actorId;
}

function analyticsMetricValue(
  source: AnalyticsSummary['totals'] | AnalyticsSummary['byDay'][number],
  key: AnalyticsDrilldownMetricKey,
): number {
  if (key === 'shareCompleted') {
    return source.shareGranted + source.shareApproved;
  }
  return source[key];
}

function analyticsMetricLabel(key: AnalyticsDrilldownMetricKey): string {
  if (key === 'shareCompleted') return 'Chia sẻ đã duyệt';
  return analyticsMetricColumns.find((column) => column.key === key)?.label ?? key;
}

function analyticsEventTypeForMetric(
  key: AnalyticsDrilldownMetricKey,
): AnalyticsEventType | undefined {
  const map: Partial<Record<AnalyticsDrilldownMetricKey, AnalyticsEventType>> = {
    uploadIntentCreated: 'DOCUMENT_UPLOAD_INTENT_CREATED',
    ready: 'DOCUMENT_READY',
    rejected: 'DOCUMENT_REJECTED',
    downloadRequested: 'DOCUMENT_DOWNLOAD_REQUESTED',
    shareRequested: 'DOCUMENT_SHARE_REQUESTED',
    shareGranted: 'DOCUMENT_SHARE_GRANTED',
    shareApproved: 'DOCUMENT_SHARE_APPROVED',
    shareRejected: 'DOCUMENT_SHARE_REJECTED',
    shareRevoked: 'DOCUMENT_SHARE_REVOKED',
  };
  return map[key];
}

function analyticsEventTypeLabel(eventType: AnalyticsEventType): string {
  const labels: Record<AnalyticsEventType, string> = {
    DOCUMENT_UPLOAD_INTENT_CREATED: 'Yêu cầu upload',
    DOCUMENT_READY: 'Tài liệu sẵn sàng',
    DOCUMENT_REJECTED: 'Bị từ chối',
    DOCUMENT_DOWNLOAD_REQUESTED: 'Tải xuống',
    DOCUMENT_SHARE_REQUESTED: 'Yêu cầu chia sẻ',
    DOCUMENT_SHARE_GRANTED: 'Chia sẻ trực tiếp',
    DOCUMENT_SHARE_APPROVED: 'Chia sẻ đã duyệt',
    DOCUMENT_SHARE_REJECTED: 'Chia sẻ bị từ chối',
    DOCUMENT_SHARE_REVOKED: 'Chia sẻ đã thu hồi',
  };
  return labels[eventType];
}

function analyticsOutcomeLabel(outcome: AnalyticsEventDetail['outcome']): string {
  if (outcome === 'SUCCESS') return 'Thành công';
  if (outcome === 'REJECTED') return 'Bị từ chối';
  return 'Thất bại';
}

function analyticsBucketMetricRows(
  bucket: AnalyticsSummary['byDay'][number],
): AnalyticsDrilldownRow[] {
  return [
    ...analyticsMetricColumns.map((column) => ({
      label: column.label,
      value: bucket[column.key],
    })),
    {
      label: 'Tổng chia sẻ đã duyệt',
      value: analyticsMetricValue(bucket, 'shareCompleted'),
      note: 'Gồm chia sẻ trực tiếp và chia sẻ được duyệt',
    },
  ];
}

function analyticsMetricDrilldown(
  summary: AnalyticsSummary,
  key: AnalyticsDrilldownMetricKey,
  context: string,
): AnalyticsDrilldownSelection {
  const label = analyticsMetricLabel(key);
  return {
    id: `metric-${key}`,
    title: label,
    context,
    total: analyticsMetricValue(summary.totals, key),
    eventType: analyticsEventTypeForMetric(key),
    rows: [
      ...summary.byDay.map((bucket) => ({
        label: formatAnalyticsDayLabel(bucket.label),
        value: analyticsMetricValue(bucket, key),
        note: 'Theo ngày',
      })),
      ...summary.byDepartment.map((bucket) => ({
        label: departmentLabelFor(bucket.key),
        value: analyticsMetricValue(bucket, key),
        note: 'Theo phòng ban',
      })),
      ...summary.byClassification.map((bucket) => ({
        label: analyticsClassificationLabels[bucket.key] ?? bucket.label,
        value: analyticsMetricValue(bucket, key),
        note: 'Theo phân loại',
      })),
    ],
  };
}

function analyticsBucketDrilldown(
  id: string,
  title: string,
  context: string,
  bucket: AnalyticsSummary['byDay'][number],
): AnalyticsDrilldownSelection {
  return {
    id,
    title,
    context,
    total: analyticsMetricColumns.reduce(
      (total, column) => total + bucket[column.key],
      analyticsMetricValue(bucket, 'shareCompleted'),
    ),
    rows: analyticsBucketMetricRows(bucket),
    date: /^\d{4}-\d{2}-\d{2}$/.test(bucket.key) ? bucket.key : undefined,
    departmentId: departmentOptions.some((department) => department.id === bucket.key)
      ? bucket.key
      : undefined,
    classification:
      bucket.key === 'PUBLIC' ||
      bucket.key === 'INTERNAL' ||
      bucket.key === 'CONFIDENTIAL' ||
      bucket.key === 'RESTRICTED'
        ? bucket.key
        : undefined,
  };
}

function analyticsActorDrilldown(
  bucket: AnalyticsSummary['byActor'][number],
): AnalyticsDrilldownSelection {
  return {
    id: `actor-${bucket.key}`,
    title: analyticsActorLabel(bucket),
    context: bucket.departmentId
      ? departmentLabelFor(bucket.departmentId)
      : 'Không xác định phòng ban',
    total: analyticsActorTotal(bucket),
    rows: analyticsBucketMetricRows(bucket),
    actorEmail: bucket.email,
  };
}

function analyticsActorRows(title: string, rows: AnalyticsSummary['byActor']): string[] {
  return [
    title,
    csvRow([
      'Người dùng',
      'Phòng ban',
      'Tổng hoạt động',
      ...analyticsMetricColumns.map((column) => column.label),
    ]),
    ...rows.map((bucket) =>
      csvRow([
        analyticsActorLabel(bucket),
        bucket.departmentId ? departmentLabelFor(bucket.departmentId) : 'Không xác định',
        analyticsActorTotal(bucket),
        ...analyticsMetricColumns.map((column) => bucket[column.key]),
      ]),
    ),
  ];
}

function analyticsReconciliationRows(summary: AnalyticsSummary): string[] {
  return [
    'Đối soát số liệu',
    csvRow(['Trạng thái', summary.reconciliation.status === 'STABLE' ? 'Ổn định' : 'Cần kiểm tra']),
    csvRow(['Kiểm tra lúc', summary.reconciliation.checkedAt || 'Chưa có']),
    csvRow(['Chỉ số', 'Analytics', 'Metadata', 'Độ lệch', 'Trạng thái']),
    ...summary.reconciliation.checks.map((check) =>
      csvRow([
        check.label,
        check.analyticsValue,
        check.metadataValue,
        check.delta,
        check.status === 'STABLE' ? 'Ổn định' : 'Cần kiểm tra',
      ]),
    ),
  ];
}

export function buildAnalyticsCsv(
  summary: AnalyticsSummary,
  filters: {
    daysLabel: string;
    departmentLabel: string;
    classificationLabel: string;
    exportedAt: string;
  },
): string {
  const lines = [
    csvRow(['Báo cáo phân tích DMS']),
    csvRow(['Xuất lúc', filters.exportedAt]),
    csvRow(['Khoảng thời gian', filters.daysLabel]),
    csvRow(['Phòng ban', filters.departmentLabel]),
    csvRow(['Phân loại', filters.classificationLabel]),
    csvRow(['Từ ngày', summary.range.from]),
    csvRow(['Đến ngày', summary.range.to]),
    '',
    'Tổng quan',
    csvRow(['Chỉ số', 'Giá trị']),
    ...analyticsMetricColumns.map((column) => csvRow([column.label, summary.totals[column.key]])),
    '',
    'Dung lượng lưu trữ',
    csvRow(['Chỉ số', 'Giá trị']),
    csvRow(['Tổng tài liệu', summary.storage.documentCount]),
    csvRow(['Tổng dung lượng bytes', summary.storage.sizeBytes]),
    csvRow(['Dung lượng sẵn sàng bytes', summary.storage.readySizeBytes]),
    csvRow(['Dung lượng bị từ chối bytes', summary.storage.rejectedSizeBytes]),
    '',
    ...analyticsReconciliationRows(summary),
    '',
    ...analyticsRows('Xu hướng theo ngày', summary.byDay, 'Ngày', (bucket) =>
      formatAnalyticsDayLabel(bucket.label),
    ),
    '',
    ...analyticsRows('Theo phòng ban', summary.byDepartment, 'Phòng ban', (bucket) =>
      departmentLabelFor(bucket.key),
    ),
    '',
    ...analyticsRows(
      'Theo phân loại',
      summary.byClassification,
      'Phân loại',
      (bucket) => analyticsClassificationLabels[bucket.key] ?? bucket.label,
    ),
    '',
    ...analyticsActorRows('Theo người dùng', summary.byActor),
    '',
    ...analyticsStorageRows(
      'Dung lượng theo phòng ban',
      summary.storage.byDepartment,
      'Phòng ban',
      (bucket) => departmentLabelFor(bucket.key),
    ),
    '',
    ...analyticsStorageRows(
      'Dung lượng theo phân loại',
      summary.storage.byClassification,
      'Phân loại',
      (bucket) => analyticsClassificationLabels[bucket.key] ?? bucket.label,
    ),
    '',
    ...analyticsStorageRows(
      'Dung lượng theo loại file',
      summary.storage.byFileType,
      'Loại file',
      (bucket) => bucket.label,
    ),
  ];

  return `${lines.join('\n')}\n`;
}

function downloadCsvFile(fileName: string, content: string): void {
  const blob = new Blob([`\uFEFF${content}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

type WorkbookCell = string | number;

interface AnalyticsWorkbookSheet {
  name: string;
  rows: WorkbookCell[][];
}

function ensureWorkbookTableRows(rows: WorkbookCell[][]): WorkbookCell[][] {
  const header = rows[0] ?? ['Dữ liệu'];
  if (rows.length > 1) return rows;
  return [header, header.map((_, index) => (index === 0 ? 'Không có dữ liệu' : 0))];
}

function escapeXml(value: string | number): string {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function columnName(index: number): string {
  let value = index;
  let name = '';
  while (value > 0) {
    const remainder = (value - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    value = Math.floor((value - 1) / 26);
  }
  return name;
}

function sheetRowsXml(rows: WorkbookCell[][]): string {
  return rows
    .map((row, rowIndex) => {
      const cells = row
        .map((cell, columnIndex) => {
          const address = `${columnName(columnIndex + 1)}${rowIndex + 1}`;
          const style = rowIndex === 0 ? ' s="1"' : '';
          if (typeof cell === 'number') {
            return `<c r="${address}"${style}><v>${cell}</v></c>`;
          }
          return `<c r="${address}" t="inlineStr"${style}><is><t>${escapeXml(cell)}</t></is></c>`;
        })
        .join('');
      return `<row r="${rowIndex + 1}">${cells}</row>`;
    })
    .join('');
}

function columnWidthsXml(rows: WorkbookCell[][]): string {
  const columnCount = Math.max(...rows.map((row) => row.length), 1);
  const widths = Array.from({ length: columnCount }, (_, index) => {
    const maxLength = Math.max(
      ...rows.map((row) => String(row[index] ?? '').length),
      index === 0 ? 12 : 10,
    );
    return `<col min="${index + 1}" max="${index + 1}" width="${Math.min(Math.max(maxLength + 2, 12), 34)}" customWidth="1"/>`;
  });
  return `<cols>${widths.join('')}</cols>`;
}

function worksheetXml(rows: WorkbookCell[][]): string {
  const lastColumn = columnName(Math.max(...rows.map((row) => row.length), 1));
  const lastRow = Math.max(rows.length, 1);
  const range = `A1:${lastColumn}${lastRow}`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <dimension ref="${range}"/>
  <sheetViews><sheetView workbookViewId="0"/></sheetViews>
  ${columnWidthsXml(rows)}
  <sheetData>${sheetRowsXml(rows)}</sheetData>
  <tableParts count="1"><tablePart r:id="rId1"/></tableParts>
</worksheet>`;
}

function worksheetRelsXml(tableId: number): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/table" Target="../tables/table${tableId}.xml"/>
</Relationships>`;
}

function tableXml(rows: WorkbookCell[][], tableId: number): string {
  const lastColumn = columnName(Math.max(...rows.map((row) => row.length), 1));
  const lastRow = Math.max(rows.length, 1);
  const range = `A1:${lastColumn}${lastRow}`;
  const headers = rows[0] ?? [];
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="${tableId}" name="BangPhanTich${tableId}" displayName="BangPhanTich${tableId}" ref="${range}" totalsRowShown="0">
  <autoFilter ref="${range}"/>
  <tableColumns count="${headers.length}">${headers
    .map((header, index) => `<tableColumn id="${index + 1}" name="${escapeXml(header)}"/>`)
    .join('')}</tableColumns>
  <tableStyleInfo name="TableStyleMedium2" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/>
</table>`;
}

function workbookXml(sheets: AnalyticsWorkbookSheet[]): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${sheets
    .map(
      (sheet, index) =>
        `<sheet name="${escapeXml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`,
    )
    .join('')}</sheets>
</workbook>`;
}

function workbookRelsXml(sheets: AnalyticsWorkbookSheet[]): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheets
    .map(
      (_sheet, index) =>
        `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
    )
    .join('')}
  <Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;
}

function contentTypesXml(sheets: AnalyticsWorkbookSheet[]): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${sheets
    .map(
      (_sheet, index) =>
        `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join('')}
  ${sheets
    .map(
      (_sheet, index) =>
        `<Override PartName="/xl/tables/table${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/>`,
    )
    .join('')}
</Types>`;
}

const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

const workbookStylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><name val="Calibri"/></font>
  </fonts>
  <fills count="2">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
  </fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function analyticsWorkbookSheets(
  summary: AnalyticsSummary,
  filters: {
    daysLabel: string;
    departmentLabel: string;
    classificationLabel: string;
    exportedAt: string;
  },
): AnalyticsWorkbookSheet[] {
  const metricHeaders = analyticsMetricColumns.map((column) => column.label);
  const metricValues = (bucket: AnalyticsSummary['byDay'][number]) =>
    analyticsMetricColumns.map((column) => bucket[column.key]);
  const storageHeaders = [
    'Số tài liệu',
    'Dung lượng bytes',
    'Tài liệu sẵn sàng',
    'Dung lượng sẵn sàng bytes',
    'Bị từ chối',
    'Dung lượng bị từ chối bytes',
  ];
  const storageValues = (bucket: AnalyticsSummary['storage']['byDepartment'][number]) => [
    bucket.documentCount,
    bucket.sizeBytes,
    bucket.readyCount,
    bucket.readySizeBytes,
    bucket.rejectedCount,
    bucket.rejectedSizeBytes,
  ];

  return [
    {
      name: 'Tong quan',
      rows: [
        ['Chỉ số', 'Giá trị'],
        ['Xuất lúc', filters.exportedAt],
        ['Khoảng thời gian', filters.daysLabel],
        ['Phòng ban', filters.departmentLabel],
        ['Phân loại', filters.classificationLabel],
        ['Từ ngày', summary.range.from],
        ['Đến ngày', summary.range.to],
        ...analyticsMetricColumns.map((column) => [column.label, summary.totals[column.key]]),
        ['Tổng tài liệu', summary.storage.documentCount],
        ['Tổng dung lượng bytes', summary.storage.sizeBytes],
        ['Dung lượng sẵn sàng bytes', summary.storage.readySizeBytes],
        ['Dung lượng bị từ chối bytes', summary.storage.rejectedSizeBytes],
      ],
    },
    {
      name: 'Theo ngay',
      rows: [
        ['Ngày', ...metricHeaders],
        ...summary.byDay.map((bucket) => [
          formatAnalyticsDayLabel(bucket.label),
          ...metricValues(bucket),
        ]),
      ],
    },
    {
      name: 'Theo phong ban',
      rows: [
        ['Phòng ban', ...metricHeaders],
        ...summary.byDepartment.map((bucket) => [
          departmentLabelFor(bucket.key),
          ...metricValues(bucket),
        ]),
      ],
    },
    {
      name: 'Theo phan loai',
      rows: [
        ['Phân loại', ...metricHeaders],
        ...summary.byClassification.map((bucket) => [
          analyticsClassificationLabels[bucket.key] ?? bucket.label,
          ...metricValues(bucket),
        ]),
      ],
    },
    {
      name: 'Theo nguoi dung',
      rows: [
        ['Người dùng', 'Phòng ban', 'Tổng hoạt động', ...metricHeaders],
        ...summary.byActor.map((bucket) => [
          analyticsActorLabel(bucket),
          bucket.departmentId ? departmentLabelFor(bucket.departmentId) : 'Không xác định',
          analyticsActorTotal(bucket),
          ...metricValues(bucket),
        ]),
      ],
    },
    {
      name: 'Doi soat',
      rows: [
        ['Chỉ số', 'Analytics', 'Metadata', 'Độ lệch', 'Trạng thái'],
        ...summary.reconciliation.checks.map((check) => [
          check.label,
          check.analyticsValue,
          check.metadataValue,
          check.delta,
          check.status === 'STABLE' ? 'Ổn định' : 'Cần kiểm tra',
        ]),
      ],
    },
    {
      name: 'Dung luong PB',
      rows: [
        ['Phòng ban', ...storageHeaders],
        ...summary.storage.byDepartment.map((bucket) => [
          departmentLabelFor(bucket.key),
          ...storageValues(bucket),
        ]),
      ],
    },
    {
      name: 'Dung luong phan loai',
      rows: [
        ['Phân loại', ...storageHeaders],
        ...summary.storage.byClassification.map((bucket) => [
          analyticsClassificationLabels[bucket.key] ?? bucket.label,
          ...storageValues(bucket),
        ]),
      ],
    },
    {
      name: 'Dung luong file',
      rows: [
        ['Loại file', ...storageHeaders],
        ...summary.storage.byFileType.map((bucket) => [bucket.label, ...storageValues(bucket)]),
      ],
    },
  ];
}

export function buildAnalyticsWorkbookBytes(
  summary: AnalyticsSummary,
  filters: {
    daysLabel: string;
    departmentLabel: string;
    classificationLabel: string;
    exportedAt: string;
  },
): Uint8Array {
  const sheets = analyticsWorkbookSheets(summary, filters);
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(contentTypesXml(sheets)),
    '_rels/.rels': strToU8(rootRelsXml),
    'xl/workbook.xml': strToU8(workbookXml(sheets)),
    'xl/_rels/workbook.xml.rels': strToU8(workbookRelsXml(sheets)),
    'xl/styles.xml': strToU8(workbookStylesXml),
  };
  sheets.forEach((sheet, index) => {
    const tableId = index + 1;
    const rows = ensureWorkbookTableRows(sheet.rows);
    files[`xl/worksheets/sheet${tableId}.xml`] = strToU8(worksheetXml(rows));
    files[`xl/worksheets/_rels/sheet${tableId}.xml.rels`] = strToU8(worksheetRelsXml(tableId));
    files[`xl/tables/table${tableId}.xml`] = strToU8(tableXml(rows, tableId));
  });
  return zipSync(files);
}

function downloadXlsxFile(fileName: string, content: Uint8Array): void {
  const buffer = new ArrayBuffer(content.byteLength);
  new Uint8Array(buffer).set(content);
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

const adminRoleLabels: Record<AdminRole, string> = {
  SYSTEM_ADMIN: 'System Admin',
  DEPARTMENT_ADMIN: 'Department Admin',
  EMPLOYEE: 'Nhân viên',
};

const adminRoleFilters: Array<{ value: AdminRoleFilter; label: string }> = [
  { value: 'ALL', label: 'Tất cả vai trò' },
  { value: 'SYSTEM_ADMIN', label: 'System Admin' },
  { value: 'DEPARTMENT_ADMIN', label: 'Department Admin' },
  { value: 'EMPLOYEE', label: 'Nhân viên' },
];

const adminStatusFilters: Array<{ value: AdminStatusFilter; label: string }> = [
  { value: 'ALL', label: 'Tất cả trạng thái' },
  { value: 'ACTIVE', label: 'Đang hoạt động' },
  { value: 'LOCKED', label: 'Đã khóa' },
];

const adminUserPageSizeOptions = [10, 20, 50] as const;

const adminAuditActionLabels: Record<AdminAuditEvent['action'], string> = {
  ADMIN_USER_CREATED: 'Tạo người dùng',
  ADMIN_USER_UPDATED: 'Đổi phòng ban/vai trò',
  ADMIN_USER_DISABLED: 'Khóa tài khoản',
  ADMIN_USER_ENABLED: 'Mở khóa tài khoản',
  ADMIN_USER_PASSWORD_RESET: 'Reset mật khẩu',
  DEPARTMENT_CREATED: 'T\u1ea1o ph\u00f2ng ban',
  DEPARTMENT_UPDATED: 'C\u1eadp nh\u1eadt ph\u00f2ng ban',
  DEPARTMENT_ARCHIVED: 'X\u00f3a ph\u00f2ng ban',
};

const adminAuditActionFilters: Array<{ value: AdminAuditActionFilter; label: string }> = [
  { value: 'ALL', label: 'Tất cả thao tác' },
  { value: 'ADMIN_USER_CREATED', label: 'Tạo người dùng' },
  { value: 'ADMIN_USER_UPDATED', label: 'Đổi phòng ban/vai trò' },
  { value: 'ADMIN_USER_DISABLED', label: 'Khóa tài khoản' },
  { value: 'ADMIN_USER_ENABLED', label: 'Mở khóa tài khoản' },
  { value: 'ADMIN_USER_PASSWORD_RESET', label: 'Reset mật khẩu' },
  { value: 'DEPARTMENT_CREATED', label: 'T\u1ea1o ph\u00f2ng ban' },
  { value: 'DEPARTMENT_UPDATED', label: 'C\u1eadp nh\u1eadt ph\u00f2ng ban' },
  { value: 'DEPARTMENT_ARCHIVED', label: 'X\u00f3a ph\u00f2ng ban' },
];

const adminAuditOutcomeLabels: Record<AdminAuditEvent['outcome'], string> = {
  SUCCESS: 'Thành công',
  REJECTED: 'Bị từ chối',
  FAILED: 'Thất bại',
};

const adminAuditOutcomeFilters: Array<{ value: AdminAuditOutcomeFilter; label: string }> = [
  { value: 'ALL', label: 'Tất cả kết quả' },
  { value: 'SUCCESS', label: 'Thành công' },
  { value: 'REJECTED', label: 'Bị từ chối' },
  { value: 'FAILED', label: 'Thất bại' },
];

const analyticsClassificationLabels: Record<string, string> = {
  PUBLIC: 'Công khai',
  INTERNAL: 'Nội bộ',
  CONFIDENTIAL: 'Mật',
  RESTRICTED: 'Hạn chế',
  UNKNOWN: 'Không phân loại',
};

const analyticsDayOptions: Array<{ value: AnalyticsDaysFilter; label: string }> = [
  { value: 7, label: '7 ngày gần nhất' },
  { value: 14, label: '14 ngày gần nhất' },
  { value: 30, label: '30 ngày gần nhất' },
];

const analyticsMetricColumns: Array<{ key: keyof AnalyticsSummary['totals']; label: string }> = [
  { key: 'uploadIntentCreated', label: 'Yêu cầu upload' },
  { key: 'ready', label: 'Tài liệu sẵn sàng' },
  { key: 'rejected', label: 'Bị từ chối' },
  { key: 'downloadRequested', label: 'Tải xuống' },
  { key: 'shareRequested', label: 'Yêu cầu chia sẻ' },
  { key: 'shareGranted', label: 'Chia sẻ trực tiếp' },
  { key: 'shareApproved', label: 'Chia sẻ đã duyệt' },
  { key: 'shareRejected', label: 'Chia sẻ bị từ chối' },
  { key: 'shareRevoked', label: 'Chia sẻ đã thu hồi' },
];

export function getAnalyticsSecuritySignals(summary: AnalyticsSummary): {
  rejected: number;
  shareRejected: number;
  shareRevoked: number;
  total: number;
} {
  const rejected = summary.totals.rejected;
  const shareRejected = summary.totals.shareRejected;
  const shareRevoked = summary.totals.shareRevoked;
  return {
    rejected,
    shareRejected,
    shareRevoked,
    total: rejected + shareRejected + shareRevoked,
  };
}

const defaultCreateAdminUserForm: CreateAdminUserForm = {
  email: '',
  name: '',
  departmentId: 'TECH',
  role: 'EMPLOYEE',
  password: '',
};

function primaryAdminRole(user: AdminUserRow): AdminRole {
  return (
    user.roles.find((role) => role === 'SYSTEM_ADMIN' || role === 'DEPARTMENT_ADMIN') ?? 'EMPLOYEE'
  );
}

const uploadClassifications: Array<{ value: DocumentClassification; label: string }> = [
  { value: 'INTERNAL', label: 'Nội bộ' },
  { value: 'CONFIDENTIAL', label: 'Mật' },
  { value: 'RESTRICTED', label: 'Hạn chế' },
  { value: 'PUBLIC', label: 'Công khai' },
];

const shareRequestFilters: Array<{ value: ShareRequestFilter; label: string }> = [
  { value: 'ALL', label: 'Tất cả' },
  { value: 'CONFIDENTIAL', label: 'Mật' },
  { value: 'RESTRICTED', label: 'Hạn chế' },
];
const shareReviewPageSize = 5;

const documentStatusFilters: Array<{ value: DocumentStatusFilter; label: string }> = [
  { value: 'ALL', label: 'Tất cả trạng thái' },
  { value: 'PROCESSING', label: 'Đang xử lý' },
  { value: 'READY', label: 'Sẵn sàng' },
  { value: 'BLOCKED', label: 'Bị từ chối/lỗi' },
];

const documentClassificationFilters: Array<{
  value: DocumentClassificationFilter;
  label: string;
}> = [
  { value: 'ALL', label: 'Tất cả phân loại' },
  { value: 'PUBLIC', label: 'Công khai' },
  { value: 'INTERNAL', label: 'Nội bộ' },
  { value: 'CONFIDENTIAL', label: 'Mật' },
  { value: 'RESTRICTED', label: 'Hạn chế' },
];

const documentAccessScopeFilters: Array<{ value: DocumentAccessScopeFilter; label: string }> = [
  { value: 'ALL', label: 'Tất cả phạm vi' },
  { value: 'DEPARTMENT', label: 'Phòng ban' },
  { value: 'ALL_EMPLOYEES', label: 'Toàn bộ nhân viên' },
];

const documentSortOptions: Array<{ value: DocumentSort; label: string }> = [
  { value: 'UPDATED_DESC', label: 'Mới cập nhật nhất' },
  { value: 'UPDATED_ASC', label: 'Cũ nhất' },
  { value: 'TITLE_ASC', label: 'Tên A-Z' },
  { value: 'TITLE_DESC', label: 'Tên Z-A' },
];

const documentPageSizeOptions = [10, 20, 50] as const;
const adminAuditPageSize = 10;
const bookmarkedDocumentsStorageKey = 'dms:bookmarked-documents';
const storageQuotaBytes = 50 * 1024 ** 3;

const processingStatuses = new Set<DocumentStatus>([
  'UPLOAD_PENDING',
  'UPLOADED',
  'VALIDATING',
  'SCANNING',
]);

const blockedStatuses = new Set<DocumentStatus>(['REJECTED', 'INFECTED', 'FAILED']);

function notificationToneForStatus(status: DocumentStatus): NotificationTone {
  if (status === 'READY') return 'SUCCESS';
  if (blockedStatuses.has(status)) return 'DANGER';
  return 'INFO';
}

function notificationDescriptionForDocument(document: DocumentSummary): string {
  if (document.status === 'READY') {
    return 'Tài liệu đã sẵn sàng để xem và tải xuống.';
  }
  if (document.statusReason) return document.statusReason;
  if (blockedStatuses.has(document.status)) {
    return 'Tài liệu cần được kiểm tra lại trước khi sử dụng.';
  }
  return 'Hệ thống đang xử lý và sẽ tự động cập nhật trạng thái.';
}

function readBookmarkedDocumentIds(): ReadonlySet<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(bookmarkedDocumentsStorageKey);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : []);
  } catch {
    return new Set();
  }
}

function persistBookmarkedDocumentIds(ids: ReadonlySet<string>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(bookmarkedDocumentsStorageKey, JSON.stringify([...ids]));
  } catch {
    // Bookmark state is local UI convenience only.
  }
}

function toDepartmentOption(department: DepartmentSummary): DepartmentOption {
  return {
    id: department.departmentId,
    label: department.name,
    isSystem: department.isSystem,
    documentCount: department.documentCount,
  };
}

function defaultDepartmentOptions(): DepartmentOption[] {
  return departmentOptions.map((department) => ({
    ...department,
    isSystem: true,
    documentCount: 0,
  }));
}

function departmentShortCode(departmentId: string): string {
  if (departmentId === 'TECH') return 'TE';
  return departmentId.slice(0, 2).toUpperCase();
}

function inferContentType(file: File): string {
  if (file.type) return file.type;
  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith('.pdf')) return 'application/pdf';
  if (lowerName.endsWith('.docx')) {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
  if (lowerName.endsWith('.xlsx')) {
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  }
  if (lowerName.endsWith('.png')) return 'image/png';
  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) return 'image/jpeg';
  return 'application/octet-stream';
}

export function FileTypeMark({ type }: { type: DocumentItem['type'] }) {
  return (
    <span className={`file-mark file-mark--${type.toLowerCase()}`} aria-label={`Tệp ${type}`}>
      {type}
    </span>
  );
}

/** Tạo initials từ display name (2 chữ cái cuối) */
export function toInitials(name: string): string {
  return name
    .split(' ')
    .slice(-2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
}

function AccountMenu({
  onOpenInfo,
  onOpenPassword,
  onLogout,
}: {
  onOpenInfo: () => void;
  onOpenPassword: () => void;
  onLogout: () => void;
}) {
  return (
    <div className="account-menu" role="menu" aria-label="Tài khoản">
      <button type="button" role="menuitem" onClick={onOpenInfo}>
        <CircleUserRound size={16} />
        Thông tin tài khoản
      </button>
      <button type="button" role="menuitem" onClick={onOpenPassword}>
        <KeyRound size={16} />
        Đổi mật khẩu
      </button>
      <button type="button" role="menuitem" onClick={onLogout}>
        <LogOut size={16} />
        Đăng xuất
      </button>
    </div>
  );
}

export function NavContent({
  onNavigate,
  activeView = 'OVERVIEW',
  onViewChange,
  displayName,
  departmentId,
  sharedCount = 0,
  storageUsedBytes = 0,
  storageQuotaBytes = 50 * 1024 ** 3,
  canManageSystem = false,
  canViewAnalytics = false,
  canReviewShareRequests = false,
  accountMenuOpen = false,
  onToggleAccountMenu,
  onOpenAccountInfo,
  onOpenPassword,
  onLogout,
  accountMenuContainerRef,
}: {
  onNavigate?: (view?: MainView) => void;
  activeView?: MainView;
  onViewChange?: (view: MainView) => void;
  displayName: string;
  departmentId: string;
  sharedCount?: number;
  storageUsedBytes?: number;
  storageQuotaBytes?: number;
  canManageSystem?: boolean;
  canViewAnalytics?: boolean;
  canReviewShareRequests?: boolean;
  accountMenuOpen?: boolean;
  onToggleAccountMenu?: () => void;
  onOpenAccountInfo?: () => void;
  onOpenPassword?: () => void;
  onLogout?: () => void;
  accountMenuContainerRef?: RefObject<HTMLDivElement | null> | undefined;
}) {
  const initials = toInitials(displayName);
  const canOpenAccountMenu =
    Boolean(onToggleAccountMenu) &&
    Boolean(onOpenAccountInfo) &&
    Boolean(onOpenPassword) &&
    Boolean(onLogout);
  const storagePercent =
    storageQuotaBytes > 0
      ? Math.min(100, Math.round((storageUsedBytes / storageQuotaBytes) * 100))
      : 0;
  const storageSummary = `${formatStorageGb(storageUsedBytes)} / ${formatStorageGb(
    storageQuotaBytes,
    {
      minimumFractionDigits: 0,
    },
  )} GB`;

  return (
    <>
      <div className="brand-lockup">
        <div className="brand-mark" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
        <div>
          <strong>Hồ sơ nội bộ</strong>
          <small>Document register</small>
        </div>
      </div>

      <nav aria-label="Điều hướng chính">
        <p className="nav-eyebrow">Tủ tài liệu</p>
        <ul className="nav-list">
          {navItems.map(({ label, icon: Icon, view }) => (
            <li key={label}>
              <button
                className={
                  view === activeView ||
                  (view === 'DEPARTMENTS' && activeView === 'DEPARTMENT_DOCUMENTS')
                    ? 'nav-link is-active'
                    : 'nav-link'
                }
                onClick={() => {
                  if (view) {
                    onViewChange?.(view);
                  }
                  onNavigate?.(view);
                }}
              >
                <Icon size={18} strokeWidth={1.7} />
                <span>{label}</span>
                {label === 'Được chia sẻ' && <span className="nav-count">{sharedCount}</span>}
              </button>
            </li>
          ))}
        </ul>
        {canReviewShareRequests && (
          <>
            <p className="nav-eyebrow nav-eyebrow--admin">Duyệt</p>
            <ul className="nav-list">
              <li>
                <button
                  className={activeView === 'SHARE_REVIEWS' ? 'nav-link is-active' : 'nav-link'}
                  onClick={() => {
                    onViewChange?.('SHARE_REVIEWS');
                    onNavigate?.('SHARE_REVIEWS');
                  }}
                >
                  <ShieldCheck size={18} strokeWidth={1.7} />
                  <span>Duyệt chia sẻ</span>
                </button>
              </li>
            </ul>
          </>
        )}
        {(canManageSystem || canViewAnalytics) && (
          <>
            <p className="nav-eyebrow nav-eyebrow--admin">Hệ thống</p>
            <ul className="nav-list">
              {canManageSystem && (
                <li>
                  <button
                    className={activeView === 'ADMIN' ? 'nav-link is-active' : 'nav-link'}
                    onClick={() => {
                      onViewChange?.('ADMIN');
                      onNavigate?.('ADMIN');
                    }}
                  >
                    <Settings size={18} strokeWidth={1.7} />
                    <span>Quản trị</span>
                  </button>
                </li>
              )}
              {canViewAnalytics && (
                <li>
                  <button
                    className={activeView === 'ANALYTICS' ? 'nav-link is-active' : 'nav-link'}
                    onClick={() => {
                      onViewChange?.('ANALYTICS');
                      onNavigate?.('ANALYTICS');
                    }}
                  >
                    <BarChart3 size={18} strokeWidth={1.7} />
                    <span>Phân tích</span>
                  </button>
                </li>
              )}
              {canManageSystem && (
                <li>
                  <button
                    className={activeView === 'ADMIN_AUDIT' ? 'nav-link is-active' : 'nav-link'}
                    onClick={() => {
                      onViewChange?.('ADMIN_AUDIT');
                      onNavigate?.('ADMIN_AUDIT');
                    }}
                  >
                    <History size={18} strokeWidth={1.7} />
                    <span>Lịch sử quản trị</span>
                  </button>
                </li>
              )}
            </ul>
          </>
        )}
      </nav>

      <div className="storage-note">
        <div className="storage-note__heading">
          <span>Dung lượng</span>
          <strong>{storageSummary}</strong>
        </div>
        <div className="storage-bar" aria-label={`Đã dùng ${storagePercent} phần trăm dung lượng`}>
          <span style={{ width: `${storagePercent}%` }} />
        </div>
        <small>{storagePercent}% đã sử dụng</small>
      </div>

      <div className="profile-chip-wrapper" ref={accountMenuContainerRef}>
        <button
          className="profile-chip"
          type="button"
          aria-label={
            canOpenAccountMenu
              ? `Mở menu người dùng ${displayName || initials}`
              : `Mở tài khoản ${displayName || initials}`
          }
          aria-haspopup={canOpenAccountMenu ? 'menu' : undefined}
          aria-expanded={canOpenAccountMenu ? accountMenuOpen : undefined}
          onClick={() => {
            if (canOpenAccountMenu) {
              onToggleAccountMenu?.();
              return;
            }
            onNavigate?.();
          }}
        >
          <span className="avatar">{initials}</span>
          <span>
            <strong>{displayName}</strong>
            <small>{departmentId}</small>
          </span>
          <ChevronRight size={16} />
        </button>
        {canOpenAccountMenu && accountMenuOpen && (
          <AccountMenu
            onOpenInfo={onOpenAccountInfo!}
            onOpenPassword={onOpenPassword!}
            onLogout={onLogout!}
          />
        )}
      </div>

    </>
  );
}

export function App() {
  const { currentUser, logout, updateDisplayName, changePassword } = useAuth();
  const navigate = useNavigate();
  const [activeView, setActiveView] = useState<MainView>(
    () => readPendingMainView() ?? 'OVERVIEW',
  );
  const [selectedDepartmentId, setSelectedDepartmentId] = useState<DepartmentId | null>(null);
  const [departments, setDepartments] = useState<DepartmentOption[]>(defaultDepartmentOptions);
  const [departmentsLoading, setDepartmentsLoading] = useState(false);
  const [departmentsError, setDepartmentsError] = useState('');
  const [createDepartmentOpen, setCreateDepartmentOpen] = useState(false);
  const [createDepartmentCode, setCreateDepartmentCode] = useState('');
  const [createDepartmentName, setCreateDepartmentName] = useState('');
  const [createDepartmentError, setCreateDepartmentError] = useState('');
  const [createDepartmentMessage, setCreateDepartmentMessage] = useState('');
  const [departmentSubmitting, setDepartmentSubmitting] = useState(false);
  const [openDepartmentMenuId, setOpenDepartmentMenuId] = useState<string | null>(null);
  const [editingDepartment, setEditingDepartment] = useState<DepartmentOption | null>(null);
  const [editDepartmentCode, setEditDepartmentCode] = useState('');
  const [editDepartmentName, setEditDepartmentName] = useState('');
  const [editDepartmentError, setEditDepartmentError] = useState('');
  const [deletingDepartment, setDeletingDepartment] = useState<DepartmentOption | null>(null);
  const [deleteDepartmentError, setDeleteDepartmentError] = useState('');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<DocumentStatusFilter>('ALL');
  const [classificationFilter, setClassificationFilter] =
    useState<DocumentClassificationFilter>('ALL');
  const [accessScopeFilter, setAccessScopeFilter] = useState<DocumentAccessScopeFilter>('ALL');
  const [documentSort, setDocumentSort] = useState<DocumentSort>('UPDATED_DESC');
  const [pageSize, setPageSize] = useState<(typeof documentPageSizeOptions)[number]>(10);
  const [currentPage, setCurrentPage] = useState(1);
  const [adminUsers, setAdminUsers] = useState<AdminUserRow[]>([]);
  const [adminUsersLoading, setAdminUsersLoading] = useState(false);
  const [adminUsersError, setAdminUsersError] = useState('');
  const [adminQuery, setAdminQuery] = useState('');
  const [adminDepartmentFilter, setAdminDepartmentFilter] = useState<'ALL' | DepartmentId>('ALL');
  const [adminRoleFilter, setAdminRoleFilter] = useState<AdminRoleFilter>('ALL');
  const [adminStatusFilter, setAdminStatusFilter] = useState<AdminStatusFilter>('ALL');
  const [adminUserPage, setAdminUserPage] = useState(1);
  const [adminUserPageSize, setAdminUserPageSize] = useState<AdminUserPageSize>(10);
  const [createUserOpen, setCreateUserOpen] = useState(false);
  const [createUserForm, setCreateUserForm] = useState<CreateAdminUserForm>(
    defaultCreateAdminUserForm,
  );
  const [createUserSubmitting, setCreateUserSubmitting] = useState(false);
  const [createUserError, setCreateUserError] = useState('');
  const [createUserMessage, setCreateUserMessage] = useState('');
  const [editUserForm, setEditUserForm] = useState<EditAdminUserForm | null>(null);
  const [editUserSubmitting, setEditUserSubmitting] = useState(false);
  const [editUserError, setEditUserError] = useState('');
  const [editUserMessage, setEditUserMessage] = useState('');
  const [adminAccountActionMessage, setAdminAccountActionMessage] = useState('');
  const [adminAccountActionError, setAdminAccountActionError] = useState('');
  const [adminAccountActionEmail, setAdminAccountActionEmail] = useState<string | null>(null);
  const [resetPasswordUser, setResetPasswordUser] = useState<AdminUserRow | null>(null);
  const [resetPasswordValue, setResetPasswordValue] = useState('');
  const [resetPasswordSubmitting, setResetPasswordSubmitting] = useState(false);
  const [adminAuditEvents, setAdminAuditEvents] = useState<AdminAuditEvent[]>([]);
  const [adminAuditLoading, setAdminAuditLoading] = useState(false);
  const [adminAuditError, setAdminAuditError] = useState('');
  const [adminAuditQuery, setAdminAuditQuery] = useState('');
  const [debouncedAdminAuditQuery, setDebouncedAdminAuditQuery] = useState('');
  const [adminAuditActionFilter, setAdminAuditActionFilter] =
    useState<AdminAuditActionFilter>('ALL');
  const [adminAuditOutcomeFilter, setAdminAuditOutcomeFilter] =
    useState<AdminAuditOutcomeFilter>('ALL');
  const [adminAuditPage, setAdminAuditPage] = useState(1);
  const [adminAuditCursor, setAdminAuditCursor] = useState<string | undefined>();
  const [adminAuditNextCursor, setAdminAuditNextCursor] = useState<string | undefined>();
  const [adminAuditCursorStack, setAdminAuditCursorStack] = useState<string[]>([]);
  const [analyticsSummary, setAnalyticsSummary] = useState<AnalyticsSummary | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState('');
  const [analyticsUpdatedAt, setAnalyticsUpdatedAt] = useState<string | null>(null);
  const [analyticsDays, setAnalyticsDays] = useState<AnalyticsDaysFilter>(7);
  const [analyticsDepartmentId, setAnalyticsDepartmentId] = useState('');
  const [analyticsClassification, setAnalyticsClassification] = useState('');
  const [analyticsDrilldown, setAnalyticsDrilldown] = useState<AnalyticsDrilldownSelection | null>(
    null,
  );
  const [analyticsEvents, setAnalyticsEvents] = useState<AnalyticsEventDetail[]>([]);
  const [analyticsEventsLoading, setAnalyticsEventsLoading] = useState(false);
  const [analyticsEventsError, setAnalyticsEventsError] = useState('');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadClassification, setUploadClassification] =
    useState<DocumentClassification>('INTERNAL');
  const [uploadAccessScope, setUploadAccessScope] = useState<DocumentAccessScope>('DEPARTMENT');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadError, setUploadError] = useState('');
  const [uploadMessage, setUploadMessage] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const [documentSummaries, setDocumentSummaries] = useState<DocumentSummary[]>([]);
  const [documentsLoading, setDocumentsLoading] = useState(true);
  const [lastDocumentsUpdatedAt, setLastDocumentsUpdatedAt] = useState<string | null>(null);
  const [documentsError, setDocumentsError] = useState('');
  const [downloadError, setDownloadError] = useState('');
  const [downloadingDocumentId, setDownloadingDocumentId] = useState<string | null>(null);
  const [shareRequests, setShareRequests] = useState<DepartmentShareRequestSummary[]>([]);
  const [shareRequestsError, setShareRequestsError] = useState('');
  const [shareReviewMessage, setShareReviewMessage] = useState('');
  const [reviewingShareRequestId, setReviewingShareRequestId] = useState<string | null>(null);
  const [shareRequestFilter, setShareRequestFilter] = useState<ShareRequestFilter>('ALL');
  const [shareRequestPage, setShareRequestPage] = useState(1);
  const [rejectingShareRequest, setRejectingShareRequest] =
    useState<DepartmentShareRequestSummary | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [rejectionError, setRejectionError] = useState('');
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [accountMenuAnchor, setAccountMenuAnchor] = useState<AccountMenuAnchor>('header');
  const [accountDialog, setAccountDialog] = useState<AccountDialog | null>(null);
  const [accountDisplayNameInput, setAccountDisplayNameInput] = useState('');
  const [accountProfileSubmitting, setAccountProfileSubmitting] = useState(false);
  const [accountProfileMessage, setAccountProfileMessage] = useState('');
  const [accountProfileError, setAccountProfileError] = useState('');
  const [passwordForm, setPasswordForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [passwordSubmitting, setPasswordSubmitting] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [seenNotificationIds, setSeenNotificationIds] =
    useState<ReadonlySet<string>>(readSeenNotificationIds);
  const [bookmarkedDocumentIds, setBookmarkedDocumentIds] =
    useState<ReadonlySet<string>>(readBookmarkedDocumentIds);
  const [selectedDocumentIds, setSelectedDocumentIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [openDocumentMenuId, setOpenDocumentMenuId] = useState<string | null>(null);
  const [shareDialogDocument, setShareDialogDocument] = useState<DocumentItem | null>(null);
  const [inlineShareDepartmentId, setInlineShareDepartmentId] = useState('');
  const [inlineShareSubmitting, setInlineShareSubmitting] = useState(false);
  const [inlineShareMessage, setInlineShareMessage] = useState('');
  const [inlineShareError, setInlineShareError] = useState('');
  const shareReviewPanelRef = useRef<HTMLElement | null>(null);
  const analyticsDrilldownPanelRef = useRef<HTMLElement | null>(null);
  const documentMenuRef = useRef<HTMLDivElement | null>(null);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);
  const shareDepartmentSelectRef = useRef<HTMLSelectElement | null>(null);
  const adminAuditRequestSeqRef = useRef(0);
  const analyticsEventsRequestSeqRef = useRef(0);

  function toggleAccountMenu(anchor: AccountMenuAnchor): void {
    setAccountMenuAnchor(anchor);
    setAccountMenuOpen((open) => (accountMenuAnchor === anchor ? !open : true));
  }

  // currentUser luôn có giá trị khi App được render (ProtectedRoute đảm bảo điều này)
  const displayName = currentUser?.displayName ?? '';
  const departmentId = currentUser?.departmentId ?? '';
  const allDepartmentOptions = departments;
  const departmentLabelById = useCallback(
    (id: string) =>
      allDepartmentOptions.find((department) => department.id === id)?.label ??
      departmentLabelFor(id),
    [allDepartmentOptions],
  );
  const departmentLabel =
    departmentLabelById(departmentId);
  const accountRoleLabel =
    currentUser?.roles.map((role) => adminRoleLabels[role]).join(', ') || 'Nhân viên';
  const canPublishToAllEmployees = currentUser?.roles.includes('SYSTEM_ADMIN') ?? false;
  const canManageSystem = currentUser?.roles.includes('SYSTEM_ADMIN') ?? false;
  const canViewAnalytics =
    currentUser?.roles.some((role) => role === 'SYSTEM_ADMIN' || role === 'DEPARTMENT_ADMIN') ??
    false;
  const canReviewShareRequests =
    currentUser?.roles.some((role) => role === 'DEPARTMENT_ADMIN' || role === 'SYSTEM_ADMIN') ??
    false;
  const initials = toInitials(displayName);
  const isOverviewView = activeView === 'OVERVIEW';
  const isSharedView = activeView === 'SHARED_DOCUMENTS';
  const isRecentView = activeView === 'RECENT_DOCUMENTS';
  const isBookmarkedView = activeView === 'BOOKMARKED_DOCUMENTS';
  const isDepartmentsView = activeView === 'DEPARTMENTS';
  const isDepartmentView = activeView === 'DEPARTMENT_DOCUMENTS';
  const isShareReviewsView = activeView === 'SHARE_REVIEWS';
  const isAdminView = activeView === 'ADMIN';
  const isAdminAuditView = activeView === 'ADMIN_AUDIT';
  const isAnalyticsView = activeView === 'ANALYTICS';
  const effectiveAnalyticsDepartmentId = canManageSystem ? analyticsDepartmentId : departmentId;
  const selectedDepartmentLabel =
    allDepartmentOptions.find((department) => department.id === selectedDepartmentId)?.label ??
    'phòng ban';
  const documentViewContext = isSharedView
    ? 'Đang xem tài liệu được chia sẻ với bạn'
    : isRecentView
      ? 'Đang xem tài liệu cập nhật gần đây'
      : isBookmarkedView
        ? 'Đang xem tài liệu đã đánh dấu'
        : isDepartmentView
          ? `Đang xem tài liệu phòng ${selectedDepartmentLabel}`
          : 'Đang xem tất cả tài liệu';
  const pageKicker = isOverviewView
    ? 'Thứ sáu · 19 tháng 6'
    : isAdminView || isAdminAuditView || isAnalyticsView
      ? 'Quản trị'
      : 'Kho tài liệu';
  const pageTitle = isOverviewView
    ? 'Tài liệu cần bạn chú ý'
    : isSharedView
      ? 'Được chia sẻ với tôi'
      : isRecentView
        ? 'Gần đây'
          : isBookmarkedView
            ? 'Đã đánh dấu'
            : isDepartmentsView
              ? 'Phòng ban'
              : isAdminView
                ? 'Quản trị hệ thống'
                : isAdminAuditView
                  ? 'Lịch sử quản trị'
                  : isAnalyticsView
                    ? 'Phân tích hệ thống'
                    : isDepartmentView
                      ? `Tài liệu phòng ${selectedDepartmentLabel}`
                      : 'Tất cả tài liệu';
  const pageDescription = isOverviewView
    ? ''
    : isSharedView
      ? 'Các tài liệu bạn có quyền xem nhờ phạm vi chia sẻ.'
      : isRecentView
        ? 'Các tài liệu vừa được cập nhật, kiểm tra hoặc xử lý gần đây.'
          : isBookmarkedView
            ? 'Các tài liệu bạn đã lưu lại để truy cập nhanh.'
            : isDepartmentsView
              ? 'Chọn phòng ban để xem tài liệu theo phạm vi quyền truy cập của bạn.'
              : isAdminView
                ? ''
                : isAdminAuditView
                  ? 'Theo dõi các thao tác quản trị tài khoản nội bộ gần nhất.'
                  : isAnalyticsView
                    ? 'Theo dõi xu hướng upload, tải xuống, chia sẻ và kiểm tra an toàn.'
                    : isDepartmentView
                      ? `Danh sách tài liệu thuộc phòng ${selectedDepartmentLabel}.`
                      : '';
  const analyticsSecuritySignals = analyticsSummary
    ? getAnalyticsSecuritySignals(analyticsSummary)
    : null;
  const analyticsFilterContext = useMemo(() => {
    const daysLabel =
      analyticsDayOptions.find((option) => option.value === analyticsDays)?.label ??
      `${analyticsDays} ngày gần nhất`;
    const departmentLabel = effectiveAnalyticsDepartmentId
      ? departmentLabelFor(effectiveAnalyticsDepartmentId)
      : 'Tất cả phòng ban';
    const classificationLabel = analyticsClassification
      ? (analyticsClassificationLabels[analyticsClassification] ?? analyticsClassification)
      : 'Tất cả phân loại';
    return `${daysLabel} · ${departmentLabel} · ${classificationLabel}`;
  }, [analyticsClassification, analyticsDays, effectiveAnalyticsDepartmentId]);
  const viewDocumentSummaries = useMemo(
    () =>
      isSharedView
        ? documentSummaries.filter((document) => isSharedDocument(document, departmentId))
        : isBookmarkedView
          ? documentSummaries.filter((document) => bookmarkedDocumentIds.has(document.documentId))
          : isDepartmentView && selectedDepartmentId
            ? documentSummaries.filter((document) => document.departmentId === selectedDepartmentId)
            : documentSummaries,
    [
      bookmarkedDocumentIds,
      departmentId,
      documentSummaries,
      isBookmarkedView,
      isDepartmentView,
      isSharedView,
      selectedDepartmentId,
    ],
  );
  const documents = useMemo(
    () => viewDocumentSummaries.map(toDocumentItem),
    [viewDocumentSummaries],
  );
  const processingCount = documentSummaries.filter((document) =>
    hasProcessingDocuments([document]),
  ).length;
  const departmentCounts = useMemo(
    () =>
      allDepartmentOptions.reduce((counts, department) => {
        const localDocumentCount = documentSummaries.filter(
            (document) => document.departmentId === department.id,
          ).length;
        return {
          ...counts,
          [department.id]: Math.max(department.documentCount, localDocumentCount),
        };
      }, {} as Record<DepartmentId, number>),
    [allDepartmentOptions, documentSummaries],
  );
  const sharedDocumentCount = documentSummaries.filter((document) =>
    isSharedDocument(document, departmentId),
  ).length;
  const filteredAdminUsers = useMemo(() => {
    const normalized = adminQuery.trim().toLocaleLowerCase('vi');
    return adminUsers.filter(
      (user) =>
        (!normalized ||
          [
            user.name,
            user.email,
            user.departmentId,
            ...user.roles.map((role) => adminRoleLabels[role]),
          ]
            .join(' ')
            .toLocaleLowerCase('vi')
            .includes(normalized)) &&
        (adminDepartmentFilter === 'ALL' || user.departmentId === adminDepartmentFilter) &&
        (adminRoleFilter === 'ALL' || user.roles.includes(adminRoleFilter)) &&
        (adminStatusFilter === 'ALL' ||
          (adminStatusFilter === 'ACTIVE' ? user.enabled : !user.enabled)),
    );
  }, [adminDepartmentFilter, adminQuery, adminRoleFilter, adminStatusFilter, adminUsers]);
  const totalAdminUserPages = Math.max(1, Math.ceil(filteredAdminUsers.length / adminUserPageSize));
  const adminUserPageStart =
    filteredAdminUsers.length === 0 ? 0 : (adminUserPage - 1) * adminUserPageSize;
  const adminUserPageEnd = Math.min(adminUserPage * adminUserPageSize, filteredAdminUsers.length);
  const paginatedAdminUsers = useMemo(
    () =>
      filteredAdminUsers.slice(
        (adminUserPage - 1) * adminUserPageSize,
        adminUserPage * adminUserPageSize,
      ),
    [adminUserPage, adminUserPageSize, filteredAdminUsers],
  );
  const adminStats = useMemo(
    () => ({
      total: adminUsers.length,
      systemAdmins: adminUsers.filter((user) => user.roles.includes('SYSTEM_ADMIN')).length,
      departmentAdmins: adminUsers.filter((user) => user.roles.includes('DEPARTMENT_ADMIN')).length,
      employees: adminUsers.filter((user) => user.roles.includes('EMPLOYEE')).length,
      active: adminUsers.filter((user) => user.enabled).length,
      locked: adminUsers.filter((user) => !user.enabled).length,
    }),
    [adminUsers],
  );
  const adminAuditFiltersActive =
    adminAuditQuery.trim() !== '' ||
    adminAuditActionFilter !== 'ALL' ||
    adminAuditOutcomeFilter !== 'ALL';
  const displayedAdminAuditEvents = useMemo(() => {
    const normalized = adminAuditQuery.trim().toLocaleLowerCase('vi');
    return adminAuditEvents.filter((event) => {
      const searchable = [
        event.actorEmail,
        event.actorId,
        event.targetEmail,
        event.targetDepartmentId,
        ...(event.targetRoles?.map((role) => adminRoleLabels[role]) ?? []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLocaleLowerCase('vi');

      return (
        (!normalized || searchable.includes(normalized)) &&
        (adminAuditActionFilter === 'ALL' || event.action === adminAuditActionFilter) &&
        (adminAuditOutcomeFilter === 'ALL' || event.outcome === adminAuditOutcomeFilter)
      );
    });
  }, [adminAuditActionFilter, adminAuditEvents, adminAuditOutcomeFilter, adminAuditQuery]);
  const storageUsedBytes = documentSummaries.reduce(
    (total, document) => total + document.sizeBytes,
    0,
  );
  const dashboardActivities = useMemo<DashboardActivity[]>(
    () =>
      [...documentSummaries]
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
        .slice(0, 4)
        .map((document) => ({
          time: formatActivityTime(document.updatedAt),
          action: activityActionForStatus(document.status),
          target: document.title,
        })),
    [documentSummaries],
  );
  const filteredShareRequests = useMemo(() => {
    if (shareRequestFilter === 'ALL') return shareRequests;
    return shareRequests.filter((request) => request.classification === shareRequestFilter);
  }, [shareRequestFilter, shareRequests]);
  const shareReviewTotalPages = Math.max(
    1,
    Math.ceil(filteredShareRequests.length / shareReviewPageSize),
  );
  const shareReviewCurrentPage = Math.min(shareRequestPage, shareReviewTotalPages);
  const shareReviewStartIndex =
    filteredShareRequests.length === 0
      ? 0
      : (shareReviewCurrentPage - 1) * shareReviewPageSize;
  const shareReviewEndIndex = Math.min(
    shareReviewCurrentPage * shareReviewPageSize,
    filteredShareRequests.length,
  );
  const paginatedShareRequests = filteredShareRequests.slice(
    shareReviewStartIndex,
    shareReviewEndIndex,
  );

  const refreshDocuments = useCallback(async (showLoading = false): Promise<void> => {
    if (showLoading) setDocumentsLoading(true);
    try {
      const items = await listDocuments();
      setDocumentSummaries(items);
      setLastDocumentsUpdatedAt(new Date().toISOString());
      setDocumentsError('');
    } catch {
      setDocumentsError('Không thể cập nhật danh sách tài liệu. Vui lòng thử lại.');
    } finally {
      if (showLoading) setDocumentsLoading(false);
    }
  }, []);

  const refreshDepartments = useCallback(async (): Promise<void> => {
    setDepartmentsLoading(true);
    try {
      const items = await listDepartments();
      setDepartments(items.map(toDepartmentOption));
      setDepartmentsError('');
    } catch {
      setDepartments(defaultDepartmentOptions());
      setDepartmentsError('KhÃ´ng thá»ƒ táº£i danh má»¥c phÃ²ng ban. Vui lÃ²ng thá»­ láº¡i.');
    } finally {
      setDepartmentsLoading(false);
    }
  }, []);

  const refreshAdminUsers = useCallback(async (): Promise<void> => {
    if (!canManageSystem) {
      setAdminUsers([]);
      setAdminUsersError('');
      return;
    }

    setAdminUsersLoading(true);
    try {
      const items = await listAdminUsers();
      setAdminUsers(items.map(toAdminUserRow));
      setAdminUsersError('');
    } catch {
      setAdminUsersError('Không thể tải danh sách người dùng từ Cognito. Vui lòng thử lại.');
    } finally {
      setAdminUsersLoading(false);
    }
  }, [canManageSystem]);

  const refreshAdminAuditEvents = useCallback(
    async (cursor?: string): Promise<void> => {
      if (!canManageSystem) {
        setAdminAuditEvents([]);
        setAdminAuditError('');
        setAdminAuditCursor(undefined);
        setAdminAuditNextCursor(undefined);
        setAdminAuditCursorStack([]);
        return;
      }

      setAdminAuditLoading(true);
      const requestSeq = ++adminAuditRequestSeqRef.current;
      try {
        const input: ListAdminAuditEventsInput = {
          limit: adminAuditPageSize,
        };
        if (cursor) input.cursor = cursor;
        const normalizedQuery = debouncedAdminAuditQuery.trim();
        if (normalizedQuery) input.query = normalizedQuery;
        if (adminAuditActionFilter !== 'ALL') input.action = adminAuditActionFilter;
        if (adminAuditOutcomeFilter !== 'ALL') input.outcome = adminAuditOutcomeFilter;

        const response = await listAdminAuditEvents(input);
        if (requestSeq !== adminAuditRequestSeqRef.current) return;
        setAdminAuditEvents(response.items);
        setAdminAuditCursor(cursor);
        setAdminAuditNextCursor(response.nextCursor);
        setAdminAuditError('');
      } catch {
        if (requestSeq !== adminAuditRequestSeqRef.current) return;
        setAdminAuditError('Không thể tải lịch sử quản trị. Vui lòng thử lại.');
      } finally {
        if (requestSeq === adminAuditRequestSeqRef.current) setAdminAuditLoading(false);
      }
    },
    [adminAuditActionFilter, adminAuditOutcomeFilter, canManageSystem, debouncedAdminAuditQuery],
  );

  const refreshAnalyticsSummary = useCallback(async (): Promise<void> => {
    if (!canViewAnalytics) {
      setAnalyticsSummary(null);
      setAnalyticsError('');
      return;
    }

    setAnalyticsLoading(true);
    try {
      const filters: {
        days: AnalyticsDaysFilter;
        departmentId?: string;
        classification?: string;
      } = { days: analyticsDays };
      if (effectiveAnalyticsDepartmentId) filters.departmentId = effectiveAnalyticsDepartmentId;
      if (analyticsClassification) filters.classification = analyticsClassification;
      const summary = await getAnalyticsSummary(filters);
      setAnalyticsSummary(summary);
      setAnalyticsUpdatedAt(new Date().toISOString());
      setAnalyticsError('');
    } catch {
      setAnalyticsError('Không thể tải dữ liệu phân tích. Vui lòng thử lại.');
    } finally {
      setAnalyticsLoading(false);
    }
  }, [analyticsClassification, analyticsDays, canViewAnalytics, effectiveAnalyticsDepartmentId]);

  const exportAnalyticsSummary = useCallback((): void => {
    if (!analyticsSummary) return;
    const daysLabel =
      analyticsDayOptions.find((option) => option.value === analyticsDays)?.label ??
      `${analyticsDays} ngày gần nhất`;
    const departmentLabel = effectiveAnalyticsDepartmentId
      ? departmentLabelFor(effectiveAnalyticsDepartmentId)
      : 'Tất cả phòng ban';
    const classificationLabel = analyticsClassification
      ? (analyticsClassificationLabels[analyticsClassification] ?? analyticsClassification)
      : 'Tất cả phân loại';
    const csv = buildAnalyticsCsv(analyticsSummary, {
      daysLabel,
      departmentLabel,
      classificationLabel,
      exportedAt: new Date().toLocaleString('vi-VN'),
    });
    downloadCsvFile(`phan-tich-dms-${new Date().toISOString().slice(0, 10)}.csv`, csv);
  }, [analyticsClassification, analyticsDays, effectiveAnalyticsDepartmentId, analyticsSummary]);

  const exportAnalyticsWorkbook = useCallback((): void => {
    if (!analyticsSummary) return;
    const daysLabel =
      analyticsDayOptions.find((option) => option.value === analyticsDays)?.label ??
      `${analyticsDays} ngày gần nhất`;
    const departmentLabel = effectiveAnalyticsDepartmentId
      ? departmentLabelFor(effectiveAnalyticsDepartmentId)
      : 'Tất cả phòng ban';
    const classificationLabel = analyticsClassification
      ? (analyticsClassificationLabels[analyticsClassification] ?? analyticsClassification)
      : 'Tất cả phân loại';
    const workbook = buildAnalyticsWorkbookBytes(analyticsSummary, {
      daysLabel,
      departmentLabel,
      classificationLabel,
      exportedAt: new Date().toLocaleString('vi-VN'),
    });
    downloadXlsxFile(`phan-tich-dms-${new Date().toISOString().slice(0, 10)}.xlsx`, workbook);
  }, [analyticsClassification, analyticsDays, effectiveAnalyticsDepartmentId, analyticsSummary]);

  const openAnalyticsMetricDrilldown = useCallback(
    (key: AnalyticsDrilldownMetricKey): void => {
      if (!analyticsSummary) return;
      setAnalyticsDrilldown(
        analyticsMetricDrilldown(analyticsSummary, key, analyticsFilterContext),
      );
    },
    [analyticsFilterContext, analyticsSummary],
  );

  const openAnalyticsBucketDrilldown = useCallback(
    (selection: AnalyticsDrilldownSelection): void => {
      setAnalyticsDrilldown(selection);
    },
    [],
  );

  useEffect(() => {
    setAdminUserPage(1);
  }, [adminDepartmentFilter, adminQuery, adminRoleFilter, adminStatusFilter, adminUserPageSize]);

  useEffect(() => {
    if (adminUserPage > totalAdminUserPages) {
      setAdminUserPage(totalAdminUserPages);
    }
  }, [adminUserPage, totalAdminUserPages]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedAdminAuditQuery(adminAuditQuery);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [adminAuditQuery]);

  const closeCreateUserModal = useCallback(() => {
    if (createUserSubmitting) return;
    setCreateUserOpen(false);
    setCreateUserForm(defaultCreateAdminUserForm);
    setCreateUserError('');
  }, [createUserSubmitting]);

  const submitCreateUser = useCallback(
    async (event: FormEvent<HTMLFormElement>): Promise<void> => {
      event.preventDefault();
      if (!canManageSystem) return;

      setCreateUserSubmitting(true);
      setCreateUserError('');
      setCreateUserMessage('');
      try {
        const created = await createAdminUser({
          email: createUserForm.email,
          name: createUserForm.name,
          departmentId: createUserForm.departmentId,
          role: createUserForm.role,
          password: createUserForm.password,
        });
        setCreateUserMessage(`Đã tạo người dùng ${created.email}.`);
        setCreateUserOpen(false);
        setCreateUserForm(defaultCreateAdminUserForm);
        await refreshAdminUsers();
      } catch (err) {
        setCreateUserError(
          err instanceof Error ? err.message : 'Không thể tạo người dùng. Vui lòng thử lại.',
        );
      } finally {
        setCreateUserSubmitting(false);
      }
    },
    [canManageSystem, createUserForm, refreshAdminUsers],
  );

  const openEditUserModal = useCallback((user: AdminUserRow) => {
    setEditUserForm({
      email: user.email,
      name: user.name,
      departmentId: departmentOptions.some((department) => department.id === user.departmentId)
        ? (user.departmentId as DepartmentId)
        : 'TECH',
      role: primaryAdminRole(user),
    });
    setEditUserError('');
    setEditUserMessage('');
  }, []);

  const closeEditUserModal = useCallback(() => {
    if (editUserSubmitting) return;
    setEditUserForm(null);
    setEditUserError('');
  }, [editUserSubmitting]);

  const submitEditUser = useCallback(
    async (event: FormEvent<HTMLFormElement>): Promise<void> => {
      event.preventDefault();
      if (!canManageSystem || !editUserForm) return;

      setEditUserSubmitting(true);
      setEditUserError('');
      setEditUserMessage('');
      try {
        const updated = await updateAdminUser({
          email: editUserForm.email,
          departmentId: editUserForm.departmentId,
          role: editUserForm.role,
        });
        setEditUserMessage(
          `Đã cập nhật người dùng ${updated.email}. Phiên cũ đã bị thu hồi, người dùng cần đăng nhập lại để nhận quyền mới.`,
        );
        setEditUserForm(null);
        await refreshAdminUsers();
      } catch (err) {
        setEditUserError(
          err instanceof Error ? err.message : 'Không thể cập nhật người dùng. Vui lòng thử lại.',
        );
      } finally {
        setEditUserSubmitting(false);
      }
    },
    [canManageSystem, editUserForm, refreshAdminUsers],
  );

  const runAccountStatusAction = useCallback(
    async (user: AdminUserRow): Promise<void> => {
      if (!canManageSystem) return;
      const action = user.enabled ? 'DISABLE' : 'ENABLE';
      setAdminAccountActionEmail(user.email);
      setAdminAccountActionError('');
      setAdminAccountActionMessage('');
      try {
        const updated = await runAdminUserAction({ email: user.email, action });
        setAdminAccountActionMessage(
          action === 'DISABLE'
            ? `Đã khóa tài khoản ${updated.email} và thu hồi phiên đăng nhập hiện có.`
            : `Đã mở khóa tài khoản ${updated.email}.`,
        );
        await refreshAdminUsers();
      } catch (err) {
        setAdminAccountActionError(
          err instanceof Error
            ? err.message
            : 'Không thể thực hiện thao tác tài khoản. Vui lòng thử lại.',
        );
      } finally {
        setAdminAccountActionEmail(null);
      }
    },
    [canManageSystem, refreshAdminUsers],
  );

  const closeResetPasswordModal = useCallback(() => {
    if (resetPasswordSubmitting) return;
    setResetPasswordUser(null);
    setResetPasswordValue('');
    setAdminAccountActionError('');
  }, [resetPasswordSubmitting]);

  const submitResetPassword = useCallback(
    async (event: FormEvent<HTMLFormElement>): Promise<void> => {
      event.preventDefault();
      if (!canManageSystem || !resetPasswordUser) return;

      setResetPasswordSubmitting(true);
      setAdminAccountActionError('');
      setAdminAccountActionMessage('');
      try {
        const updated = await runAdminUserAction({
          email: resetPasswordUser.email,
          action: 'RESET_PASSWORD',
          password: resetPasswordValue,
        });
        setAdminAccountActionMessage(
          `Đã reset mật khẩu cho ${updated.email} và thu hồi phiên đăng nhập hiện có.`,
        );
        setResetPasswordUser(null);
        setResetPasswordValue('');
        await refreshAdminUsers();
      } catch (err) {
        setAdminAccountActionError(
          err instanceof Error ? err.message : 'Không thể reset mật khẩu. Vui lòng thử lại.',
        );
      } finally {
        setResetPasswordSubmitting(false);
      }
    },
    [canManageSystem, refreshAdminUsers, resetPasswordUser, resetPasswordValue],
  );

  useEffect(() => {
    void refreshDocuments(true);
  }, [refreshDocuments]);

  useEffect(() => {
    void refreshDepartments();
  }, [refreshDepartments]);

  useEffect(() => {
    if (isAdminView && canManageSystem) {
      void refreshAdminUsers();
    }
  }, [canManageSystem, isAdminView, refreshAdminUsers]);

  useEffect(() => {
    if (isAdminAuditView && canManageSystem) {
      setAdminAuditPage(1);
      setAdminAuditCursorStack([]);
      void refreshAdminAuditEvents(undefined);
    }
  }, [canManageSystem, isAdminAuditView, refreshAdminAuditEvents]);

  useEffect(() => {
    if (isAnalyticsView && canViewAnalytics) {
      void refreshAnalyticsSummary();
    }
  }, [canViewAnalytics, isAnalyticsView, refreshAnalyticsSummary]);

  useEffect(() => {
    setAnalyticsDrilldown(null);
  }, [analyticsClassification, analyticsDays, analyticsDepartmentId]);

  useEffect(() => {
    if (!analyticsDrilldown) return;
    window.requestAnimationFrame(() => {
      analyticsDrilldownPanelRef.current?.scrollIntoView?.({
        behavior: 'smooth',
        block: 'start',
      });
    });
  }, [analyticsDrilldown]);

  useEffect(() => {
    if (!analyticsDrilldown || !canViewAnalytics) {
      analyticsEventsRequestSeqRef.current += 1;
      setAnalyticsEvents([]);
      setAnalyticsEventsError('');
      setAnalyticsEventsLoading(false);
      return;
    }

    const requestSeq = ++analyticsEventsRequestSeqRef.current;
    setAnalyticsEventsLoading(true);
    setAnalyticsEventsError('');
    const filters: {
      days: AnalyticsDaysFilter;
      departmentId?: string;
      classification?: string;
      eventType?: AnalyticsEventType;
      date?: string;
      actorEmail?: string;
      limit: number;
    } = {
      days: analyticsDays,
      limit: 20,
    };
    const departmentId = canManageSystem
      ? (analyticsDrilldown.departmentId ?? effectiveAnalyticsDepartmentId)
      : effectiveAnalyticsDepartmentId;
    const classification = analyticsDrilldown.classification ?? analyticsClassification;
    if (departmentId) filters.departmentId = departmentId;
    if (classification) filters.classification = classification;
    if (analyticsDrilldown.eventType) filters.eventType = analyticsDrilldown.eventType;
    if (analyticsDrilldown.date) filters.date = analyticsDrilldown.date;
    if (analyticsDrilldown.actorEmail) filters.actorEmail = analyticsDrilldown.actorEmail;

    void getAnalyticsEvents(filters)
      .then((response) => {
        if (requestSeq !== analyticsEventsRequestSeqRef.current) return;
        setAnalyticsEvents(response.items);
      })
      .catch(() => {
        if (requestSeq !== analyticsEventsRequestSeqRef.current) return;
        setAnalyticsEventsError('Không thể tải event chi tiết. Vui lòng thử lại.');
      })
      .finally(() => {
        if (requestSeq === analyticsEventsRequestSeqRef.current) {
          setAnalyticsEventsLoading(false);
        }
      });
  }, [
    analyticsClassification,
    analyticsDays,
    analyticsDrilldown,
    canManageSystem,
    canViewAnalytics,
    effectiveAnalyticsDepartmentId,
  ]);

  useEffect(() => {
    if (!hasProcessingDocuments(documentSummaries)) return;
    const timer = window.setInterval(() => void refreshDocuments(), 5000);
    return () => window.clearInterval(timer);
  }, [documentSummaries, refreshDocuments]);

  const refreshShareRequests = useCallback(async (): Promise<void> => {
    if (!canReviewShareRequests) {
      setShareRequests([]);
      setShareReviewMessage('');
      setRejectingShareRequest(null);
      return;
    }
    try {
      setShareRequests(await listPendingShareRequests());
      setShareRequestsError('');
    } catch {
      setShareRequestsError('Không thể tải yêu cầu chia sẻ chờ duyệt.');
    }
  }, [canReviewShareRequests]);

  useEffect(() => {
    void refreshShareRequests();
  }, [refreshShareRequests]);

  useEffect(() => {
    if (!canPublishToAllEmployees && uploadAccessScope !== 'DEPARTMENT') {
      setUploadAccessScope('DEPARTMENT');
    }
  }, [canPublishToAllEmployees, uploadAccessScope]);

  useEffect(() => {
    if (
      (!canManageSystem && (activeView === 'ADMIN' || activeView === 'ADMIN_AUDIT')) ||
      (!canViewAnalytics && activeView === 'ANALYTICS') ||
      (!canReviewShareRequests && activeView === 'SHARE_REVIEWS')
    ) {
      setActiveView('OVERVIEW');
    }
  }, [activeView, canManageSystem, canReviewShareRequests, canViewAnalytics]);

  useEffect(() => {
    if (activeView === 'RECENT_DOCUMENTS' && documentSort !== 'UPDATED_DESC') {
      setDocumentSort('UPDATED_DESC');
    }
  }, [activeView, documentSort]);

  const filteredDocuments = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase('vi');
    return documents.filter(
      (document) =>
        (!normalized ||
          [
            document.title,
            document.department,
            document.owner,
            document.type,
            document.classification,
            accessScopeLabels[document.accessScope],
            statusLabels[document.status],
            document.statusReason ?? '',
          ]
            .join(' ')
            .toLocaleLowerCase('vi')
            .includes(normalized)) &&
        (statusFilter === 'ALL' ||
          (statusFilter === 'PROCESSING' && processingStatuses.has(document.status)) ||
          (statusFilter === 'READY' && document.status === 'READY') ||
          (statusFilter === 'BLOCKED' && blockedStatuses.has(document.status))) &&
        (classificationFilter === 'ALL' ||
          classificationLabels[classificationFilter] === document.classification) &&
        (accessScopeFilter === 'ALL' || accessScopeFilter === document.accessScope),
    );
  }, [accessScopeFilter, classificationFilter, documents, query, statusFilter]);

  const sortedDocuments = useMemo(() => {
    return [...filteredDocuments].sort((left, right) => {
      if (documentSort === 'TITLE_ASC' || documentSort === 'TITLE_DESC') {
        const comparison = left.title.localeCompare(right.title, 'vi', { sensitivity: 'base' });
        return documentSort === 'TITLE_ASC' ? comparison : -comparison;
      }

      const leftTime = new Date(left.updatedAt).getTime();
      const rightTime = new Date(right.updatedAt).getTime();
      const normalizedLeftTime = Number.isNaN(leftTime) ? 0 : leftTime;
      const normalizedRightTime = Number.isNaN(rightTime) ? 0 : rightTime;
      const comparison = normalizedLeftTime - normalizedRightTime;
      return documentSort === 'UPDATED_ASC' ? comparison : -comparison;
    });
  }, [documentSort, filteredDocuments]);

  const totalPages = Math.max(1, Math.ceil(sortedDocuments.length / pageSize));
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const pageStartIndex = sortedDocuments.length === 0 ? 0 : (safeCurrentPage - 1) * pageSize;
  const pageEndIndex = Math.min(pageStartIndex + pageSize, sortedDocuments.length);
  const paginatedDocuments = sortedDocuments.slice(pageStartIndex, pageEndIndex);
  const selectedDocuments = sortedDocuments.filter((document) =>
    selectedDocumentIds.has(document.id),
  );
  const selectedReadyDocument =
    selectedDocuments.length === 1 && selectedDocuments[0]?.status === 'READY'
      ? selectedDocuments[0]
      : null;
  const currentPageDocumentIds = paginatedDocuments.map((document) => document.id);
  const currentPageSelectableCount = currentPageDocumentIds.length;
  const currentPageSelectedCount = currentPageDocumentIds.filter((documentId) =>
    selectedDocumentIds.has(documentId),
  ).length;
  const currentPageSelectionState =
    currentPageSelectableCount > 0 && currentPageSelectedCount === currentPageSelectableCount
      ? true
      : currentPageSelectedCount > 0
        ? 'mixed'
        : false;
  const notifications = useMemo<AppNotification[]>(() => {
    const shareNotifications: AppNotification[] = canReviewShareRequests
      ? shareRequests.slice(0, 5).map((request) => ({
          id: `share-${request.shareRequestId}`,
          title: 'Yêu cầu chia sẻ chờ duyệt',
          description: `${request.title} từ ${request.sourceDepartmentId} đến ${request.targetDepartmentId}`,
          meta: formatUpdatedAt(request.createdAt),
          tone: 'WARNING',
          target: { type: 'SHARE_REVIEW' },
        }))
      : [];

    const documentNotifications: AppNotification[] = [...documentSummaries]
      .filter(
        (document) =>
          document.status === 'READY' ||
          processingStatuses.has(document.status) ||
          blockedStatuses.has(document.status),
      )
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
      .slice(0, 8)
      .map((document) => ({
        id: `document-${document.documentId}-${document.status}`,
        title:
          document.status === 'READY'
            ? 'Tài liệu đã sẵn sàng'
            : blockedStatuses.has(document.status)
              ? 'Tài liệu cần chú ý'
              : 'Tài liệu đang được xử lý',
        description: `${document.title} · ${notificationDescriptionForDocument(document)}`,
        meta: statusLabels[document.status],
        tone: notificationToneForStatus(document.status),
        target: { type: 'DOCUMENT', documentId: document.documentId },
      }));

    return [...shareNotifications, ...documentNotifications].slice(0, 10);
  }, [canReviewShareRequests, documentSummaries, shareRequests]);
  useEffect(() => {
    if (documentsLoading || notifications.length === 0) return;
    const activeIds = new Set(notifications.map((notification) => notification.id));
    setSeenNotificationIds((current) => {
      const next = new Set([...current].filter((id) => activeIds.has(id)));
      if (next.size === current.size) return current;
      persistSeenNotificationIds(next);
      return next;
    });
  }, [documentsLoading, notifications]);

  useEffect(() => {
    setCurrentPage(1);
  }, [
    accessScopeFilter,
    activeView,
    classificationFilter,
    documentSort,
    pageSize,
    query,
    selectedDepartmentId,
    statusFilter,
  ]);

  useEffect(() => {
    setCurrentPage((page) => Math.min(page, totalPages));
  }, [totalPages]);

  useEffect(() => {
    const visibleIds = new Set(sortedDocuments.map((document) => document.id));
    setSelectedDocumentIds((current) => {
      const next = new Set([...current].filter((documentId) => visibleIds.has(documentId)));
      return next.size === current.size ? current : next;
    });
    setOpenDocumentMenuId((current) => (current && visibleIds.has(current) ? current : null));
    setShareDialogDocument((current) => (current && visibleIds.has(current.id) ? current : null));
  }, [sortedDocuments]);

  useEffect(() => {
    if (!openDocumentMenuId) return;

    function handleOutsideMouseDown(event: MouseEvent): void {
      const target = event.target;
      if (target instanceof Node && documentMenuRef.current?.contains(target)) return;
      setOpenDocumentMenuId(null);
    }

    function handleEscape(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        setOpenDocumentMenuId(null);
      }
    }

    document.addEventListener('mousedown', handleOutsideMouseDown);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideMouseDown);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [openDocumentMenuId]);

  useEffect(() => {
    if (!accountMenuOpen) return;

    function handleOutsideMouseDown(event: MouseEvent): void {
      const target = event.target;
      if (target instanceof Node && accountMenuRef.current?.contains(target)) return;
      setAccountMenuOpen(false);
    }

    function handleEscape(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        setAccountMenuOpen(false);
      }
    }

    document.addEventListener('mousedown', handleOutsideMouseDown);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideMouseDown);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [accountMenuOpen]);

  useEffect(() => {
    if (!shareDialogDocument) return;

    const focusTimer = window.setTimeout(() => shareDepartmentSelectRef.current?.focus(), 0);

    function handleEscape(event: KeyboardEvent): void {
      if (event.key === 'Escape' && !inlineShareSubmitting) {
        closeInlineShare();
      }
    }

    document.addEventListener('keydown', handleEscape);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [inlineShareSubmitting, shareDialogDocument]);

  const filtersActive =
    query.trim().length > 0 ||
    statusFilter !== 'ALL' ||
    classificationFilter !== 'ALL' ||
    accessScopeFilter !== 'ALL';
  const emptyStateTitle =
    documents.length > 0
      ? 'Không tìm thấy tài liệu phù hợp'
      : isSharedView
        ? 'Chưa có tài liệu được chia sẻ'
        : isRecentView
          ? 'Chưa có hoạt động gần đây'
          : isBookmarkedView
            ? 'Chưa có tài liệu đánh dấu'
            : isDepartmentView
              ? `Chưa có tài liệu phòng ${selectedDepartmentLabel}`
              : 'Chưa có tài liệu';
  const emptyStateDescription =
    documents.length > 0
      ? 'Thử xóa bớt bộ lọc hoặc tìm theo tên, phòng ban và người cập nhật.'
      : isSharedView
        ? 'Khi có tài liệu toàn bộ nhân viên hoặc tài liệu phòng ban khác được chia sẻ, chúng sẽ xuất hiện tại đây.'
        : isRecentView
          ? 'Khi tài liệu được tải lên, kiểm tra hoặc cập nhật, chúng sẽ xuất hiện tại đây.'
          : isBookmarkedView
            ? 'Bấm biểu tượng ngôi sao trên tài liệu để lưu vào danh sách này.'
            : isDepartmentView
              ? `Tài liệu thuộc phòng ${selectedDepartmentLabel} sẽ xuất hiện tại đây.`
              : 'Tài liệu tải lên sẽ xuất hiện tại đây.';

  function resetDocumentFilters(): void {
    setQuery('');
    setStatusFilter('ALL');
    setClassificationFilter('ALL');
    setAccessScopeFilter('ALL');
  }

  function handleNotificationClick(notification: AppNotification): void {
    const nextSeenNotificationIds = new Set(seenNotificationIds);
    nextSeenNotificationIds.add(notification.id);
    persistSeenNotificationIds(nextSeenNotificationIds);

    flushSync(() => {
      setSeenNotificationIds(nextSeenNotificationIds);
      setNotificationsOpen(false);
    });

    if (notification.target.type === 'DOCUMENT') {
      navigate(`/documents/${notification.target.documentId}`);
      return;
    }
    shareReviewPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function handleUploadSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setUploadError('');
    setUploadMessage('');

    if (!uploadFile) {
      setUploadError('Vui lòng chọn một file để tải lên.');
      return;
    }

    const title = uploadTitle.trim() || uploadFile.name.replace(/\.[^.]+$/, '');
    setIsUploading(true);
    try {
      const checksumSha256 = await calculateSha256(uploadFile);
      const intent = await createUploadIntent({
        title,
        departmentId,
        classification: uploadClassification,
        accessScope: canPublishToAllEmployees ? uploadAccessScope : 'DEPARTMENT',
        originalFileName: uploadFile.name,
        contentType: inferContentType(uploadFile),
        sizeBytes: uploadFile.size,
        checksumSha256,
      });

      await uploadFileToSignedUrl(uploadFile, intent);
      await Promise.all([refreshDocuments(), refreshDepartments()]);
      setUploadMessage('File đã được gửi vào vùng kiểm tra. Trạng thái sẽ tự động cập nhật.');
      setUploadTitle('');
      setUploadAccessScope('DEPARTMENT');
      setUploadFile(null);
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Không thể tải file lên. Vui lòng thử lại.',
      );
    } finally {
      setIsUploading(false);
    }
  }

  async function handleQuickDownload(documentId: string): Promise<void> {
    setDownloadError('');
    setDownloadingDocumentId(documentId);
    try {
      triggerBrowserDownload(await requestDownloadIntent(documentId));
    } catch (err) {
      setDownloadError(
        err instanceof Error ? err.message : 'Không thể tạo liên kết tải xuống. Vui lòng thử lại.',
      );
    } finally {
      setDownloadingDocumentId(null);
    }
  }

  async function handleApproveShareRequest(shareRequestId: string): Promise<void> {
    setReviewingShareRequestId(shareRequestId);
    setShareRequestsError('');
    setShareReviewMessage('');
    try {
      await approveShareRequest(shareRequestId);
      await Promise.all([refreshShareRequests(), refreshDocuments()]);
      setShareReviewMessage('Đã duyệt yêu cầu chia sẻ.');
    } catch (err) {
      setShareRequestsError(
        err instanceof Error ? err.message : 'Không thể duyệt yêu cầu chia sẻ. Vui lòng thử lại.',
      );
    } finally {
      setReviewingShareRequestId(null);
    }
  }

  function openRejectShareRequest(request: DepartmentShareRequestSummary): void {
    setRejectingShareRequest(request);
    setRejectionReason('');
    setRejectionError('');
    setShareRequestsError('');
    setShareReviewMessage('');
  }

  function closeRejectShareRequest(): void {
    setRejectingShareRequest(null);
    setRejectionReason('');
    setRejectionError('');
  }

  function toggleDocumentBookmark(documentId: string): void {
    setBookmarkedDocumentIds((current) => {
      const next = new Set(current);
      if (next.has(documentId)) {
        next.delete(documentId);
      } else {
        next.add(documentId);
      }
      persistBookmarkedDocumentIds(next);
      return next;
    });
  }

  function toggleDocumentSelection(documentId: string): void {
    setSelectedDocumentIds((current) => {
      const next = new Set(current);
      if (next.has(documentId)) {
        next.delete(documentId);
      } else {
        next.add(documentId);
      }
      return next;
    });
  }

  function toggleCurrentPageSelection(): void {
    setSelectedDocumentIds((current) => {
      const next = new Set(current);
      const shouldSelectPage =
        currentPageDocumentIds.length > 0 &&
        currentPageDocumentIds.some((documentId) => !next.has(documentId));
      for (const documentId of currentPageDocumentIds) {
        if (shouldSelectPage) {
          next.add(documentId);
        } else {
          next.delete(documentId);
        }
      }
      return next;
    });
  }

  function clearDocumentSelection(): void {
    setSelectedDocumentIds(new Set());
  }

  function toggleDocumentMenu(documentId: string): void {
    setOpenDocumentMenuId((current) => (current === documentId ? null : documentId));
  }

  function closeDocumentMenu(): void {
    setOpenDocumentMenuId(null);
  }

  function navigateToDocument(documentId: string, hash = ''): void {
    closeDocumentMenu();
    navigate(`/documents/${documentId}${hash}`);
  }

  function openInlineShare(document: DocumentItem): void {
    closeDocumentMenu();
    setShareDialogDocument(document);
    setInlineShareDepartmentId('');
    setInlineShareMessage('');
    setInlineShareError('');
  }

  function closeInlineShare(): void {
    setShareDialogDocument(null);
    setInlineShareDepartmentId('');
    setInlineShareMessage('');
    setInlineShareError('');
  }

  async function handleInlineShareSubmit(
    event: FormEvent<HTMLFormElement>,
    document: DocumentItem,
  ): Promise<void> {
    event.preventDefault();
    if (!inlineShareDepartmentId) {
      setInlineShareError('Vui lòng chọn phòng ban nhận.');
      return;
    }

    setInlineShareSubmitting(true);
    setInlineShareMessage('');
    setInlineShareError('');
    try {
      const result = await createDepartmentShare(document.id, inlineShareDepartmentId);
      setInlineShareDepartmentId('');
      setInlineShareMessage(
        result.mode === 'PENDING_APPROVAL'
          ? 'Đã gửi yêu cầu chia sẻ, đang chờ quản trị phòng ban duyệt.'
          : 'Đã chia sẻ tài liệu cho phòng ban đã chọn.',
      );
    } catch (err) {
      setInlineShareError(
        err instanceof Error ? err.message : 'Không thể chia sẻ tài liệu. Vui lòng thử lại.',
      );
    } finally {
      setInlineShareSubmitting(false);
    }
  }

  function handleViewChange(view: MainView): void {
    setActiveView(view);
    if (view !== 'DEPARTMENT_DOCUMENTS') {
      setSelectedDepartmentId(null);
    }
  }

  function openCreateDepartmentDialog(): void {
    clearDepartmentFeedback();
    setCreateDepartmentCode('');
    setCreateDepartmentName('');
    setCreateDepartmentError('');
    setCreateDepartmentOpen(true);
  }

  function closeCreateDepartmentDialog(): void {
    setCreateDepartmentOpen(false);
    setCreateDepartmentCode('');
    setCreateDepartmentName('');
    setCreateDepartmentError('');
  }

  function clearDepartmentFeedback(): void {
    setCreateDepartmentMessage('');
    setCreateDepartmentError('');
    setEditDepartmentError('');
    setDeleteDepartmentError('');
  }

  async function handleCreateDepartmentSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const departmentCode = createDepartmentCode.trim().toUpperCase();
    const departmentName = createDepartmentName.trim();

    if (!/^[A-Z0-9_]{2,12}$/.test(departmentCode)) {
      setCreateDepartmentError('M\u00e3 ph\u00f2ng ban c\u1ea7n 2-12 k\u00fd t\u1ef1 ch\u1eef hoa, s\u1ed1 ho\u1eb7c d\u1ea5u g\u1ea1ch d\u01b0\u1edbi.');
      return;
    }

    if (departmentName.length < 2) {
      setCreateDepartmentError('T\u00ean ph\u00f2ng ban c\u1ea7n \u00edt nh\u1ea5t 2 k\u00fd t\u1ef1.');
      return;
    }

    if (
      allDepartmentOptions.some(
        (department) =>
          department.id.toLocaleLowerCase('en') === departmentCode.toLocaleLowerCase('en'),
      )
    ) {
      setCreateDepartmentError('M\u00e3 ph\u00f2ng ban n\u00e0y \u0111\u00e3 t\u1ed3n t\u1ea1i.');
      return;
    }

    setDepartmentSubmitting(true);
    try {
      const created = await createDepartment({ departmentId: departmentCode, name: departmentName });
      await refreshDepartments();
      setCreateDepartmentMessage(`\u0110\u00e3 t\u1ea1o ph\u00f2ng ban ${created.name}.`);
      closeCreateDepartmentDialog();
    } catch (err) {
      setCreateDepartmentError(
        err instanceof Error ? err.message : 'Kh\u00f4ng th\u1ec3 t\u1ea1o ph\u00f2ng ban. Vui l\u00f2ng th\u1eed l\u1ea1i.',
      );
    } finally {
      setDepartmentSubmitting(false);
    }
  }

  function toggleDepartmentMenu(departmentId: DepartmentId): void {
    setOpenDepartmentMenuId((current) => (current === departmentId ? null : departmentId));
  }

  function closeDepartmentMenu(): void {
    setOpenDepartmentMenuId(null);
  }

  function openEditDepartmentDialog(department: DepartmentOption): void {
    clearDepartmentFeedback();
    setEditingDepartment(department);
    setEditDepartmentCode(department.id);
    setEditDepartmentName(department.label);
    setEditDepartmentError('');
    setOpenDepartmentMenuId(null);
  }

  function closeEditDepartmentDialog(): void {
    setEditingDepartment(null);
    setEditDepartmentCode('');
    setEditDepartmentName('');
    setEditDepartmentError('');
  }

  async function handleEditDepartmentSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!editingDepartment) return;

    const nextDepartmentName = editDepartmentName.trim();

    if (nextDepartmentName.length < 2) {
      setEditDepartmentError('T\u00ean ph\u00f2ng ban c\u1ea7n \u00edt nh\u1ea5t 2 k\u00fd t\u1ef1.');
      return;
    }

    setDepartmentSubmitting(true);
    try {
      const updated = await updateDepartment(editingDepartment.id, { name: nextDepartmentName });
      await refreshDepartments();
      setCreateDepartmentMessage(`\u0110\u00e3 c\u1eadp nh\u1eadt ph\u00f2ng ban ${updated.name}.`);
      closeEditDepartmentDialog();
    } catch (err) {
      setEditDepartmentError(
        err instanceof Error ? err.message : 'Kh\u00f4ng th\u1ec3 c\u1eadp nh\u1eadt ph\u00f2ng ban. Vui l\u00f2ng th\u1eed l\u1ea1i.',
      );
    } finally {
      setDepartmentSubmitting(false);
    }
  }

  function openDeleteDepartmentDialog(department: DepartmentOption): void {
    clearDepartmentFeedback();
    setDeletingDepartment(department);
    setDeleteDepartmentError('');
    setOpenDepartmentMenuId(null);
  }

  function closeDeleteDepartmentDialog(): void {
    setDeletingDepartment(null);
    setDeleteDepartmentError('');
  }

  async function handleDeleteDepartment(): Promise<void> {
    if (!deletingDepartment) return;

    if (deletingDepartment.isSystem) {
      setDeleteDepartmentError('Kh\u00f4ng th\u1ec3 x\u00f3a ph\u00f2ng ban m\u1eb7c \u0111\u1ecbnh.');
      return;
    }

    if ((departmentCounts[deletingDepartment.id] ?? 0) > 0) {
      setDeleteDepartmentError('Kh\u00f4ng th\u1ec3 x\u00f3a ph\u00f2ng ban \u0111ang c\u00f3 t\u00e0i li\u1ec7u.');
      return;
    }

    setDepartmentSubmitting(true);
    try {
      const archived = await archiveDepartment(deletingDepartment.id);
      await refreshDepartments();
      if (selectedDepartmentId === deletingDepartment.id) {
        setSelectedDepartmentId(null);
        setActiveView('DEPARTMENTS');
      }
      setCreateDepartmentMessage(`\u0110\u00e3 x\u00f3a ph\u00f2ng ban ${archived.name}.`);
      closeDeleteDepartmentDialog();
    } catch (err) {
      setDeleteDepartmentError(
        err instanceof Error ? err.message : 'Kh\u00f4ng th\u1ec3 x\u00f3a ph\u00f2ng ban. Vui l\u00f2ng th\u1eed l\u1ea1i.',
      );
    } finally {
      setDepartmentSubmitting(false);
    }
  }

  function handleDepartmentSelect(nextDepartmentId: DepartmentId): void {
    closeDepartmentMenu();
    if (!canManageSystem && nextDepartmentId !== departmentId) {
      setActiveView('DEPARTMENTS');
      setSelectedDepartmentId(null);
      return;
    }
    setSelectedDepartmentId(nextDepartmentId);
    setActiveView('DEPARTMENT_DOCUMENTS');
  }

  async function handleRejectShareRequest(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!rejectingShareRequest) return;

    const reason = rejectionReason.trim();
    if (reason.length < 3) {
      setRejectionError('Vui lòng nhập lý do từ chối từ 3 ký tự trở lên.');
      return;
    }

    setReviewingShareRequestId(rejectingShareRequest.shareRequestId);
    setShareRequestsError('');
    setShareReviewMessage('');
    setRejectionError('');
    try {
      await rejectShareRequest(rejectingShareRequest.shareRequestId, reason);
      await refreshShareRequests();
      setShareReviewMessage('Đã từ chối yêu cầu chia sẻ.');
      closeRejectShareRequest();
    } catch (err) {
      setShareRequestsError(
        err instanceof Error ? err.message : 'Không thể từ chối yêu cầu chia sẻ. Vui lòng thử lại.',
      );
    } finally {
      setReviewingShareRequestId(null);
    }
  }

  function openAccountInfoDialog(): void {
    setAccountDisplayNameInput(displayName);
    setAccountProfileMessage('');
    setAccountProfileError('');
    setAccountDialog('INFO');
    setAccountMenuOpen(false);
  }

  function openPasswordDialog(): void {
    setPasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
    setPasswordMessage('');
    setPasswordError('');
    setAccountDialog('PASSWORD');
    setAccountMenuOpen(false);
  }

  async function submitAccountProfile(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const nextDisplayName = accountDisplayNameInput.trim();
    if (!nextDisplayName) {
      setAccountProfileError('Tên hiển thị không được để trống.');
      return;
    }

    setAccountProfileSubmitting(true);
    setAccountProfileMessage('');
    setAccountProfileError('');
    try {
      await updateDisplayName(nextDisplayName);
      setAccountProfileMessage('Đã cập nhật tên hiển thị.');
    } catch (err) {
      setAccountProfileError(
        err instanceof Error ? err.message : 'Không thể cập nhật tên hiển thị. Vui lòng thử lại.',
      );
    } finally {
      setAccountProfileSubmitting(false);
    }
  }

  async function submitPasswordChange(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!passwordForm.currentPassword || !passwordForm.newPassword || !passwordForm.confirmPassword) {
      setPasswordError('Vui lòng nhập đầy đủ thông tin mật khẩu.');
      return;
    }
    if (!isPasswordPolicySatisfied(passwordForm.newPassword)) {
      setPasswordError('Mật khẩu mới chưa đáp ứng đủ gợi ý bảo mật.');
      return;
    }
    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      setPasswordError('Mật khẩu nhập lại không khớp.');
      return;
    }

    setPasswordSubmitting(true);
    setPasswordMessage('');
    setPasswordError('');
    try {
      await changePassword(passwordForm.currentPassword, passwordForm.newPassword);
      setPasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setPasswordMessage('Đã đổi mật khẩu.');
    } catch (err) {
      setPasswordError(
        err instanceof Error ? err.message : 'Không thể đổi mật khẩu. Vui lòng thử lại.',
      );
    } finally {
      setPasswordSubmitting(false);
    }
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <NavContent
          activeView={activeView}
          onViewChange={handleViewChange}
          displayName={displayName}
          departmentId={departmentId}
          sharedCount={sharedDocumentCount}
          storageUsedBytes={storageUsedBytes}
          storageQuotaBytes={storageQuotaBytes}
          canManageSystem={canManageSystem}
          canViewAnalytics={canViewAnalytics}
          canReviewShareRequests={canReviewShareRequests}
          accountMenuOpen={accountMenuOpen && accountMenuAnchor === 'sidebar'}
          onToggleAccountMenu={() => toggleAccountMenu('sidebar')}
          onOpenAccountInfo={openAccountInfoDialog}
          onOpenPassword={openPasswordDialog}
          onLogout={() => {
            setAccountMenuOpen(false);
            logout();
          }}
          accountMenuContainerRef={accountMenuAnchor === 'sidebar' ? accountMenuRef : undefined}
        />
      </aside>

      {mobileNavOpen && (
        <div className="mobile-drawer" role="dialog" aria-modal="true" aria-label="Điều hướng">
          <button
            className="drawer-backdrop"
            aria-label="Đóng điều hướng"
            onClick={() => setMobileNavOpen(false)}
          />
          <div className="drawer-panel">
            <button
              className="icon-button drawer-close"
              aria-label="Đóng"
              onClick={() => setMobileNavOpen(false)}
            >
              <X size={20} />
            </button>
            <NavContent
              activeView={activeView}
              onViewChange={handleViewChange}
              displayName={displayName}
              departmentId={departmentId}
              sharedCount={sharedDocumentCount}
              storageUsedBytes={storageUsedBytes}
              storageQuotaBytes={storageQuotaBytes}
              canManageSystem={canManageSystem}
              canViewAnalytics={canViewAnalytics}
              canReviewShareRequests={canReviewShareRequests}
              accountMenuOpen={accountMenuOpen && accountMenuAnchor === 'sidebar'}
              onToggleAccountMenu={() => toggleAccountMenu('sidebar')}
              onOpenAccountInfo={openAccountInfoDialog}
              onOpenPassword={openPasswordDialog}
              onLogout={() => {
                setAccountMenuOpen(false);
                logout();
              }}
              accountMenuContainerRef={accountMenuAnchor === 'sidebar' ? accountMenuRef : undefined}
              onNavigate={() => setMobileNavOpen(false)}
            />
          </div>
        </div>
      )}

      <main className="main-content">
        <header className="topbar">
          <button
            className="icon-button mobile-menu"
            aria-label="Mở điều hướng"
            onClick={() => setMobileNavOpen(true)}
          >
            <Menu size={21} />
          </button>
          <label className="global-search">
            <Search size={18} aria-hidden="true" />
            <span className="sr-only">Tìm kiếm tài liệu</span>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Tìm theo tên, người tạo, phòng ban..."
            />
            <kbd>⌘ K</kbd>
          </label>
          <NotificationMenu
            notifications={notifications}
            seenNotificationIds={seenNotificationIds}
            open={notificationsOpen}
            onToggle={() => setNotificationsOpen((open) => !open)}
            onClose={() => setNotificationsOpen(false)}
            onNotificationClick={handleNotificationClick}
          />
          <div className="account-menu-wrapper" ref={accountMenuAnchor === 'header' ? accountMenuRef : undefined}>
            <button
              className="account-button"
              aria-label={`Mở tài khoản ${displayName || initials}`}
              aria-haspopup="menu"
              aria-expanded={accountMenuOpen && accountMenuAnchor === 'header'}
              onClick={() => toggleAccountMenu('header')}
              title="Mở tài khoản"
            >
              <CircleUserRound size={20} />
              <span>{displayName || initials}</span>
              <ChevronDown size={15} />
            </button>
            {accountMenuOpen && accountMenuAnchor === 'header' && (
              <AccountMenu
                onOpenInfo={openAccountInfoDialog}
                onOpenPassword={openPasswordDialog}
                onLogout={() => {
                  setAccountMenuOpen(false);
                  logout();
                }}
              />
            )}
          </div>
        </header>

        {accountDialog === 'INFO' && (
          <div className="share-modal-backdrop" role="presentation">
            <form
              className="share-modal account-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="account-info-heading"
              onSubmit={(event) => void submitAccountProfile(event)}
            >
              <button
                className="icon-button share-modal-close"
                type="button"
                onClick={() => setAccountDialog(null)}
                disabled={accountProfileSubmitting}
                aria-label="Đóng thông tin tài khoản"
                title="Đóng"
              >
                <X size={18} />
              </button>
              <div className="share-modal-heading">
                <span>Tài khoản</span>
                <h2 id="account-info-heading">Thông tin tài khoản</h2>
              </div>
              <dl className="account-info-list">
                <div>
                  <dt>Tên hiển thị</dt>
                  <dd>
                    <input
                      value={accountDisplayNameInput}
                      onChange={(event) => setAccountDisplayNameInput(event.target.value)}
                      disabled={accountProfileSubmitting}
                      aria-label="Tên hiển thị"
                      required
                    />
                  </dd>
                </div>
                <div>
                  <dt>Email</dt>
                  <dd>{currentUser?.email ?? 'Chưa có email'}</dd>
                </div>
                <div>
                  <dt>Phòng ban</dt>
                  <dd>{departmentLabel || 'Chưa có phòng ban'}</dd>
                </div>
                <div>
                  <dt>Vai trò</dt>
                  <dd>{accountRoleLabel}</dd>
                </div>
              </dl>
              {accountProfileMessage && (
                <p className="upload-status upload-status--success">{accountProfileMessage}</p>
              )}
              {accountProfileError && (
                <p className="upload-status upload-status--error" role="alert">
                  {accountProfileError}
                </p>
              )}
              <div className="share-modal-actions">
                <button
                  className="primary-action"
                  type="submit"
                  disabled={accountProfileSubmitting}
                >
                  {accountProfileSubmitting ? 'Đang lưu...' : 'Lưu thay đổi'}
                </button>
                <button
                  className="quiet-button"
                  type="button"
                  onClick={() => setAccountDialog(null)}
                  disabled={accountProfileSubmitting}
                >
                  Đóng
                </button>
              </div>
            </form>
          </div>
        )}

        {accountDialog === 'PASSWORD' && (
          <div className="share-modal-backdrop" role="presentation">
            <form
              className="share-modal account-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="change-password-heading"
              onSubmit={(event) => void submitPasswordChange(event)}
            >
              <button
                className="icon-button share-modal-close"
                type="button"
                onClick={() => setAccountDialog(null)}
                disabled={passwordSubmitting}
                aria-label="Đóng đổi mật khẩu"
                title="Đóng"
              >
                <X size={18} />
              </button>
              <div className="share-modal-heading">
                <span>Tài khoản</span>
                <h2 id="change-password-heading">Đổi mật khẩu</h2>
              </div>
              <div className="account-password-grid">
                <label>
                  <span>Mật khẩu hiện tại</span>
                  <input
                    type="password"
                    value={passwordForm.currentPassword}
                    onChange={(event) =>
                      setPasswordForm((form) => ({
                        ...form,
                        currentPassword: event.target.value,
                      }))
                    }
                    disabled={passwordSubmitting}
                    autoComplete="current-password"
                    required
                  />
                </label>
                <label>
                  <span>Mật khẩu mới</span>
                  <input
                    type="password"
                    value={passwordForm.newPassword}
                    onChange={(event) =>
                      setPasswordForm((form) => ({ ...form, newPassword: event.target.value }))
                    }
                    disabled={passwordSubmitting}
                    autoComplete="new-password"
                    minLength={8}
                    required
                  />
                </label>
                <PasswordRequirementHints
                  password={passwordForm.newPassword}
                  confirmation={passwordForm.confirmPassword}
                />
                <label>
                  <span>Nhập lại mật khẩu mới</span>
                  <input
                    type="password"
                    value={passwordForm.confirmPassword}
                    onChange={(event) =>
                      setPasswordForm((form) => ({ ...form, confirmPassword: event.target.value }))
                    }
                    disabled={passwordSubmitting}
                    autoComplete="new-password"
                    minLength={8}
                    required
                  />
                </label>
              </div>
              {passwordMessage && (
                <p className="upload-status upload-status--success">{passwordMessage}</p>
              )}
              {passwordError && (
                <p className="upload-status upload-status--error" role="alert">
                  {passwordError}
                </p>
              )}
              <div className="share-modal-actions">
                <button
                  className="primary-action"
                  type="submit"
                  disabled={passwordSubmitting}
                >
                  {passwordSubmitting ? 'Đang đổi...' : 'Đổi mật khẩu'}
                </button>
                <button
                  className="quiet-button"
                  type="button"
                  onClick={() => setAccountDialog(null)}
                  disabled={passwordSubmitting}
                >
                  Đóng
                </button>
              </div>
            </form>
          </div>
        )}

        <section className="workspace" aria-labelledby="page-title">
          <div className="page-heading">
            <div>
              <p className="section-kicker">{pageKicker}</p>
              <h1 id="page-title">{pageTitle}</h1>
              {pageDescription && <p>{pageDescription}</p>}
            </div>
            {!isAdminView && !isAdminAuditView && !isAnalyticsView && (
              <button
                className="primary-action"
                onClick={() => {
                  handleViewChange('OVERVIEW');
                  setUploadOpen((open) => !open);
                }}
              >
                <FilePlus2 size={18} />
                Tải tài liệu lên
              </button>
            )}
          </div>

          {isOverviewView && uploadOpen && (
            <section className="upload-panel" aria-labelledby="upload-heading">
              <div>
                <p className="section-kicker">Upload an toàn</p>
                <h2 id="upload-heading">Tạo yêu cầu tải lên</h2>
              </div>
              <form className="upload-form" onSubmit={handleUploadSubmit}>
                <label>
                  <span>Tiêu đề</span>
                  <input
                    value={uploadTitle}
                    onChange={(event) => setUploadTitle(event.target.value)}
                    placeholder="Mặc định lấy theo tên file"
                    disabled={isUploading}
                  />
                </label>
                <label>
                  <span>Phân loại</span>
                  <select
                    value={uploadClassification}
                    onChange={(event) =>
                      setUploadClassification(event.target.value as DocumentClassification)
                    }
                    disabled={isUploading}
                  >
                    {uploadClassifications.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Phạm vi truy cập</span>
                  <select
                    value={uploadAccessScope}
                    onChange={(event) =>
                      setUploadAccessScope(event.target.value as DocumentAccessScope)
                    }
                    disabled={isUploading || !canPublishToAllEmployees}
                  >
                    <option value="DEPARTMENT">Phòng ban hiện tại</option>
                    {canPublishToAllEmployees && (
                      <option value="ALL_EMPLOYEES">Toàn bộ nhân viên</option>
                    )}
                  </select>
                </label>
                <label>
                  <span>File</span>
                  <input
                    type="file"
                    accept=".pdf,.docx,.xlsx,.png,.jpg,.jpeg"
                    onChange={(event) => setUploadFile(event.target.files?.[0] ?? null)}
                    disabled={isUploading}
                  />
                </label>
                <button
                  className="primary-action upload-submit"
                  type="submit"
                  disabled={isUploading}
                >
                  <FilePlus2 size={18} />
                  {isUploading ? 'Đang tải lên...' : 'Gửi file'}
                </button>
              </form>
              {uploadError && <p className="upload-status upload-status--error">{uploadError}</p>}
              {uploadMessage && (
                <p className="upload-status upload-status--success">{uploadMessage}</p>
              )}
            </section>
          )}

          {isAdminView && canManageSystem && (
            <section className="admin-panel" aria-labelledby="admin-heading">
              <div className="admin-toolbar">
                <div>
                  <p className="section-kicker">Tổng quan tài khoản</p>
                  <h2 id="admin-heading">Người dùng nội bộ</h2>
                </div>
                <button
                  className="primary-action"
                  type="button"
                  onClick={() => {
                    setCreateUserOpen(true);
                    setCreateUserMessage('');
                    setCreateUserError('');
                  }}
                >
                  <FilePlus2 size={18} />
                  Tạo người dùng
                </button>
                <button
                  className="quiet-button"
                  type="button"
                  disabled={adminUsersLoading}
                  onClick={() => void refreshAdminUsers()}
                >
                  <RefreshCw size={16} />
                  {adminUsersLoading ? 'Đang làm mới' : 'Làm mới'}
                </button>
              </div>

              <div className="admin-summary-grid">
                <div className="admin-summary-card">
                  <span>Tổng người dùng</span>
                  <strong>{adminStats.total}</strong>
                </div>
                <div className="admin-summary-card">
                  <span>System Admin</span>
                  <strong>{adminStats.systemAdmins}</strong>
                </div>
                <div className="admin-summary-card">
                  <span>Department Admin</span>
                  <strong>{adminStats.departmentAdmins}</strong>
                </div>
                <div className="admin-summary-card">
                  <span>Nhân viên</span>
                  <strong>{adminStats.employees}</strong>
                </div>
                <div className="admin-summary-card admin-summary-card--status">
                  <span>Đang hoạt động</span>
                  <strong>{adminStats.active}</strong>
                </div>
                <div className="admin-summary-card admin-summary-card--locked">
                  <span>Đã khóa</span>
                  <strong>{adminStats.locked}</strong>
                </div>
              </div>

              <div className="admin-placeholder-note">
                <ShieldCheck size={17} />
                <span>
                  Dữ liệu người dùng được đọc trực tiếp từ AWS Cognito. Đổi vai trò, khóa/mở khóa và
                  reset mật khẩu được xử lý qua API quản trị.
                </span>
              </div>
              <div className="admin-token-note">
                <ShieldCheck size={16} />
                <span>
                  Khi đổi phòng ban hoặc vai trò, quyền xem và tải tài liệu sẽ dùng thông tin mới
                  sau lần đăng nhập tiếp theo của người dùng. Phiên cũ sẽ bị thu hồi khi lưu thay
                  đổi hoặc khi khóa/reset mật khẩu.
                </span>
              </div>
              {createUserMessage && (
                <p className="admin-feedback admin-feedback--success">{createUserMessage}</p>
              )}
              {editUserMessage && (
                <p className="admin-feedback admin-feedback--success">{editUserMessage}</p>
              )}
              {adminAccountActionMessage && (
                <p className="admin-feedback admin-feedback--success">
                  {adminAccountActionMessage}
                </p>
              )}
              {adminAccountActionError && (
                <p className="document-load-error" role="alert">
                  {adminAccountActionError}
                </p>
              )}
              {adminUsersError && (
                <p className="document-load-error" role="alert">
                  {adminUsersError}
                </p>
              )}
              {adminUsersLoading && (
                <p className="document-view-context" role="status">
                  Đang tải danh sách người dùng từ Cognito...
                </p>
              )}

              <div className="admin-filters" aria-label="Bộ lọc người dùng">
                <label>
                  <span>Tìm kiếm</span>
                  <input
                    value={adminQuery}
                    onChange={(event) => setAdminQuery(event.target.value)}
                    placeholder="Tên hoặc email"
                  />
                </label>
                <label>
                  <span>Phòng ban</span>
                  <select
                    value={adminDepartmentFilter}
                    onChange={(event) =>
                      setAdminDepartmentFilter(event.target.value as 'ALL' | DepartmentId)
                    }
                  >
                    <option value="ALL">Tất cả phòng ban</option>
                    {allDepartmentOptions.map((department) => (
                      <option key={department.id} value={department.id}>
                        {department.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Vai trò</span>
                  <select
                    value={adminRoleFilter}
                    onChange={(event) => setAdminRoleFilter(event.target.value as AdminRoleFilter)}
                  >
                    {adminRoleFilters.map((role) => (
                      <option key={role.value} value={role.value}>
                        {role.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Trạng thái</span>
                  <select
                    value={adminStatusFilter}
                    onChange={(event) =>
                      setAdminStatusFilter(event.target.value as AdminStatusFilter)
                    }
                  >
                    {adminStatusFilters.map((status) => (
                      <option key={status.value} value={status.value}>
                        {status.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Số dòng</span>
                  <select
                    value={adminUserPageSize}
                    onChange={(event) =>
                      setAdminUserPageSize(Number(event.target.value) as AdminUserPageSize)
                    }
                  >
                    {adminUserPageSizeOptions.map((size) => (
                      <option key={size} value={size}>
                        {size} người dùng
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="admin-user-table" role="table" aria-label="Danh sách người dùng">
                <div className="admin-user-row admin-user-row--header" role="row">
                  <span role="columnheader">Người dùng</span>
                  <span role="columnheader">Phòng ban</span>
                  <span role="columnheader">Vai trò</span>
                  <span role="columnheader">Trạng thái</span>
                  <span role="columnheader">Thao tác</span>
                </div>
                {paginatedAdminUsers.map((user) => (
                  <div className="admin-user-row" role="row" key={user.id}>
                    <div className="admin-user-identity" role="cell">
                      <strong>{user.name}</strong>
                      <span>{user.email}</span>
                      <small>Cập nhật {formatUpdatedAt(user.updatedAt)}</small>
                    </div>
                    <span role="cell">{departmentLabelById(user.departmentId)}</span>
                    <div className="admin-role-list" role="cell">
                      {user.roles.map((role) => (
                        <span className="admin-role-badge" key={role}>
                          {adminRoleLabels[role]}
                        </span>
                      ))}
                    </div>
                    <span
                      className={`admin-status admin-status--${user.enabled ? 'active' : 'locked'}`}
                      role="cell"
                      title={user.status}
                    >
                      {user.enabled ? 'Đang hoạt động' : 'Đã khóa'}
                    </span>
                    <div className="admin-actions" role="cell">
                      <button
                        className="quiet-button"
                        type="button"
                        onClick={() => openEditUserModal(user)}
                      >
                        Đổi vai trò
                      </button>
                      <button
                        className="quiet-button quiet-button--danger"
                        type="button"
                        disabled={
                          adminAccountActionEmail === user.email ||
                          user.email === currentUser?.email
                        }
                        title={
                          user.email === currentUser?.email
                            ? 'Không thể tự khóa tài khoản đang đăng nhập'
                            : user.enabled
                              ? 'Khóa tài khoản'
                              : 'Mở khóa tài khoản'
                        }
                        onClick={() => void runAccountStatusAction(user)}
                      >
                        {adminAccountActionEmail === user.email
                          ? 'Đang xử lý'
                          : user.enabled
                            ? 'Khóa tài khoản'
                            : 'Mở khóa'}
                      </button>
                      <button
                        className="quiet-button"
                        type="button"
                        onClick={() => {
                          setResetPasswordUser(user);
                          setResetPasswordValue('');
                          setAdminAccountActionError('');
                          setAdminAccountActionMessage('');
                        }}
                      >
                        Reset mật khẩu
                      </button>
                    </div>
                  </div>
                ))}
                {!adminUsersLoading && filteredAdminUsers.length === 0 && (
                  <div className="empty-state">
                    <Users size={28} />
                    <h3>Không tìm thấy người dùng</h3>
                    <p>Thử đổi từ khóa, phòng ban hoặc vai trò.</p>
                  </div>
                )}
              </div>
              {!adminUsersLoading && filteredAdminUsers.length > 0 && (
                <div
                  className="document-pagination admin-user-pagination"
                  aria-label="Phân trang người dùng"
                >
                  <p>
                    Đang xem {adminUserPageStart + 1}-{adminUserPageEnd} trong{' '}
                    {filteredAdminUsers.length} người dùng
                  </p>
                  <div>
                    <button
                      className="quiet-button"
                      type="button"
                      disabled={adminUserPage <= 1}
                      onClick={() => setAdminUserPage((page) => Math.max(1, page - 1))}
                    >
                      Trước
                    </button>
                    <span>
                      Trang {adminUserPage} / {totalAdminUserPages}
                    </span>
                    <button
                      className="quiet-button"
                      type="button"
                      disabled={adminUserPage >= totalAdminUserPages}
                      onClick={() =>
                        setAdminUserPage((page) => Math.min(totalAdminUserPages, page + 1))
                      }
                    >
                      Sau
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          {isAdminAuditView && canManageSystem && (
            <section
              className="admin-panel admin-audit-panel"
              aria-labelledby="admin-audit-heading"
            >
              <div className="admin-toolbar">
                <div>
                  <p className="section-kicker">Audit quản trị</p>
                  <h2 id="admin-audit-heading">Lịch sử thao tác tài khoản</h2>
                </div>
                <button
                  className="quiet-button"
                  type="button"
                  disabled={adminAuditLoading}
                  onClick={() => void refreshAdminAuditEvents(adminAuditCursor)}
                >
                  <RefreshCw size={16} />
                  {adminAuditLoading ? 'Đang làm mới' : 'Làm mới'}
                </button>
              </div>

              <div className="admin-placeholder-note">
                <ShieldCheck size={17} />
                <span>
                  Lịch sử chỉ lưu metadata thao tác quản trị, không lưu mật khẩu, token hoặc dữ liệu
                  nhạy cảm.
                </span>
              </div>

              <div className="admin-filters admin-audit-filters" aria-label="Lọc lịch sử quản trị">
                <label>
                  <span>Tìm kiếm</span>
                  <input
                    value={adminAuditQuery}
                    onChange={(event) => setAdminAuditQuery(event.target.value)}
                    placeholder="Email người thực hiện hoặc tài khoản"
                  />
                </label>
                <label>
                  <span>Thao tác</span>
                  <select
                    value={adminAuditActionFilter}
                    onChange={(event) =>
                      setAdminAuditActionFilter(event.target.value as AdminAuditActionFilter)
                    }
                  >
                    {adminAuditActionFilters.map((filter) => (
                      <option key={filter.value} value={filter.value}>
                        {filter.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Kết quả</span>
                  <select
                    value={adminAuditOutcomeFilter}
                    onChange={(event) =>
                      setAdminAuditOutcomeFilter(event.target.value as AdminAuditOutcomeFilter)
                    }
                  >
                    {adminAuditOutcomeFilters.map((filter) => (
                      <option key={filter.value} value={filter.value}>
                        {filter.label}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className="quiet-button"
                  type="button"
                  disabled={!adminAuditFiltersActive}
                  onClick={() => {
                    setAdminAuditQuery('');
                    setDebouncedAdminAuditQuery('');
                    setAdminAuditActionFilter('ALL');
                    setAdminAuditOutcomeFilter('ALL');
                  }}
                >
                  Xóa lọc
                </button>
              </div>

              {adminAuditError && (
                <p className="document-load-error" role="alert">
                  {adminAuditError}
                </p>
              )}
              {adminAuditLoading && (
                <p className="document-view-context" role="status">
                  Đang tải lịch sử quản trị...
                </p>
              )}

              <div className="admin-audit-table" role="table" aria-label="Lịch sử quản trị">
                <div className="admin-audit-row admin-audit-row--header" role="row">
                  <span role="columnheader">Thời gian</span>
                  <span role="columnheader">Người thực hiện</span>
                  <span role="columnheader">Thao tác</span>
                  <span role="columnheader">Tài khoản</span>
                  <span role="columnheader">Kết quả</span>
                </div>
                {displayedAdminAuditEvents.map((event) => (
                  <div className="admin-audit-row" role="row" key={event.eventId}>
                    <span role="cell">{formatUpdatedAt(event.occurredAt)}</span>
                    <span role="cell">{event.actorEmail || event.actorId}</span>
                    <span role="cell">{adminAuditActionLabels[event.action]}</span>
                    <span role="cell">
                      <strong>{event.targetEmail}</strong>
                      {(event.targetDepartmentId || event.targetRoles?.length) && (
                        <small>
                          {[
                            event.targetDepartmentId,
                            event.targetRoles?.map((role) => adminRoleLabels[role]).join(', '),
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </small>
                      )}
                    </span>
                    <span className="admin-status admin-status--active" role="cell">
                      {adminAuditOutcomeLabels[event.outcome]}
                    </span>
                  </div>
                ))}
                {!adminAuditLoading && displayedAdminAuditEvents.length === 0 && (
                  <div className="empty-state">
                    <History size={28} />
                    <h3>
                      {!adminAuditFiltersActive
                        ? 'Chưa có lịch sử quản trị'
                        : 'Không có lịch sử phù hợp'}
                    </h3>
                    <p>
                      {!adminAuditFiltersActive
                        ? 'Các thao tác tạo user, đổi vai trò, khóa/mở khóa và reset mật khẩu sẽ xuất hiện tại đây.'
                        : 'Thử đổi từ khóa, thao tác hoặc kết quả để xem thêm lịch sử.'}
                    </p>
                  </div>
                )}
              </div>

              {displayedAdminAuditEvents.length > 0 && (
                <div className="document-pagination" aria-label="Phân trang lịch sử quản trị">
                  <p>
                    Đang xem {displayedAdminAuditEvents.length} thao tác trên trang {adminAuditPage}
                  </p>
                  <div>
                    <button
                      className="quiet-button"
                      type="button"
                      disabled={adminAuditCursorStack.length === 0}
                      onClick={() => {
                        const previousCursor = adminAuditCursorStack.at(-1) || undefined;
                        setAdminAuditCursorStack((stack) => stack.slice(0, -1));
                        setAdminAuditPage((page) => Math.max(1, page - 1));
                        void refreshAdminAuditEvents(previousCursor);
                      }}
                    >
                      Trước
                    </button>
                    <span>Trang {adminAuditPage}</span>
                    <button
                      className="quiet-button"
                      type="button"
                      disabled={!adminAuditNextCursor}
                      onClick={() => {
                        if (!adminAuditNextCursor) return;
                        setAdminAuditCursorStack((stack) => [...stack, adminAuditCursor ?? '']);
                        setAdminAuditPage((page) => page + 1);
                        void refreshAdminAuditEvents(adminAuditNextCursor);
                      }}
                    >
                      Sau
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          {isAnalyticsView && canViewAnalytics && (
            <section className="admin-panel analytics-panel" aria-labelledby="analytics-heading">
              <div className="admin-toolbar">
                <div>
                  <p className="section-kicker">Analytics MVP</p>
                  <h2 id="analytics-heading">Số liệu phân tích</h2>
                  {analyticsUpdatedAt && (
                    <p className="document-view-context">
                      Cập nhật lần cuối {formatRefreshTime(analyticsUpdatedAt)}
                    </p>
                  )}
                </div>
                <div className="analytics-toolbar-actions">
                  <button
                    className="quiet-button"
                    type="button"
                    disabled={!analyticsSummary || analyticsLoading}
                    onClick={exportAnalyticsSummary}
                  >
                    <Download size={16} />
                    Xuất CSV
                  </button>
                  <button
                    className="quiet-button"
                    type="button"
                    disabled={!analyticsSummary || analyticsLoading}
                    onClick={exportAnalyticsWorkbook}
                  >
                    <Download size={16} />
                    Xuất Excel
                  </button>
                  <button
                    className="quiet-button"
                    type="button"
                    disabled={analyticsLoading}
                    onClick={() => void refreshAnalyticsSummary()}
                  >
                    <RefreshCw size={16} />
                    {analyticsLoading ? 'Đang làm mới' : 'Làm mới'}
                  </button>
                </div>
              </div>

              <div className="admin-placeholder-note">
                <ShieldCheck size={17} />
                <span>
                  Dữ liệu phân tích chỉ lưu metadata tổng hợp, không lưu nội dung tài liệu, token
                  hoặc presigned URL.
                </span>
              </div>

              <div className="analytics-filters" aria-label="Bộ lọc phân tích">
                <label>
                  <span>Khoảng thời gian</span>
                  <select
                    value={analyticsDays}
                    onChange={(event) =>
                      setAnalyticsDays(Number(event.target.value) as AnalyticsDaysFilter)
                    }
                  >
                    {analyticsDayOptions.map((option) => (
                      <option value={option.value} key={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Phòng ban</span>
                  <select
                    value={effectiveAnalyticsDepartmentId}
                    disabled={!canManageSystem}
                    onChange={(event) => setAnalyticsDepartmentId(event.target.value)}
                  >
                    <option value="">Tất cả phòng ban</option>
                    {allDepartmentOptions.map((department) => (
                      <option value={department.id} key={department.id}>
                        {department.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Phân loại</span>
                  <select
                    value={analyticsClassification}
                    onChange={(event) => setAnalyticsClassification(event.target.value)}
                  >
                    <option value="">Tất cả phân loại</option>
                    {uploadClassifications.map((classification) => (
                      <option value={classification.value} key={classification.value}>
                        {classification.label}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className="quiet-button"
                  type="button"
                  disabled={
                    analyticsDays === 7 &&
                    !analyticsClassification &&
                    (canManageSystem ? !analyticsDepartmentId : true)
                  }
                  onClick={() => {
                    setAnalyticsDays(7);
                    if (canManageSystem) setAnalyticsDepartmentId('');
                    setAnalyticsClassification('');
                  }}
                >
                  Xóa lọc
                </button>
              </div>

              {analyticsError && (
                <p className="document-load-error" role="alert">
                  {analyticsError}
                </p>
              )}
              {analyticsLoading && (
                <p className="document-view-context" role="status">
                  Đang tải số liệu phân tích...
                </p>
              )}

              {analyticsSummary && (
                <>
                  <div className="admin-summary-grid analytics-summary-grid">
                    <div className="admin-summary-card">
                      <span>Yêu cầu upload</span>
                      <button
                        className="analytics-drilldown-button"
                        type="button"
                        onClick={() => openAnalyticsMetricDrilldown('uploadIntentCreated')}
                        aria-label="Xem chi tiết yêu cầu upload"
                      >
                        {analyticsSummary.totals.uploadIntentCreated}
                      </button>
                    </div>
                    <div className="admin-summary-card admin-summary-card--status">
                      <span>Tài liệu sẵn sàng</span>
                      <button
                        className="analytics-drilldown-button"
                        type="button"
                        onClick={() => openAnalyticsMetricDrilldown('ready')}
                        aria-label="Xem chi tiết tài liệu sẵn sàng"
                      >
                        {analyticsSummary.totals.ready}
                      </button>
                    </div>
                    <div className="admin-summary-card admin-summary-card--locked">
                      <span>Bị từ chối</span>
                      <button
                        className="analytics-drilldown-button analytics-drilldown-button--danger"
                        type="button"
                        onClick={() => openAnalyticsMetricDrilldown('rejected')}
                        aria-label="Xem chi tiết tài liệu bị từ chối"
                      >
                        {analyticsSummary.totals.rejected}
                      </button>
                    </div>
                    <div className="admin-summary-card">
                      <span>Tải xuống</span>
                      <button
                        className="analytics-drilldown-button"
                        type="button"
                        onClick={() => openAnalyticsMetricDrilldown('downloadRequested')}
                        aria-label="Xem chi tiết tải xuống"
                      >
                        {analyticsSummary.totals.downloadRequested}
                      </button>
                    </div>
                    <div className="admin-summary-card">
                      <span>Yêu cầu chia sẻ</span>
                      <button
                        className="analytics-drilldown-button"
                        type="button"
                        onClick={() => openAnalyticsMetricDrilldown('shareRequested')}
                        aria-label="Xem chi tiết yêu cầu chia sẻ"
                      >
                        {analyticsSummary.totals.shareRequested}
                      </button>
                    </div>
                    <div className="admin-summary-card">
                      <span>Chia sẻ đã duyệt</span>
                      <button
                        className="analytics-drilldown-button"
                        type="button"
                        onClick={() => openAnalyticsMetricDrilldown('shareCompleted')}
                        aria-label="Xem chi tiết chia sẻ đã duyệt"
                      >
                        {analyticsSummary.totals.shareGranted +
                          analyticsSummary.totals.shareApproved}
                      </button>
                    </div>
                  </div>

                  {analyticsDrilldown && (
                    <section
                      ref={analyticsDrilldownPanelRef}
                      className="analytics-drilldown-panel"
                      aria-labelledby="analytics-drilldown-heading"
                    >
                      <div className="analytics-security-heading">
                        <div>
                          <p className="section-kicker">Chi tiết</p>
                          <h3 id="analytics-drilldown-heading">
                            <BarChart3 size={18} />
                            {analyticsDrilldown.title}
                          </h3>
                          <p className="document-view-context">{analyticsDrilldown.context}</p>
                        </div>
                        <button
                          className="quiet-button"
                          type="button"
                          onClick={() => setAnalyticsDrilldown(null)}
                        >
                          <X size={15} />
                          Đóng
                        </button>
                      </div>
                      <div className="analytics-drilldown-total">
                        <span>Tổng</span>
                        <strong>{analyticsDrilldown.total}</strong>
                      </div>
                      {analyticsDrilldown.rows.length === 0 ? (
                        <p className="document-view-context">Không có dòng chi tiết phù hợp.</p>
                      ) : (
                        <div
                          className="analytics-table analytics-table--drilldown"
                          role="table"
                          aria-label="Chi tiết số liệu phân tích"
                        >
                          <div className="analytics-row analytics-row--header" role="row">
                            <span role="columnheader">Mục</span>
                            <span role="columnheader">Giá trị</span>
                            <span role="columnheader">Ghi chú</span>
                          </div>
                          {analyticsDrilldown.rows.map((row) => (
                            <div
                              className="analytics-row"
                              role="row"
                              key={`${row.label}-${row.note ?? ''}`}
                            >
                              <span role="cell">{row.label}</span>
                              <span role="cell">{row.value}</span>
                              <span role="cell">{row.note ?? 'Tổng hợp'}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="analytics-event-panel">
                        <div>
                          <p className="section-kicker">Event gần nhất</p>
                          <h4>Nhật ký chi tiết</h4>
                        </div>
                        {analyticsEventsLoading && (
                          <p className="document-view-context" role="status">
                            Đang tải event chi tiết...
                          </p>
                        )}
                        {analyticsEventsError && (
                          <p className="document-load-error" role="alert">
                            {analyticsEventsError}
                          </p>
                        )}
                        {!analyticsEventsLoading &&
                          !analyticsEventsError &&
                          analyticsEvents.length === 0 && (
                            <p className="document-view-context">
                              Chưa có event chi tiết phù hợp với bộ lọc này.
                            </p>
                          )}
                        {!analyticsEventsLoading &&
                          !analyticsEventsError &&
                          analyticsEvents.length > 0 && (
                            <div
                              className="analytics-table analytics-table--events"
                              role="table"
                              aria-label="Event phân tích gần nhất"
                            >
                              <div className="analytics-row analytics-row--header" role="row">
                                <span role="columnheader">Thời gian</span>
                                <span role="columnheader">Event</span>
                                <span role="columnheader">Người thao tác</span>
                                <span role="columnheader">Tài liệu</span>
                                <span role="columnheader">Kết quả</span>
                              </div>
                              {analyticsEvents.map((event) => (
                                <div className="analytics-row" role="row" key={event.eventId}>
                                  <span role="cell">{formatUpdatedAt(event.occurredAt)}</span>
                                  <span role="cell">
                                    {analyticsEventTypeLabel(event.eventType)}
                                  </span>
                                  <span role="cell">
                                    {event.actorEmail ?? event.actorId ?? 'Hệ thống'}
                                    {event.actorDepartmentId
                                      ? ` · ${departmentLabelFor(event.actorDepartmentId)}`
                                      : ''}
                                  </span>
                                  <span role="cell">
                                    {event.documentId ?? 'Không gắn tài liệu'}
                                    {event.documentDepartmentId
                                      ? ` · ${departmentLabelFor(event.documentDepartmentId)}`
                                      : ''}
                                  </span>
                                  <span role="cell">
                                    {analyticsOutcomeLabel(event.outcome)}
                                    {event.reason
                                      ? ` · ${event.reason}`
                                      : event.status
                                        ? ` · ${event.status}`
                                        : ''}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                      </div>
                    </section>
                  )}

                  {analyticsSecuritySignals && (
                    <section
                      className={`analytics-security-panel ${
                        analyticsSecuritySignals.total > 0
                          ? 'analytics-security-panel--warning'
                          : ''
                      }`}
                      aria-labelledby="analytics-security-heading"
                    >
                      <div className="analytics-security-heading">
                        <div>
                          <p className="section-kicker">Bảo mật</p>
                          <h3 id="analytics-security-heading">
                            <ShieldCheck size={18} />
                            Tín hiệu bảo mật
                          </h3>
                        </div>
                        <span
                          className={`analytics-security-status ${
                            analyticsSecuritySignals.total > 0
                              ? 'analytics-security-status--warning'
                              : ''
                          }`}
                        >
                          {analyticsSecuritySignals.total > 0
                            ? 'Có tín hiệu cần kiểm tra'
                            : 'Không có tín hiệu bất thường'}
                        </span>
                      </div>
                      <p className="document-view-context">
                        Tổng hợp các sự kiện bị từ chối hoặc thu hồi theo bộ lọc phân tích hiện tại.
                      </p>
                      <div className="analytics-security-grid">
                        <div className="analytics-security-card analytics-security-card--total">
                          <span>Tổng tín hiệu cần chú ý</span>
                          <strong>{analyticsSecuritySignals.total}</strong>
                        </div>
                        <div className="analytics-security-card">
                          <span>Tài liệu bị từ chối</span>
                          <strong>{analyticsSecuritySignals.rejected}</strong>
                        </div>
                        <div className="analytics-security-card">
                          <span>Chia sẻ bị từ chối</span>
                          <strong>{analyticsSecuritySignals.shareRejected}</strong>
                        </div>
                        <div className="analytics-security-card">
                          <span>Chia sẻ đã thu hồi</span>
                          <strong>{analyticsSecuritySignals.shareRevoked}</strong>
                        </div>
                      </div>
                    </section>
                  )}

                  <section
                    className={`analytics-security-panel ${
                      analyticsSummary.reconciliation.status === 'NEEDS_REVIEW'
                        ? 'analytics-security-panel--warning'
                        : ''
                    }`}
                    aria-labelledby="analytics-reconciliation-heading"
                  >
                    <div className="analytics-security-heading">
                      <div>
                        <p className="section-kicker">Đối soát</p>
                        <h3 id="analytics-reconciliation-heading">
                          <ShieldCheck size={18} />
                          Đối soát số liệu
                        </h3>
                      </div>
                      <span
                        className={`analytics-security-status ${
                          analyticsSummary.reconciliation.status === 'NEEDS_REVIEW'
                            ? 'analytics-security-status--warning'
                            : ''
                        }`}
                      >
                        {analyticsSummary.reconciliation.status === 'STABLE'
                          ? 'Ổn định'
                          : 'Cần kiểm tra'}
                      </span>
                    </div>
                    <p className="document-view-context">
                      So sánh số liệu analytics với metadata tài liệu theo bộ lọc hiện tại.
                    </p>
                    {analyticsSummary.reconciliation.checks.length === 0 ? (
                      <p className="document-view-context">Chưa có dữ liệu đối soát.</p>
                    ) : (
                      <div
                        className="analytics-table analytics-table--reconciliation"
                        role="table"
                        aria-label="Đối soát số liệu phân tích"
                      >
                        <div className="analytics-row analytics-row--header" role="row">
                          <span role="columnheader">Chỉ số</span>
                          <span role="columnheader">Analytics</span>
                          <span role="columnheader">Metadata</span>
                          <span role="columnheader">Độ lệch</span>
                          <span role="columnheader">Trạng thái</span>
                        </div>
                        {analyticsSummary.reconciliation.checks.map((check) => (
                          <div className="analytics-row" role="row" key={check.key}>
                            <span role="cell">{check.label}</span>
                            <span role="cell">{check.analyticsValue}</span>
                            <span role="cell">{check.metadataValue}</span>
                            <span role="cell">{check.delta}</span>
                            <span role="cell">
                              {check.status === 'STABLE' ? 'Ổn định' : 'Cần kiểm tra'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  <section
                    className="analytics-storage-panel"
                    aria-labelledby="analytics-storage-heading"
                  >
                    <div className="analytics-security-heading">
                      <div>
                        <p className="section-kicker">Dung lượng</p>
                        <h3 id="analytics-storage-heading">
                          <Archive size={18} />
                          Dung lượng lưu trữ
                        </h3>
                      </div>
                      <span className="analytics-security-status">
                        {analyticsSummary.storage.documentCount} tài liệu
                      </span>
                    </div>
                    <div className="analytics-storage-grid">
                      <div className="analytics-storage-card analytics-storage-card--total">
                        <span>Tổng dung lượng</span>
                        <strong>
                          {formatAnalyticsStorageSize(analyticsSummary.storage.sizeBytes)}
                        </strong>
                        <small>{analyticsSummary.storage.documentCount} tài liệu</small>
                      </div>
                      <div className="analytics-storage-card">
                        <span>Sẵn sàng</span>
                        <strong>
                          {formatAnalyticsStorageSize(analyticsSummary.storage.readySizeBytes)}
                        </strong>
                        <small>{analyticsSummary.storage.readyCount} tài liệu</small>
                      </div>
                      <div className="analytics-storage-card">
                        <span>Bị từ chối</span>
                        <strong>
                          {formatAnalyticsStorageSize(analyticsSummary.storage.rejectedSizeBytes)}
                        </strong>
                        <small>{analyticsSummary.storage.rejectedCount} tài liệu</small>
                      </div>
                      <div className="analytics-storage-card">
                        <span>Loại file lớn nhất</span>
                        <strong>
                          {analyticsSummary.storage.byFileType[0]?.label ?? 'Chưa có'}
                        </strong>
                        <small>
                          {analyticsSummary.storage.byFileType[0]
                            ? formatAnalyticsStorageSize(
                                analyticsSummary.storage.byFileType[0].sizeBytes,
                              )
                            : '0 KB'}
                        </small>
                      </div>
                    </div>
                    <div className="analytics-storage-tables">
                      <div>
                        <h4>Theo phòng ban</h4>
                        {analyticsSummary.storage.byDepartment.length === 0 ? (
                          <p className="document-view-context">
                            Chưa có dữ liệu dung lượng phòng ban.
                          </p>
                        ) : (
                          <div className="analytics-storage-list">
                            {analyticsSummary.storage.byDepartment.map((bucket) => (
                              <div className="analytics-storage-list-row" key={bucket.key}>
                                <span>{departmentLabelFor(bucket.key)}</span>
                                <strong>{formatAnalyticsStorageSize(bucket.sizeBytes)}</strong>
                                <small>{bucket.documentCount} tài liệu</small>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                      <div>
                        <h4>Theo phân loại</h4>
                        {analyticsSummary.storage.byClassification.length === 0 ? (
                          <p className="document-view-context">
                            Chưa có dữ liệu dung lượng phân loại.
                          </p>
                        ) : (
                          <div className="analytics-storage-list">
                            {analyticsSummary.storage.byClassification.map((bucket) => (
                              <div className="analytics-storage-list-row" key={bucket.key}>
                                <span>
                                  {analyticsClassificationLabels[bucket.key] ?? bucket.label}
                                </span>
                                <strong>{formatAnalyticsStorageSize(bucket.sizeBytes)}</strong>
                                <small>{bucket.documentCount} tài liệu</small>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </section>

                  <section
                    className="analytics-storage-panel"
                    aria-labelledby="analytics-actor-heading"
                  >
                    <div className="analytics-security-heading">
                      <div>
                        <p className="section-kicker">Người dùng</p>
                        <h3 id="analytics-actor-heading">
                          <Users size={18} />
                          Hoạt động người dùng
                        </h3>
                      </div>
                      <span className="analytics-security-status">
                        {analyticsSummary.byActor.length} người dùng
                      </span>
                    </div>
                    <p className="document-view-context">
                      Xếp hạng theo tổng số thao tác upload, xử lý, tải xuống và chia sẻ trong bộ
                      lọc hiện tại.
                    </p>
                    {analyticsSummary.byActor.length === 0 ? (
                      <div className="empty-state">
                        <Users size={28} />
                        <h3>Chưa có dữ liệu người dùng</h3>
                        <p>Các thao tác mới sẽ được tổng hợp tại đây.</p>
                      </div>
                    ) : (
                      <div
                        className="analytics-table analytics-table--actor"
                        role="table"
                        aria-label="Phân tích hoạt động người dùng"
                      >
                        <div className="analytics-row analytics-row--header" role="row">
                          <span role="columnheader">Người dùng</span>
                          <span role="columnheader">Phòng ban</span>
                          <span role="columnheader">Tổng</span>
                          <span role="columnheader">Upload</span>
                          <span role="columnheader">Tải xuống</span>
                          <span role="columnheader">Chia sẻ</span>
                        </div>
                        {analyticsSummary.byActor.slice(0, 5).map((bucket) => (
                          <div className="analytics-row" role="row" key={bucket.key}>
                            <span role="cell">
                              <button
                                className="analytics-cell-button"
                                type="button"
                                onClick={() =>
                                  openAnalyticsBucketDrilldown(analyticsActorDrilldown(bucket))
                                }
                              >
                                {analyticsActorLabel(bucket)}
                              </button>
                            </span>
                            <span role="cell">
                              {bucket.departmentId
                                ? departmentLabelFor(bucket.departmentId)
                                : 'Không xác định'}
                            </span>
                            <span role="cell">{analyticsActorTotal(bucket)}</span>
                            <span role="cell">{bucket.uploadIntentCreated}</span>
                            <span role="cell">{bucket.downloadRequested}</span>
                            <span role="cell">
                              {bucket.shareRequested + bucket.shareGranted + bucket.shareApproved}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  <div className="analytics-tables">
                    <section aria-labelledby="analytics-by-day-heading">
                      <h3 id="analytics-by-day-heading">Xu hướng theo ngày</h3>
                      <div className="analytics-table" role="table" aria-label="Xu hướng theo ngày">
                        <div className="analytics-row analytics-row--header" role="row">
                          <span role="columnheader">Ngày</span>
                          <span role="columnheader">Upload</span>
                          <span role="columnheader">Sẵn sàng</span>
                          <span role="columnheader">Từ chối</span>
                          <span role="columnheader">Tải xuống</span>
                          <span role="columnheader">Chia sẻ</span>
                        </div>
                        {analyticsSummary.byDay.map((bucket) => (
                          <div className="analytics-row" role="row" key={bucket.key}>
                            <span role="cell">
                              <button
                                className="analytics-cell-button"
                                type="button"
                                onClick={() =>
                                  openAnalyticsBucketDrilldown(
                                    analyticsBucketDrilldown(
                                      `day-${bucket.key}`,
                                      `Ngày ${formatAnalyticsDayLabel(bucket.label)}`,
                                      analyticsFilterContext,
                                      bucket,
                                    ),
                                  )
                                }
                              >
                                {formatAnalyticsDayLabel(bucket.label)}
                              </button>
                            </span>
                            <span role="cell">{bucket.uploadIntentCreated}</span>
                            <span role="cell">{bucket.ready}</span>
                            <span role="cell">{bucket.rejected}</span>
                            <span role="cell">{bucket.downloadRequested}</span>
                            <span role="cell">
                              {bucket.shareRequested + bucket.shareGranted + bucket.shareApproved}
                            </span>
                          </div>
                        ))}
                      </div>
                    </section>

                    <section aria-labelledby="analytics-by-department-heading">
                      <h3 id="analytics-by-department-heading">Theo phòng ban</h3>
                      {analyticsSummary.byDepartment.length === 0 ? (
                        <div className="empty-state">
                          <BarChart3 size={28} />
                          <h3>Chưa có dữ liệu phòng ban</h3>
                          <p>Upload, tải xuống và chia sẻ mới sẽ xuất hiện tại đây.</p>
                        </div>
                      ) : (
                        <div
                          className="analytics-table analytics-table--compact"
                          role="table"
                          aria-label="Phân tích theo phòng ban"
                        >
                          <div className="analytics-row analytics-row--header" role="row">
                            <span role="columnheader">Phòng ban</span>
                            <span role="columnheader">Upload</span>
                            <span role="columnheader">Sẵn sàng</span>
                            <span role="columnheader">Tải xuống</span>
                            <span role="columnheader">Chia sẻ</span>
                          </div>
                          {analyticsSummary.byDepartment.map((bucket) => (
                            <div className="analytics-row" role="row" key={bucket.key}>
                              <span role="cell">
                                <button
                                  className="analytics-cell-button"
                                  type="button"
                                  onClick={() =>
                                    openAnalyticsBucketDrilldown(
                                      analyticsBucketDrilldown(
                                        `department-${bucket.key}`,
                                        `Phòng ban ${departmentLabelFor(bucket.key)}`,
                                        analyticsFilterContext,
                                        bucket,
                                      ),
                                    )
                                  }
                                >
                                  {departmentLabelFor(bucket.key)}
                                </button>
                              </span>
                              <span role="cell">{bucket.uploadIntentCreated}</span>
                              <span role="cell">{bucket.ready}</span>
                              <span role="cell">{bucket.downloadRequested}</span>
                              <span role="cell">
                                {bucket.shareRequested + bucket.shareGranted + bucket.shareApproved}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>

                    <section aria-labelledby="analytics-by-classification-heading">
                      <h3 id="analytics-by-classification-heading">Theo phân loại</h3>
                      {analyticsSummary.byClassification.length === 0 ? (
                        <div className="empty-state">
                          <ShieldCheck size={28} />
                          <h3>Chưa có dữ liệu phân loại</h3>
                          <p>Các tài liệu được xử lý xong sẽ bổ sung số liệu phân loại.</p>
                        </div>
                      ) : (
                        <div
                          className="analytics-table analytics-table--compact"
                          role="table"
                          aria-label="Phân tích theo phân loại"
                        >
                          <div className="analytics-row analytics-row--header" role="row">
                            <span role="columnheader">Phân loại</span>
                            <span role="columnheader">Upload</span>
                            <span role="columnheader">Sẵn sàng</span>
                            <span role="columnheader">Từ chối</span>
                            <span role="columnheader">Tải xuống</span>
                          </div>
                          {analyticsSummary.byClassification.map((bucket) => (
                            <div className="analytics-row" role="row" key={bucket.key}>
                              <span role="cell">
                                <button
                                  className="analytics-cell-button"
                                  type="button"
                                  onClick={() =>
                                    openAnalyticsBucketDrilldown(
                                      analyticsBucketDrilldown(
                                        `classification-${bucket.key}`,
                                        `Phân loại ${
                                          analyticsClassificationLabels[bucket.key] ?? bucket.label
                                        }`,
                                        analyticsFilterContext,
                                        bucket,
                                      ),
                                    )
                                  }
                                >
                                  {analyticsClassificationLabels[bucket.key] ?? bucket.label}
                                </button>
                              </span>
                              <span role="cell">{bucket.uploadIntentCreated}</span>
                              <span role="cell">{bucket.ready}</span>
                              <span role="cell">{bucket.rejected}</span>
                              <span role="cell">{bucket.downloadRequested}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  </div>
                </>
              )}

              {!analyticsLoading && !analyticsError && !analyticsSummary && (
                <div className="empty-state">
                  <BarChart3 size={28} />
                  <h3>Chưa có số liệu phân tích</h3>
                  <p>Các event upload, tải xuống và chia sẻ mới sẽ được tổng hợp tại đây.</p>
                </div>
              )}
            </section>
          )}

          {createUserOpen && canManageSystem && (
            <div className="share-modal-backdrop" role="presentation">
              <form
                className="share-modal admin-create-user-modal"
                aria-labelledby="create-user-heading"
                onSubmit={(event) => void submitCreateUser(event)}
              >
                <button
                  className="icon-button share-modal-close"
                  type="button"
                  onClick={closeCreateUserModal}
                  disabled={createUserSubmitting}
                  aria-label="Đóng tạo người dùng"
                  title="Đóng"
                >
                  <X size={18} />
                </button>
                <div className="share-modal-heading">
                  <span>Quản trị Cognito</span>
                  <h2 id="create-user-heading">Tạo người dùng</h2>
                </div>
                <div className="admin-create-user-grid">
                  <label>
                    <span>Email</span>
                    <input
                      type="email"
                      value={createUserForm.email}
                      onChange={(event) =>
                        setCreateUserForm((form) => ({ ...form, email: event.target.value }))
                      }
                      disabled={createUserSubmitting}
                      required
                    />
                  </label>
                  <label>
                    <span>Tên hiển thị</span>
                    <input
                      value={createUserForm.name}
                      onChange={(event) =>
                        setCreateUserForm((form) => ({ ...form, name: event.target.value }))
                      }
                      disabled={createUserSubmitting}
                      required
                    />
                  </label>
                  <label>
                    <span>Phòng ban</span>
                    <select
                      value={createUserForm.departmentId}
                      onChange={(event) =>
                        setCreateUserForm((form) => ({
                          ...form,
                          departmentId: event.target.value as DepartmentId,
                        }))
                      }
                      disabled={createUserSubmitting}
                    >
                      {allDepartmentOptions.map((department) => (
                        <option key={department.id} value={department.id}>
                          {department.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>Vai trò</span>
                    <select
                      value={createUserForm.role}
                      onChange={(event) =>
                        setCreateUserForm((form) => ({
                          ...form,
                          role: event.target.value as AdminRole,
                        }))
                      }
                      disabled={createUserSubmitting}
                    >
                      {adminRoleFilters
                        .filter((role) => role.value !== 'ALL')
                        .map((role) => (
                          <option key={role.value} value={role.value}>
                            {role.label}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label className="admin-create-user-password">
                    <span>Mật khẩu</span>
                    <input
                      type="password"
                      value={createUserForm.password}
                      onChange={(event) =>
                        setCreateUserForm((form) => ({ ...form, password: event.target.value }))
                      }
                      disabled={createUserSubmitting}
                      minLength={8}
                      required
                    />
                  </label>
                </div>
                {createUserError && (
                  <p className="upload-status upload-status--error" role="alert">
                    {createUserError}
                  </p>
                )}
                <div className="share-modal-actions">
                  <button className="primary-action" type="submit" disabled={createUserSubmitting}>
                    <FilePlus2 size={18} />
                    {createUserSubmitting ? 'Đang tạo...' : 'Tạo người dùng'}
                  </button>
                  <button
                    className="quiet-button"
                    type="button"
                    onClick={closeCreateUserModal}
                    disabled={createUserSubmitting}
                  >
                    Hủy
                  </button>
                </div>
              </form>
            </div>
          )}

          {editUserForm && canManageSystem && (
            <div className="share-modal-backdrop" role="presentation">
              <form
                className="share-modal admin-create-user-modal"
                aria-labelledby="edit-user-heading"
                onSubmit={(event) => void submitEditUser(event)}
              >
                <button
                  className="icon-button share-modal-close"
                  type="button"
                  onClick={closeEditUserModal}
                  disabled={editUserSubmitting}
                  aria-label="Đóng đổi vai trò"
                  title="Đóng"
                >
                  <X size={18} />
                </button>
                <div className="share-modal-heading">
                  <span>Quản trị Cognito</span>
                  <h2 id="edit-user-heading">Đổi vai trò</h2>
                </div>
                <p className="admin-modal-note">
                  Quyền xem và tải tài liệu của người dùng này sẽ được đồng bộ theo phòng ban/vai
                  trò mới sau khi phiên cũ bị thu hồi và họ đăng nhập lại.
                </p>
                <div className="admin-create-user-grid">
                  <label>
                    <span>Người dùng</span>
                    <input value={`${editUserForm.name} · ${editUserForm.email}`} disabled />
                  </label>
                  <label>
                    <span>Phòng ban</span>
                    <select
                      value={editUserForm.departmentId}
                      onChange={(event) =>
                        setEditUserForm((form) =>
                          form
                            ? { ...form, departmentId: event.target.value as DepartmentId }
                            : form,
                        )
                      }
                      disabled={editUserSubmitting}
                    >
                      {allDepartmentOptions.map((department) => (
                        <option key={department.id} value={department.id}>
                          {department.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="admin-create-user-password">
                    <span>Vai trò</span>
                    <select
                      value={editUserForm.role}
                      onChange={(event) =>
                        setEditUserForm((form) =>
                          form ? { ...form, role: event.target.value as AdminRole } : form,
                        )
                      }
                      disabled={editUserSubmitting}
                    >
                      {adminRoleFilters
                        .filter((role) => role.value !== 'ALL')
                        .map((role) => (
                          <option key={role.value} value={role.value}>
                            {role.label}
                          </option>
                        ))}
                    </select>
                  </label>
                </div>
                {editUserError && (
                  <p className="upload-status upload-status--error" role="alert">
                    {editUserError}
                  </p>
                )}
                <div className="share-modal-actions">
                  <button className="primary-action" type="submit" disabled={editUserSubmitting}>
                    <Users size={18} />
                    {editUserSubmitting ? 'Đang lưu...' : 'Lưu thay đổi'}
                  </button>
                  <button
                    className="quiet-button"
                    type="button"
                    onClick={closeEditUserModal}
                    disabled={editUserSubmitting}
                  >
                    Hủy
                  </button>
                </div>
              </form>
            </div>
          )}

          {resetPasswordUser && canManageSystem && (
            <div className="share-modal-backdrop" role="presentation">
              <form
                className="share-modal admin-create-user-modal"
                aria-labelledby="reset-password-heading"
                onSubmit={(event) => void submitResetPassword(event)}
              >
                <button
                  className="icon-button share-modal-close"
                  type="button"
                  onClick={closeResetPasswordModal}
                  disabled={resetPasswordSubmitting}
                  aria-label="Đóng reset mật khẩu"
                  title="Đóng"
                >
                  <X size={18} />
                </button>
                <div className="share-modal-heading">
                  <span>Quản trị Cognito</span>
                  <h2 id="reset-password-heading">Reset mật khẩu</h2>
                </div>
                <div className="admin-create-user-grid">
                  <label>
                    <span>Người dùng</span>
                    <input
                      value={`${resetPasswordUser.name} · ${resetPasswordUser.email}`}
                      disabled
                    />
                  </label>
                  <label>
                    <span>Mật khẩu mới</span>
                    <input
                      type="password"
                      value={resetPasswordValue}
                      onChange={(event) => setResetPasswordValue(event.target.value)}
                      disabled={resetPasswordSubmitting}
                      minLength={8}
                      required
                    />
                  </label>
                </div>
                <div className="share-modal-actions">
                  <button
                    className="primary-action"
                    type="submit"
                    disabled={resetPasswordSubmitting}
                  >
                    <ShieldCheck size={18} />
                    {resetPasswordSubmitting ? 'Đang reset...' : 'Reset mật khẩu'}
                  </button>
                  <button
                    className="quiet-button"
                    type="button"
                    onClick={closeResetPasswordModal}
                    disabled={resetPasswordSubmitting}
                  >
                    Hủy
                  </button>
                </div>
              </form>
            </div>
          )}

          {isOverviewView && (
            <div className="attention-strip">
              <div className="attention-number">
                <span>{String(processingCount).padStart(2, '0')}</span>
                <small>tài liệu đang xử lý</small>
              </div>
              <div className="attention-item">
                <ShieldCheck size={20} />
                <span>
                  <strong>{processingCount} tài liệu đang kiểm tra</strong>
                  <small>Thường hoàn tất trong dưới 2 phút</small>
                </span>
              </div>
              <div className="attention-item">
                <FileClock size={20} />
                <span>
                  <strong>{shareRequests.length} yêu cầu chia sẻ</strong>
                  <small>Đang chờ bạn phản hồi</small>
                </span>
              </div>
              <button
                className="text-action"
                type="button"
                onClick={() => handleViewChange('SHARE_REVIEWS')}
              >
                Xem hàng đợi
                <ChevronRight size={16} />
              </button>
            </div>
          )}

          {isDepartmentsView && (
            <section className="department-panel" aria-labelledby="departments-heading">
              <div className="panel-heading">
                <div>
                  <p className="section-kicker">Danh mục phòng ban</p>
                  <h2 id="departments-heading">Tài liệu theo phòng ban</h2>
                  <small>
                    {canManageSystem
                      ? 'Admin có thể mở tất cả phòng ban.'
                      : `Bạn chỉ có thể mở phòng ${departmentLabel}.`}
                  </small>
                </div>
                {canManageSystem && (
                  <button
                    type="button"
                    className="primary-action"
                    onClick={openCreateDepartmentDialog}
                  >
                    <FilePlus2 size={18} />
                    Tạo phòng ban
                  </button>
                )}
              </div>

              {createDepartmentMessage && (
                <p className="department-feedback" role="status">
                  {createDepartmentMessage}
                </p>
              )}
              {departmentsError && (
                <p className="document-load-error" role="alert">
                  {departmentsError}
                </p>
              )}
              {departmentsLoading && (
                <p className="document-view-context" role="status">
                  Đang tải danh mục phòng ban...
                </p>
              )}

              <div className="department-card-grid">
                {allDepartmentOptions.map((department) => {
                  const canOpenDepartment = canManageSystem || department.id === departmentId;
                  const documentCount = departmentCounts[department.id] ?? 0;
                  return (
                    <article
                      key={department.id}
                      className={
                        canOpenDepartment
                          ? 'department-card'
                          : 'department-card department-card--locked'
                      }
                    >
                      <button
                        type="button"
                        className="department-card-main"
                        disabled={!canOpenDepartment}
                        title={
                          canOpenDepartment
                            ? `Mở tài liệu phòng ${department.label}`
                            : 'Bạn không thuộc phòng ban này.'
                        }
                        onClick={() => handleDepartmentSelect(department.id)}
                      >
                        <span className="cabinet-code">{departmentShortCode(department.id)}</span>
                        <span>
                          <strong>{department.label}</strong>
                          <small>
                            {canOpenDepartment ? 'Có quyền xem' : 'Không có quyền xem'}
                          </small>
                        </span>
                        <strong className="department-card-count">{documentCount}</strong>
                        <small>{documentCount === 1 ? 'tài liệu' : 'tài liệu'}</small>
                      </button>
                      {canManageSystem && (
                        <div className="department-card-actions">
                          <button
                            type="button"
                            className="icon-button"
                            aria-label={`Mở thao tác phòng ${department.label}`}
                            title={`Thao tác phòng ${department.label}`}
                            onClick={() => toggleDepartmentMenu(department.id)}
                          >
                            <MoreHorizontal size={18} />
                          </button>
                          {openDepartmentMenuId === department.id && (
                            <div className="department-action-menu" role="menu">
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => openEditDepartmentDialog(department)}
                              >
                                Đổi tên
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                disabled={department.isSystem}
                                title={
                                  department.isSystem
                                    ? 'Không thể xóa phòng ban mặc định.'
                                    : 'Xóa phòng ban'
                                }
                                onClick={() => openDeleteDepartmentDialog(department)}
                              >
                                Xóa phòng ban
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {isShareReviewsView && canReviewShareRequests && (
            <section className="document-panel share-review-page" aria-labelledby="share-review-heading">
              <div className="panel-heading">
                <div>
                  <p className="section-kicker">Duyệt chia sẻ</p>
                  <h2 id="share-review-heading">Yêu cầu chia sẻ chờ duyệt</h2>
                  <small>{shareRequests.length} yêu cầu đang chờ</small>
                </div>
                <Users size={22} />
              </div>

              <div className="share-review-filters" aria-label="Lọc yêu cầu chia sẻ">
                {shareRequestFilters.map((filter) => (
                  <button
                    key={filter.value}
                    className={
                      shareRequestFilter === filter.value
                        ? 'share-review-filter is-active'
                        : 'share-review-filter'
                    }
                    type="button"
                    aria-pressed={shareRequestFilter === filter.value}
                    onClick={() => {
                      setShareRequestFilter(filter.value);
                      setShareRequestPage(1);
                    }}
                  >
                    {filter.label}
                  </button>
                ))}
              </div>

              {shareRequestsError && (
                <p className="document-load-error" role="alert">
                  {shareRequestsError}
                </p>
              )}
              {shareReviewMessage && (
                <p className="share-review-message" role="status">
                  {shareReviewMessage}
                </p>
              )}

              {shareRequests.length === 0 && !shareRequestsError ? (
                <p className="share-review-empty">Không có yêu cầu nào đang chờ.</p>
              ) : filteredShareRequests.length === 0 && !shareRequestsError ? (
                <p className="share-review-empty">Không có yêu cầu phù hợp bộ lọc.</p>
              ) : (
                <>
                  <ul className="share-review-list share-review-list--page">
                    {paginatedShareRequests.map((request) => (
                      <li key={request.shareRequestId}>
                        <div>
                          <strong>{request.title}</strong>
                          <span className="share-review-label">
                            {classificationLabels[request.classification]}
                          </span>
                          <dl>
                            <div>
                              <dt>Sở hữu</dt>
                              <dd>{request.sourceDepartmentId}</dd>
                            </div>
                            <div>
                              <dt>Nhận</dt>
                              <dd>{request.targetDepartmentId}</dd>
                            </div>
                          </dl>
                          <small>
                            {request.requestedByEmail} · {formatUpdatedAt(request.createdAt)}
                          </small>
                        </div>
                        <div className="share-review-actions">
                          <button
                            className="quiet-button"
                            disabled={reviewingShareRequestId === request.shareRequestId}
                            onClick={() => void handleApproveShareRequest(request.shareRequestId)}
                          >
                            Duyệt
                          </button>
                          <button
                            className="quiet-button quiet-button--danger"
                            disabled={reviewingShareRequestId === request.shareRequestId}
                            onClick={() => openRejectShareRequest(request)}
                          >
                            Từ chối
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                  <div
                    className="document-pagination share-review-pagination"
                    aria-label="Phân trang yêu cầu chia sẻ"
                  >
                    <p>
                      Đang xem {shareReviewStartIndex + 1}-{shareReviewEndIndex} trong{' '}
                      {filteredShareRequests.length} yêu cầu
                    </p>
                    <div>
                      <button
                        className="quiet-button"
                        type="button"
                        disabled={shareReviewCurrentPage <= 1}
                        onClick={() =>
                          setShareRequestPage((page) => Math.max(1, page - 1))
                        }
                      >
                        Trước
                      </button>
                      <span>
                        Trang {shareReviewCurrentPage} / {shareReviewTotalPages}
                      </span>
                      <button
                        className="quiet-button"
                        type="button"
                        disabled={shareReviewCurrentPage >= shareReviewTotalPages}
                        onClick={() =>
                          setShareRequestPage((page) =>
                            Math.min(shareReviewTotalPages, page + 1),
                          )
                        }
                      >
                        Sau
                      </button>
                    </div>
                  </div>
                </>
              )}

              {rejectingShareRequest && (
                <form className="share-reject-form" onSubmit={handleRejectShareRequest}>
                  <div>
                    <p className="section-kicker">Lý do từ chối</p>
                    <strong>{rejectingShareRequest?.title}</strong>
                  </div>
                  <label>
                    <span className="sr-only">Lý do từ chối</span>
                    <textarea
                      value={rejectionReason}
                      onChange={(event) => setRejectionReason(event.target.value)}
                      placeholder="Nhập lý do để người yêu cầu biết cần điều chỉnh gì."
                      disabled={reviewingShareRequestId === rejectingShareRequest?.shareRequestId}
                      rows={3}
                    />
                  </label>
                  {rejectionError && (
                    <p className="share-reject-error" role="alert">
                      {rejectionError}
                    </p>
                  )}
                  <div className="share-review-actions">
                    <button
                      className="quiet-button quiet-button--danger"
                      type="submit"
                      disabled={reviewingShareRequestId === rejectingShareRequest?.shareRequestId}
                    >
                      Xác nhận từ chối
                    </button>
                    <button
                      className="quiet-button"
                      type="button"
                      disabled={reviewingShareRequestId === rejectingShareRequest?.shareRequestId}
                      onClick={closeRejectShareRequest}
                    >
                      Hủy
                    </button>
                  </div>
                </form>
              )}
            </section>
          )}

          {!isAdminView &&
            !isAdminAuditView &&
            !isAnalyticsView &&
            !isDepartmentsView &&
            !isShareReviewsView && (
            <div className={isOverviewView ? 'content-grid' : 'content-grid content-grid--single'}>
              <section className="document-panel" aria-labelledby="recent-heading">
                <div className="panel-heading">
                  <div>
                    <p className="section-kicker">
                      {isOverviewView
                        ? 'Sổ cập nhật'
                        : isSharedView
                          ? 'Phạm vi chia sẻ'
                          : isRecentView
                            ? 'Dòng thời gian'
                            : isBookmarkedView
                              ? 'Lối tắt'
                              : isDepartmentView
                                ? 'Phòng ban'
                                : 'Kho tài liệu'}
                    </p>
                    <h2 id="recent-heading">
                      {isOverviewView
                        ? 'Tài liệu gần đây'
                        : isSharedView
                          ? 'Tài liệu được chia sẻ'
                          : isRecentView
                            ? 'Tài liệu cập nhật gần đây'
                            : isBookmarkedView
                              ? 'Tài liệu đã đánh dấu'
                              : isDepartmentView
                                ? 'Danh sách tài liệu phòng ban'
                                : 'Tất cả tài liệu'}
                    </h2>
                  </div>
                  <div className="panel-tools">
                    <button
                      className="quiet-button"
                      type="button"
                      onClick={() => void refreshDocuments(true)}
                      disabled={documentsLoading}
                    >
                      <RefreshCw size={16} />
                      {documentsLoading ? 'Đang cập nhật' : 'Làm mới'}
                    </button>
                    <button
                      className="quiet-button"
                      type="button"
                      onClick={() => {
                        resetDocumentFilters();
                        handleViewChange('ALL_DOCUMENTS');
                      }}
                    >
                      Xem tất cả
                    </button>
                  </div>
                </div>

                <p className="document-refresh-status" aria-live="polite">
                  {lastDocumentsUpdatedAt
                    ? `Cập nhật lần cuối ${formatRefreshTime(lastDocumentsUpdatedAt)}`
                    : 'Đang chờ dữ liệu mới nhất'}
                </p>

                <div className="document-filters" aria-label="Bộ lọc tài liệu">
                  <label>
                    <span>Trạng thái</span>
                    <select
                      value={statusFilter}
                      onChange={(event) =>
                        setStatusFilter(event.target.value as DocumentStatusFilter)
                      }
                    >
                      {documentStatusFilters.map((filter) => (
                        <option key={filter.value} value={filter.value}>
                          {filter.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>Phân loại</span>
                    <select
                      value={classificationFilter}
                      onChange={(event) =>
                        setClassificationFilter(event.target.value as DocumentClassificationFilter)
                      }
                    >
                      {documentClassificationFilters.map((filter) => (
                        <option key={filter.value} value={filter.value}>
                          {filter.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>Phạm vi</span>
                    <select
                      value={accessScopeFilter}
                      onChange={(event) =>
                        setAccessScopeFilter(event.target.value as DocumentAccessScopeFilter)
                      }
                    >
                      {documentAccessScopeFilters.map((filter) => (
                        <option key={filter.value} value={filter.value}>
                          {filter.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>Sắp xếp</span>
                    <select
                      value={documentSort}
                      onChange={(event) => setDocumentSort(event.target.value as DocumentSort)}
                    >
                      {documentSortOptions.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>Số dòng</span>
                    <select
                      value={pageSize}
                      onChange={(event) =>
                        setPageSize(Number(event.target.value) as typeof pageSize)
                      }
                    >
                      {documentPageSizeOptions.map((option) => (
                        <option key={option} value={option}>
                          {option} tài liệu
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    className="quiet-button"
                    type="button"
                    onClick={resetDocumentFilters}
                    disabled={!filtersActive}
                  >
                    Xóa lọc
                  </button>
                </div>

                <p className="document-view-context">{documentViewContext}</p>

                {selectedDocumentIds.size > 0 && (
                  <div className="bulk-action-bar" role="status" aria-live="polite">
                    <span>Đã chọn {selectedDocumentIds.size} tài liệu</span>
                    <div>
                      <button
                        className="quiet-button"
                        type="button"
                        onClick={clearDocumentSelection}
                      >
                        Bỏ chọn
                      </button>
                      <button
                        className="quiet-button"
                        type="button"
                        disabled={!selectedReadyDocument}
                        onClick={() => {
                          if (selectedReadyDocument) {
                            void handleQuickDownload(selectedReadyDocument.id);
                          }
                        }}
                      >
                        <Download size={16} />
                        Tải xuống
                      </button>
                    </div>
                  </div>
                )}

                <div className="document-header">
                  <label className="selection-checkbox selection-checkbox--header">
                    <input
                      type="checkbox"
                      aria-label="Chọn tất cả tài liệu trên trang"
                      aria-checked={currentPageSelectionState}
                      checked={currentPageSelectionState === true}
                      disabled={paginatedDocuments.length === 0}
                      onChange={toggleCurrentPageSelection}
                    />
                    <span />
                  </label>
                  <span>Tài liệu</span>
                  <span>Người cập nhật</span>
                  <span>Phiên bản</span>
                  <span />
                </div>

                <div className="document-list">
                  {documentsError && (
                    <p className="document-load-error" role="alert">
                      {documentsError}
                    </p>
                  )}
                  {downloadError && (
                    <p className="document-load-error" role="alert">
                      {downloadError}
                    </p>
                  )}

                  {documentsLoading && documents.length === 0 && (
                    <div className="empty-state" aria-live="polite">
                      <FileClock size={28} />
                      <h3>Đang tải tài liệu</h3>
                      <p>Hệ thống đang lấy danh sách mới nhất.</p>
                    </div>
                  )}

                  {paginatedDocuments.map((document) => (
                    <article className="document-row" key={document.id}>
                      <label className="selection-checkbox">
                        <input
                          type="checkbox"
                          aria-label={`Chọn ${document.title}`}
                          checked={selectedDocumentIds.has(document.id)}
                          onChange={() => toggleDocumentSelection(document.id)}
                        />
                        <span />
                      </label>
                      <div className="document-identity">
                        <FileTypeMark type={document.type} />
                        <div>
                          <div className="document-title-line">
                            <h3>
                              <button
                                className="document-title-button"
                                onClick={() => navigate(`/documents/${document.id}`)}
                              >
                                {document.title}
                              </button>
                            </h3>
                          </div>
                          <p>
                            {document.department}
                            <span aria-hidden="true">·</span>
                            {document.size}
                            <span
                              className={`classification classification--${document.classification.replaceAll(' ', '-')}`}
                            >
                              {document.classification}
                            </span>
                            <span className="access-scope-label">
                              {accessScopeLabels[document.accessScope]}
                            </span>
                          </p>
                          {document.statusReason && (
                            <p className="document-reason" title={document.statusReason}>
                              {document.statusReason}
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="document-owner">
                        <strong>{document.owner}</strong>
                        <small>{document.updated}</small>
                      </div>
                      <div className="version-spine">
                        <span>v{document.version}</span>
                        <small
                          className={`document-status document-status--${document.status.toLowerCase()}`}
                        >
                          {statusLabels[document.status]}
                        </small>
                      </div>
                      <div className="row-actions">
                        <button
                          className={
                            bookmarkedDocumentIds.has(document.id)
                              ? 'icon-button is-bookmarked'
                              : 'icon-button'
                          }
                          aria-label={
                            bookmarkedDocumentIds.has(document.id)
                              ? `Bỏ đánh dấu ${document.title}`
                              : `Đánh dấu ${document.title}`
                          }
                          title={
                            bookmarkedDocumentIds.has(document.id)
                              ? 'Bỏ đánh dấu tài liệu'
                              : 'Đánh dấu tài liệu'
                          }
                          aria-pressed={bookmarkedDocumentIds.has(document.id)}
                          onClick={() => toggleDocumentBookmark(document.id)}
                        >
                          <Star
                            size={17}
                            fill={bookmarkedDocumentIds.has(document.id) ? 'currentColor' : 'none'}
                          />
                        </button>
                        <button
                          className="icon-button"
                          aria-label={
                            downloadingDocumentId === document.id
                              ? `Đang tải ${document.title}`
                              : `Tải ${document.title}`
                          }
                          disabled={
                            document.status !== 'READY' || downloadingDocumentId === document.id
                          }
                          title={
                            downloadingDocumentId === document.id
                              ? 'Đang tạo liên kết tải xuống'
                              : document.status === 'READY'
                                ? 'Tải tài liệu xuống'
                                : 'Tài liệu chưa sẵn sàng để tải xuống'
                          }
                          onClick={() => void handleQuickDownload(document.id)}
                        >
                          <Download size={17} />
                        </button>
                        <div
                          className="row-menu"
                          ref={openDocumentMenuId === document.id ? documentMenuRef : undefined}
                        >
                          <button
                            className="icon-button"
                            aria-label={`Tùy chọn cho ${document.title}`}
                            aria-expanded={openDocumentMenuId === document.id}
                            aria-haspopup="menu"
                            title="Mở menu thao tác tài liệu"
                            onClick={() => toggleDocumentMenu(document.id)}
                          >
                            <MoreHorizontal size={18} />
                          </button>
                          {openDocumentMenuId === document.id && (
                            <div className="row-action-menu" role="menu">
                              <button
                                type="button"
                                role="menuitem"
                                title="Mở trang chi tiết tài liệu"
                                onClick={() => navigateToDocument(document.id)}
                              >
                                <Eye size={15} />
                                Xem chi tiết
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                title={
                                  downloadingDocumentId === document.id
                                    ? 'Đang tạo liên kết tải xuống'
                                    : document.status === 'READY'
                                      ? 'Tải tài liệu xuống'
                                      : 'Tài liệu chưa sẵn sàng để tải xuống'
                                }
                                disabled={
                                  document.status !== 'READY' ||
                                  downloadingDocumentId === document.id
                                }
                                onClick={() => {
                                  closeDocumentMenu();
                                  void handleQuickDownload(document.id);
                                }}
                              >
                                <Download size={15} />
                                {downloadingDocumentId === document.id ? 'Đang tải' : 'Tải xuống'}
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                title={
                                  bookmarkedDocumentIds.has(document.id)
                                    ? 'Bỏ đánh dấu tài liệu'
                                    : 'Đánh dấu tài liệu'
                                }
                                onClick={() => {
                                  toggleDocumentBookmark(document.id);
                                  closeDocumentMenu();
                                }}
                              >
                                <Star
                                  size={15}
                                  fill={
                                    bookmarkedDocumentIds.has(document.id) ? 'currentColor' : 'none'
                                  }
                                />
                                {bookmarkedDocumentIds.has(document.id)
                                  ? 'Bỏ đánh dấu'
                                  : 'Đánh dấu'}
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                title="Xem lịch sử hoạt động của tài liệu"
                                onClick={() => navigateToDocument(document.id, '#audit-heading')}
                              >
                                <History size={15} />
                                Lịch sử hoạt động
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                title="Chia sẻ tài liệu cho phòng ban khác"
                                onClick={() => openInlineShare(document)}
                              >
                                <Share2 size={15} />
                                Chia sẻ
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </article>
                  ))}

                  {!documentsLoading && !documentsError && filteredDocuments.length === 0 && (
                    <div className="empty-state">
                      <Archive size={28} />
                      <h3>{emptyStateTitle}</h3>
                      <p>{emptyStateDescription}</p>
                      {documents.length > 0 && filtersActive && (
                        <button
                          className="quiet-button"
                          type="button"
                          onClick={resetDocumentFilters}
                        >
                          Xóa lọc
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="document-pagination" aria-label="Phân trang tài liệu">
                  <p>
                    {sortedDocuments.length === 0
                      ? 'Không có tài liệu để hiển thị'
                      : `Đang xem ${pageStartIndex + 1}-${pageEndIndex} trong ${sortedDocuments.length} tài liệu`}
                  </p>
                  <div>
                    <button
                      className="quiet-button"
                      type="button"
                      disabled={safeCurrentPage <= 1}
                      onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
                    >
                      Trước
                    </button>
                    <span>
                      Trang {safeCurrentPage} / {totalPages}
                    </span>
                    <button
                      className="quiet-button"
                      type="button"
                      disabled={safeCurrentPage >= totalPages}
                      onClick={() => setCurrentPage((page) => Math.min(totalPages, page + 1))}
                    >
                      Sau
                    </button>
                  </div>
                </div>
              </section>

              {isOverviewView && (
                <aside className="activity-panel" aria-labelledby="activity-heading">
                  {false && canReviewShareRequests && (
                    <section
                      ref={shareReviewPanelRef}
                      className="share-review-panel"
                      aria-labelledby="share-review-heading"
                    >
                      <div className="panel-heading panel-heading--compact">
                        <div>
                          <p className="section-kicker">Duyệt chia sẻ</p>
                          <h2 id="share-review-heading">Yêu cầu chia sẻ chờ duyệt</h2>
                          <small>{shareRequests.length} yêu cầu đang chờ</small>
                        </div>
                        <Users size={19} />
                      </div>

                      <div className="share-review-filters" aria-label="Lọc yêu cầu chia sẻ">
                        {shareRequestFilters.map((filter) => (
                          <button
                            key={filter.value}
                            className={
                              shareRequestFilter === filter.value
                                ? 'share-review-filter is-active'
                                : 'share-review-filter'
                            }
                            type="button"
                            aria-pressed={shareRequestFilter === filter.value}
                            onClick={() => setShareRequestFilter(filter.value)}
                          >
                            {filter.label}
                          </button>
                        ))}
                      </div>

                      {shareRequestsError && (
                        <p className="document-load-error" role="alert">
                          {shareRequestsError}
                        </p>
                      )}
                      {shareReviewMessage && (
                        <p className="share-review-message" role="status">
                          {shareReviewMessage}
                        </p>
                      )}

                      {shareRequests.length === 0 && !shareRequestsError ? (
                        <p className="share-review-empty">Không có yêu cầu nào đang chờ.</p>
                      ) : filteredShareRequests.length === 0 && !shareRequestsError ? (
                        <p className="share-review-empty">Không có yêu cầu phù hợp bộ lọc.</p>
                      ) : (
                        <ul className="share-review-list">
                          {filteredShareRequests.map((request) => (
                            <li key={request.shareRequestId}>
                              <div>
                                <strong>{request.title}</strong>
                                <span className="share-review-label">
                                  {classificationLabels[request.classification]}
                                </span>
                                <dl>
                                  <div>
                                    <dt>Sở hữu</dt>
                                    <dd>{request.sourceDepartmentId}</dd>
                                  </div>
                                  <div>
                                    <dt>Nhận</dt>
                                    <dd>{request.targetDepartmentId}</dd>
                                  </div>
                                </dl>
                                <small>
                                  {request.requestedByEmail} · {formatUpdatedAt(request.createdAt)}
                                </small>
                              </div>
                              <div className="share-review-actions">
                                <button
                                  className="quiet-button"
                                  disabled={reviewingShareRequestId === request.shareRequestId}
                                  onClick={() =>
                                    void handleApproveShareRequest(request.shareRequestId)
                                  }
                                >
                                  Duyệt
                                </button>
                                <button
                                  className="quiet-button quiet-button--danger"
                                  disabled={reviewingShareRequestId === request.shareRequestId}
                                  onClick={() => openRejectShareRequest(request)}
                                >
                                  Từ chối
                                </button>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}

                      {rejectingShareRequest && (
                        <form className="share-reject-form" onSubmit={handleRejectShareRequest}>
                          <div>
                            <p className="section-kicker">Lý do từ chối</p>
                            <strong>{rejectingShareRequest?.title}</strong>
                          </div>
                          <label>
                            <span className="sr-only">Lý do từ chối</span>
                            <textarea
                              value={rejectionReason}
                              onChange={(event) => setRejectionReason(event.target.value)}
                              placeholder="Nhập lý do để người yêu cầu biết cần điều chỉnh gì."
                              disabled={
                                reviewingShareRequestId === rejectingShareRequest?.shareRequestId
                              }
                              rows={3}
                            />
                          </label>
                          {rejectionError && (
                            <p className="share-reject-error" role="alert">
                              {rejectionError}
                            </p>
                          )}
                          <div className="share-review-actions">
                            <button
                              className="quiet-button quiet-button--danger"
                              type="submit"
                              disabled={
                                reviewingShareRequestId === rejectingShareRequest?.shareRequestId
                              }
                            >
                              Xác nhận từ chối
                            </button>
                            <button
                              className="quiet-button"
                              type="button"
                              disabled={
                                reviewingShareRequestId === rejectingShareRequest?.shareRequestId
                              }
                              onClick={closeRejectShareRequest}
                            >
                              Hủy
                            </button>
                          </div>
                        </form>
                      )}
                    </section>
                  )}

                  <div className="panel-heading panel-heading--compact">
                    <div>
                      <p className="section-kicker">Dòng thời gian</p>
                      <h2 id="activity-heading">Hoạt động gần đây</h2>
                    </div>
                    <button
                      className="icon-button"
                      type="button"
                      aria-label="Làm mới hoạt động gần đây"
                      title="Làm mới hoạt động gần đây"
                      disabled={documentsLoading}
                      onClick={() => void refreshDocuments(true)}
                    >
                      <History size={19} />
                    </button>
                  </div>

                  {dashboardActivities.length === 0 ? (
                    <p className="share-review-empty">Chưa có hoạt động tài liệu.</p>
                  ) : (
                    <ol className="activity-list">
                      {dashboardActivities.map((activity) => (
                        <li key={`${activity.time}-${activity.target}`}>
                          <time>{activity.time}</time>
                          <div>
                            <p>{activity.action}</p>
                            <button>Xem {activity.target}</button>
                          </div>
                        </li>
                      ))}
                    </ol>
                  )}

                  <div className="security-note">
                    <ShieldCheck size={22} />
                    <div>
                      <strong>Không có cảnh báo quyền truy cập</strong>
                      <p>Lần kiểm tra gần nhất lúc 10:30.</p>
                    </div>
                  </div>

                  {canManageSystem && (
                    <button
                      className="activity-link"
                      type="button"
                      onClick={() => handleViewChange('ADMIN_AUDIT')}
                    >
                      Mở lịch sử đầy đủ
                      <ChevronRight size={16} />
                    </button>
                  )}
                </aside>
              )}
            </div>
          )}

          {createDepartmentOpen && (
            <div
              className="share-modal-backdrop"
              role="presentation"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) {
                  closeCreateDepartmentDialog();
                }
              }}
            >
              <form
                className="share-modal admin-create-user-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="create-department-heading"
                onSubmit={(event) => void handleCreateDepartmentSubmit(event)}
              >
                <button
                  className="icon-button share-modal-close"
                  type="button"
                  aria-label="Đóng tạo phòng ban"
                  onClick={closeCreateDepartmentDialog}
                >
                  <X size={18} />
                </button>
                <div className="share-modal-heading">
                  <p className="section-kicker">Quản trị phòng ban</p>
                  <h2 id="create-department-heading">Tạo phòng ban</h2>
                  <span>Phòng ban mới sẽ xuất hiện trong danh mục hiện tại.</span>
                </div>
                <label>
                  <span>Mã phòng ban</span>
                  <input
                    value={createDepartmentCode}
                    onChange={(event) => {
                      setCreateDepartmentCode(event.target.value.toUpperCase());
                      setCreateDepartmentError('');
                    }}
                    placeholder="VD: FIN"
                    disabled={departmentSubmitting}
                    autoFocus
                  />
                </label>
                <label>
                  <span>Tên phòng ban</span>
                  <input
                    value={createDepartmentName}
                    onChange={(event) => {
                      setCreateDepartmentName(event.target.value);
                      setCreateDepartmentError('');
                    }}
                    placeholder="VD: Tài chính"
                  />
                </label>
                {createDepartmentError && (
                  <p className="share-reject-error" role="alert">
                    {createDepartmentError}
                  </p>
                )}
                <div className="share-modal-actions">
                  <button className="primary-action" type="submit" disabled={departmentSubmitting}>
                    <FilePlus2 size={18} />
                    {departmentSubmitting ? '\u0110ang t\u1ea1o...' : 'T\u1ea1o ph\u00f2ng ban'}
                  </button>
                  <button
                    className="quiet-button"
                    type="button"
                    onClick={closeCreateDepartmentDialog}
                    disabled={departmentSubmitting}
                  >
                    Hủy
                  </button>
                </div>
              </form>
            </div>
          )}

          {editingDepartment && (
            <div
              className="share-modal-backdrop"
              role="presentation"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) {
                  closeEditDepartmentDialog();
                }
              }}
            >
              <form
                className="share-modal admin-create-user-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="edit-department-heading"
                onSubmit={(event) => void handleEditDepartmentSubmit(event)}
              >
                <button
                  className="icon-button share-modal-close"
                  type="button"
                  aria-label="Đóng chỉnh sửa phòng ban"
                  onClick={closeEditDepartmentDialog}
                >
                  <X size={18} />
                </button>
                <div className="share-modal-heading">
                  <p className="section-kicker">Quản trị phòng ban</p>
                  <h2 id="edit-department-heading">Chỉnh sửa phòng ban</h2>
                  <span>
                    {editingDepartment.isSystem
                      ? 'Phòng ban mặc định chỉ cho đổi tên hiển thị.'
                      : 'Mã phòng ban được giữ cố định để bảo toàn dữ liệu đã liên kết.'}
                  </span>
                </div>
                <label>
                  <span>Mã phòng ban</span>
                  <input
                    value={editDepartmentCode}
                    onChange={(event) => {
                      setEditDepartmentCode(event.target.value.toUpperCase());
                      setEditDepartmentError('');
                    }}
                    disabled
                  />
                </label>
                <label>
                  <span>Tên phòng ban</span>
                  <input
                    value={editDepartmentName}
                    onChange={(event) => {
                      setEditDepartmentName(event.target.value);
                      setEditDepartmentError('');
                    }}
                    disabled={departmentSubmitting}
                  />
                </label>
                {editDepartmentError && (
                  <p className="share-reject-error" role="alert">
                    {editDepartmentError}
                  </p>
                )}
                <div className="share-modal-actions">
                  <button className="primary-action" type="submit" disabled={departmentSubmitting}>
                    <Settings size={18} />
                    {departmentSubmitting ? '\u0110ang l\u01b0u...' : 'L\u01b0u thay \u0111\u1ed5i'}
                  </button>
                  <button
                    className="quiet-button"
                    type="button"
                    onClick={closeEditDepartmentDialog}
                    disabled={departmentSubmitting}
                  >
                    Hủy
                  </button>
                </div>
              </form>
            </div>
          )}

          {deletingDepartment && (
            <div
              className="share-modal-backdrop"
              role="presentation"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) {
                  closeDeleteDepartmentDialog();
                }
              }}
            >
              <div
                className="share-modal admin-create-user-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="delete-department-heading"
              >
                <button
                  className="icon-button share-modal-close"
                  type="button"
                  aria-label="Đóng xóa phòng ban"
                  onClick={closeDeleteDepartmentDialog}
                >
                  <X size={18} />
                </button>
                <div className="share-modal-heading">
                  <p className="section-kicker">Quản trị phòng ban</p>
                  <h2 id="delete-department-heading">Xóa phòng ban</h2>
                  <span>{deletingDepartment.label}</span>
                </div>
                <p className="department-delete-copy">
                  Phòng ban tự tạo chỉ được xóa khi chưa có tài liệu. Thao tác này chỉ áp dụng cho
                  danh mục phòng ban trong giao diện hiện tại.
                </p>
                {deleteDepartmentError && (
                  <p className="share-reject-error" role="alert">
                    {deleteDepartmentError}
                  </p>
                )}
                <div className="share-modal-actions">
                  <button
                    className="quiet-button quiet-button--danger"
                    type="button"
                    onClick={() => void handleDeleteDepartment()}
                    disabled={departmentSubmitting}
                  >
                    {departmentSubmitting ? '\u0110ang x\u00f3a...' : 'X\u00f3a ph\u00f2ng ban'}
                  </button>
                  <button
                    className="quiet-button"
                    type="button"
                    onClick={closeDeleteDepartmentDialog}
                    disabled={departmentSubmitting}
                  >
                    Hủy
                  </button>
                </div>
              </div>
            </div>
          )}

          {shareDialogDocument && (
            <div
              className="share-modal-backdrop"
              role="presentation"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget && !inlineShareSubmitting) {
                  closeInlineShare();
                }
              }}
            >
              <form
                className="share-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="share-modal-heading"
                onSubmit={(event) => void handleInlineShareSubmit(event, shareDialogDocument)}
              >
                <button
                  className="icon-button share-modal-close"
                  type="button"
                  aria-label="Đóng chia sẻ"
                  disabled={inlineShareSubmitting}
                  onClick={closeInlineShare}
                >
                  <X size={18} />
                </button>
                <div className="share-modal-heading">
                  <p className="section-kicker">Chia sẻ an toàn</p>
                  <h2 id="share-modal-heading">Chia sẻ phòng ban</h2>
                  <span>{shareDialogDocument.title}</span>
                </div>
                <label>
                  <span>Phòng ban nhận</span>
                  <select
                    ref={shareDepartmentSelectRef}
                    value={inlineShareDepartmentId}
                    onChange={(event) => {
                      setInlineShareDepartmentId(event.target.value);
                      setInlineShareError('');
                      setInlineShareMessage('');
                    }}
                  >
                    <option value="">Chọn phòng ban</option>
                    {allDepartmentOptions
                      .filter((department) => department.id !== shareDialogDocument.departmentId)
                      .map((department) => (
                        <option key={department.id} value={department.id}>
                          {department.label}
                        </option>
                      ))}
                  </select>
                </label>
                <div className="share-modal-actions">
                  <button
                    className="primary-action"
                    type="submit"
                    disabled={inlineShareSubmitting || !inlineShareDepartmentId}
                  >
                    <Share2 size={17} />
                    {inlineShareSubmitting ? 'Đang chia sẻ' : 'Chia sẻ'}
                  </button>
                  <button
                    className="quiet-button"
                    type="button"
                    disabled={inlineShareSubmitting}
                    onClick={closeInlineShare}
                  >
                    Hủy
                  </button>
                </div>
                {inlineShareMessage && (
                  <p className="upload-status upload-status--success">{inlineShareMessage}</p>
                )}
                {inlineShareError && (
                  <p className="upload-status upload-status--error" role="alert">
                    {inlineShareError}
                  </p>
                )}
              </form>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
