import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { strFromU8, unzipSync } from 'fflate';
import {
  App,
  buildAnalyticsCsv,
  buildAnalyticsWorkbookBytes,
  getAnalyticsSecuritySignals,
} from './App';
import type { AnalyticsSummary } from './lib/analytics';

const mocks = vi.hoisted(() => ({
  createAdminUser: vi.fn(),
  listAdminAuditEvents: vi.fn(),
  listAdminUsers: vi.fn(),
  logout: vi.fn(),
  runAdminUserAction: vi.fn(),
  updateAdminUser: vi.fn(),
  getAnalyticsEvents: vi.fn(),
  getAnalyticsSummary: vi.fn(),
  archiveDepartment: vi.fn(),
  createDepartment: vi.fn(),
  listDepartments: vi.fn(),
  updateDepartment: vi.fn(),
  updateDisplayName: vi.fn(),
  changePassword: vi.fn(),
  listDocuments: vi.fn(),
  listPendingShareRequests: vi.fn(),
  approveShareRequest: vi.fn(),
  rejectShareRequest: vi.fn(),
  createDepartmentShare: vi.fn(),
  createDownloadIntent: vi.fn(),
  triggerBrowserDownload: vi.fn(),
  currentUser: {
    userId: 'user-1',
    email: 'user@example.com',
    displayName: 'Trịnh Anh',
    departmentId: 'TECH',
    roles: ['EMPLOYEE'],
  },
}));

vi.mock('./features/auth/AuthContext', () => ({
  useAuth: () => ({
    status: 'authenticated',
    currentUser: mocks.currentUser,
    errorMessage: null,
    login: vi.fn(),
    logout: mocks.logout,
    updateDisplayName: mocks.updateDisplayName,
    changePassword: mocks.changePassword,
  }),
}));

vi.mock('./lib/uploads', () => ({
  calculateSha256: vi.fn(),
  createUploadIntent: vi.fn(),
  uploadFileToSignedUrl: vi.fn(),
}));

vi.mock('./lib/admin-users', () => ({
  createAdminUser: mocks.createAdminUser,
  listAdminAuditEvents: mocks.listAdminAuditEvents,
  listAdminUsers: mocks.listAdminUsers,
  runAdminUserAction: mocks.runAdminUserAction,
  updateAdminUser: mocks.updateAdminUser,
}));

vi.mock('./lib/analytics', () => ({
  getAnalyticsEvents: mocks.getAnalyticsEvents,
  getAnalyticsSummary: mocks.getAnalyticsSummary,
}));

vi.mock('./lib/departments', () => ({
  archiveDepartment: mocks.archiveDepartment,
  createDepartment: mocks.createDepartment,
  listDepartments: mocks.listDepartments,
  updateDepartment: mocks.updateDepartment,
}));

vi.mock('./lib/documents', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listDocuments: mocks.listDocuments,
  listPendingShareRequests: mocks.listPendingShareRequests,
  approveShareRequest: mocks.approveShareRequest,
  rejectShareRequest: mocks.rejectShareRequest,
  createDepartmentShare: mocks.createDepartmentShare,
  createDownloadIntent: mocks.createDownloadIntent,
  triggerBrowserDownload: mocks.triggerBrowserDownload,
}));

const readyDocument = {
  documentId: 'document-1',
  title: 'Báo cáo tuần kỹ thuật',
  originalFileName: 'bao-cao.pdf',
  contentType: 'application/pdf',
  classification: 'INTERNAL',
  departmentId: 'TECH',
  ownerId: 'user-1',
  ownerEmail: 'user@example.com',
  accessScope: 'DEPARTMENT',
  sizeBytes: 1453085,
  currentVersion: 1,
  status: 'READY',
  updatedAt: '2026-06-20T06:30:28.640Z',
};

const scanningDocument = {
  ...readyDocument,
  documentId: 'document-2',
  title: 'Quy trình toàn công ty',
  originalFileName: 'quy-trinh.pdf',
  classification: 'PUBLIC',
  departmentId: 'HR',
  ownerId: 'user-2',
  ownerEmail: 'hr@example.com',
  accessScope: 'ALL_EMPLOYEES',
  status: 'SCANNING',
};

const rejectedDocument = {
  ...readyDocument,
  documentId: 'document-3',
  title: 'Tài liệu định dạng lỗi',
  originalFileName: 'loi.pdf',
  classification: 'RESTRICTED',
  departmentId: 'SA',
  ownerId: 'user-3',
  ownerEmail: 'sales@example.com',
  accessScope: 'DEPARTMENT',
  status: 'REJECTED',
  statusReason: 'Không thể nhận diện định dạng thực của file.',
};

function makeDocument(index: number, overrides: Record<string, unknown> = {}) {
  return {
    ...readyDocument,
    documentId: `document-${index}`,
    title: `Tài liệu ${String(index).padStart(2, '0')}`,
    originalFileName: `tai-lieu-${index}.pdf`,
    ownerEmail: `user-${index}@example.com`,
    updatedAt: `2026-06-${String(Math.min(index, 28)).padStart(2, '0')}T06:00:00.000Z`,
    ...overrides,
  };
}

const pendingShareRequests = [
  {
    shareRequestId: 'share-request-1',
    documentId: 'document-1',
    title: 'Bảng lương kỹ thuật',
    classification: 'CONFIDENTIAL',
    sourceDepartmentId: 'TECH',
    targetDepartmentId: 'HR',
    requestedByEmail: 'owner@example.com',
    createdAt: '2026-06-24T02:08:53.000Z',
  },
  {
    shareRequestId: 'share-request-2',
    documentId: 'document-2',
    title: 'Mã nguồn dự án',
    classification: 'RESTRICTED',
    sourceDepartmentId: 'TECH',
    targetDepartmentId: 'SA',
    requestedByEmail: 'dev@example.com',
    createdAt: '2026-06-24T03:10:00.000Z',
  },
];

const manyPendingShareRequests = Array.from({ length: 6 }, (_, index) => ({
  ...pendingShareRequests[index % pendingShareRequests.length]!,
  shareRequestId: `share-request-page-${index + 1}`,
  documentId: `document-page-${index + 1}`,
  title: `Yêu cầu chia sẻ ${index + 1}`,
  createdAt: `2026-06-24T0${index}:10:00.000Z`,
}));

const defaultDepartments = [
  {
    departmentId: 'HR',
    name: 'Nhân sự',
    status: 'ACTIVE',
    isSystem: true,
    documentCount: 0,
    createdAt: '1970-01-01T00:00:00.000Z',
    updatedAt: '1970-01-01T00:00:00.000Z',
  },
  {
    departmentId: 'TECH',
    name: 'Kỹ thuật',
    status: 'ACTIVE',
    isSystem: true,
    documentCount: 1,
    createdAt: '1970-01-01T00:00:00.000Z',
    updatedAt: '1970-01-01T00:00:00.000Z',
  },
  {
    departmentId: 'SA',
    name: 'Kinh doanh',
    status: 'ACTIVE',
    isSystem: true,
    documentCount: 0,
    createdAt: '1970-01-01T00:00:00.000Z',
    updatedAt: '1970-01-01T00:00:00.000Z',
  },
];

const adminUsers = [
  {
    id: 'user-admin-duy',
    name: 'Duy Admin',
    email: 'admin@example.com',
    departmentId: 'TECH',
    roles: ['SYSTEM_ADMIN', 'EMPLOYEE'],
    status: 'CONFIRMED',
    enabled: true,
    createdAt: '2026-06-29T08:30:00.000Z',
    updatedAt: '2026-06-29T08:30:00.000Z',
  },
  {
    id: 'user-han-hr',
    name: 'Han HR',
    email: 'hr.employee@example.com',
    departmentId: 'HR',
    roles: ['EMPLOYEE'],
    status: 'CONFIRMED',
    enabled: true,
    createdAt: '2026-06-29T08:35:00.000Z',
    updatedAt: '2026-06-29T08:35:00.000Z',
  },
  {
    id: 'user-hr-admin',
    name: 'Nguyễn An',
    email: 'admin.hr@example.com',
    departmentId: 'HR',
    roles: ['DEPARTMENT_ADMIN', 'EMPLOYEE'],
    status: 'CONFIRMED',
    enabled: true,
    createdAt: '2026-06-28T15:10:00.000Z',
    updatedAt: '2026-06-28T15:10:00.000Z',
  },
  {
    id: 'user-sa-staff',
    name: 'Lê Hà',
    email: 'sale@example.com',
    departmentId: 'SA',
    roles: ['EMPLOYEE'],
    status: 'CONFIRMED',
    enabled: false,
    createdAt: '2026-06-27T10:45:00.000Z',
    updatedAt: '2026-06-27T10:45:00.000Z',
  },
];

const adminAuditEvents = [
  {
    eventId: 'event-1',
    action: 'ADMIN_USER_CREATED',
    actorId: 'admin-1',
    actorEmail: 'admin@example.com',
    targetEmail: 'employee@example.com',
    targetDepartmentId: 'TECH',
    targetRoles: ['EMPLOYEE'],
    outcome: 'SUCCESS',
    occurredAt: '2026-07-01T05:00:00.000Z',
  },
  {
    eventId: 'event-2',
    action: 'ADMIN_USER_UPDATED',
    actorId: 'admin-1',
    actorEmail: 'admin@example.com',
    targetEmail: 'hr.employee@example.com',
    targetDepartmentId: 'HR',
    targetRoles: ['DEPARTMENT_ADMIN'],
    outcome: 'SUCCESS',
    occurredAt: '2026-07-01T05:05:00.000Z',
  },
  {
    eventId: 'event-3',
    action: 'ADMIN_USER_DISABLED',
    actorId: 'admin-1',
    actorEmail: 'admin@example.com',
    targetEmail: 'lock@example.com',
    outcome: 'SUCCESS',
    occurredAt: '2026-07-01T05:10:00.000Z',
  },
];

const analyticsSummary: AnalyticsSummary = {
  range: { days: 7, from: '2026-06-26', to: '2026-07-02' },
  totals: {
    uploadIntentCreated: 3,
    ready: 2,
    rejected: 1,
    downloadRequested: 4,
    shareRequested: 1,
    shareGranted: 1,
    shareApproved: 1,
    shareRejected: 0,
    shareRevoked: 0,
  },
  byDay: [
    {
      key: '2026-07-02',
      label: '2026-07-02',
      uploadIntentCreated: 3,
      ready: 2,
      rejected: 1,
      downloadRequested: 4,
      shareRequested: 1,
      shareGranted: 1,
      shareApproved: 1,
      shareRejected: 0,
      shareRevoked: 0,
    },
  ],
  byDepartment: [
    {
      key: 'TECH',
      label: 'TECH',
      uploadIntentCreated: 3,
      ready: 2,
      rejected: 1,
      downloadRequested: 4,
      shareRequested: 1,
      shareGranted: 1,
      shareApproved: 1,
      shareRejected: 0,
      shareRevoked: 0,
    },
  ],
  byClassification: [
    {
      key: 'INTERNAL',
      label: 'INTERNAL',
      uploadIntentCreated: 3,
      ready: 2,
      rejected: 1,
      downloadRequested: 4,
      shareRequested: 1,
      shareGranted: 1,
      shareApproved: 1,
      shareRejected: 0,
      shareRevoked: 0,
    },
  ],
  byActor: [
    {
      key: 'admin@example.com',
      label: 'admin@example.com',
      actorId: 'user-1',
      email: 'admin@example.com',
      departmentId: 'TECH',
      uploadIntentCreated: 2,
      ready: 0,
      rejected: 0,
      downloadRequested: 4,
      shareRequested: 1,
      shareGranted: 1,
      shareApproved: 1,
      shareRejected: 0,
      shareRevoked: 0,
    },
  ],
  reconciliation: {
    status: 'NEEDS_REVIEW',
    checkedAt: '2026-07-02T10:00:00.000Z',
    checks: [
      {
        key: 'READY_COUNT',
        label: 'Tài liệu sẵn sàng',
        analyticsValue: 2,
        metadataValue: 3,
        delta: -1,
        status: 'NEEDS_REVIEW',
      },
      {
        key: 'REJECTED_COUNT',
        label: 'Tài liệu bị từ chối',
        analyticsValue: 1,
        metadataValue: 1,
        delta: 0,
        status: 'STABLE',
      },
    ],
  },
  storage: {
    documentCount: 3,
    sizeBytes: 3_670_016,
    readyCount: 2,
    readySizeBytes: 2_621_440,
    rejectedCount: 1,
    rejectedSizeBytes: 1_048_576,
    byDepartment: [
      {
        key: 'TECH',
        label: 'TECH',
        documentCount: 3,
        sizeBytes: 3_670_016,
        readyCount: 2,
        readySizeBytes: 2_621_440,
        rejectedCount: 1,
        rejectedSizeBytes: 1_048_576,
      },
    ],
    byClassification: [
      {
        key: 'INTERNAL',
        label: 'INTERNAL',
        documentCount: 3,
        sizeBytes: 3_670_016,
        readyCount: 2,
        readySizeBytes: 2_621_440,
        rejectedCount: 1,
        rejectedSizeBytes: 1_048_576,
      },
    ],
    byFileType: [
      {
        key: 'PDF',
        label: 'PDF',
        documentCount: 3,
        sizeBytes: 3_670_016,
        readyCount: 2,
        readySizeBytes: 2_621_440,
        rejectedCount: 1,
        rejectedSizeBytes: 1_048_576,
      },
    ],
  },
};

describe('buildAnalyticsCsv', () => {
  it('xuất dữ liệu phân tích theo các khối chính', () => {
    const csv = buildAnalyticsCsv(analyticsSummary, {
      daysLabel: '7 ngày gần nhất',
      departmentLabel: 'Kỹ thuật',
      classificationLabel: 'Nội bộ',
      exportedAt: '02/07/2026 17:40:00',
    });

    expect(csv).toContain('Báo cáo phân tích DMS');
    expect(csv).toContain('Khoảng thời gian,7 ngày gần nhất');
    expect(csv).toContain('Phòng ban,Kỹ thuật');
    expect(csv).toContain('Tổng quan');
    expect(csv).toContain('Xu hướng theo ngày');
    expect(csv).toContain('02/07/2026,3,2,1,4,1,1,1,0,0');
    expect(csv).not.toContain('2026-07-02,3,2,1,4,1,1,1,0,0');
    expect(csv).toContain('Theo phòng ban');
    expect(csv).toContain('Theo phân loại');
    expect(csv).toContain('Theo người dùng');
    expect(csv).toContain('admin@example.com,Kỹ thuật,9,2,0,0,4,1,1,1,0,0');
    expect(csv).toContain('Yêu cầu upload,3');
    expect(csv).toContain('Đối soát số liệu');
    expect(csv).toContain('Trạng thái,Cần kiểm tra');
    expect(csv).toContain('Tài liệu sẵn sàng,2,3,-1,Cần kiểm tra');
    expect(csv).toContain('Dung lượng lưu trữ');
    expect(csv).toContain('Tổng dung lượng bytes,3670016');
    expect(csv).toContain('Dung lượng theo loại file');
  });

  it('xuất workbook Excel có đủ các sheet phân tích', () => {
    const bytes = buildAnalyticsWorkbookBytes(analyticsSummary, {
      daysLabel: '7 ngày gần nhất',
      departmentLabel: 'Kỹ thuật',
      classificationLabel: 'Nội bộ',
      exportedAt: '02/07/2026 17:40:00',
    });

    const files = unzipSync(bytes);
    const workbookFile = files['xl/workbook.xml'];
    const firstSheetFile = files['xl/worksheets/sheet1.xml'];
    const firstTableFile = files['xl/tables/table1.xml'];
    expect(workbookFile).toBeDefined();
    expect(firstSheetFile).toBeDefined();
    expect(firstTableFile).toBeDefined();
    if (!workbookFile || !firstSheetFile || !firstTableFile) {
      throw new Error('Workbook không hợp lệ');
    }
    const workbookXml = strFromU8(workbookFile);
    expect(workbookXml).toContain('Tong quan');
    expect(workbookXml).toContain('Theo ngay');
    expect(workbookXml).toContain('Theo phong ban');
    expect(workbookXml).toContain('Theo phan loai');
    expect(workbookXml).toContain('Theo nguoi dung');
    expect(workbookXml).toContain('Doi soat');
    expect(workbookXml).toContain('Dung luong PB');
    expect(workbookXml).toContain('Dung luong phan loai');
    expect(workbookXml).toContain('Dung luong file');
    expect(strFromU8(firstSheetFile)).toContain('<tableParts count="1">');
    expect(strFromU8(firstTableFile)).toContain('TableStyleMedium2');
    expect(strFromU8(firstSheetFile)).toContain('Yêu cầu upload');
    expect(strFromU8(firstSheetFile)).toContain('Tổng dung lượng bytes');
    expect(
      Object.entries(files)
        .filter(([path]) => path.startsWith('xl/worksheets/'))
        .map(([, file]) => strFromU8(file))
        .join('\n'),
    ).toContain('02/07/2026');
  });

  it('xuất workbook Excel hợp lệ khi bảng dung lượng không có dữ liệu', () => {
    const bytes = buildAnalyticsWorkbookBytes(
      {
        ...analyticsSummary,
        storage: {
          documentCount: 0,
          sizeBytes: 0,
          readyCount: 0,
          readySizeBytes: 0,
          rejectedCount: 0,
          rejectedSizeBytes: 0,
          byDepartment: [],
          byClassification: [],
          byFileType: [],
        },
      },
      {
        daysLabel: '7 ngày gần nhất',
        departmentLabel: 'Tất cả phòng ban',
        classificationLabel: 'Tất cả phân loại',
        exportedAt: '03/07/2026 10:00:00',
      },
    );

    const files = unzipSync(bytes);
    const emptyDepartmentSheet = files['xl/worksheets/sheet7.xml'];
    const emptyDepartmentTable = files['xl/tables/table7.xml'];
    const emptyClassificationTable = files['xl/tables/table8.xml'];
    const emptyFileTypeTable = files['xl/tables/table9.xml'];
    expect(emptyDepartmentSheet).toBeDefined();
    expect(emptyDepartmentTable).toBeDefined();
    expect(emptyClassificationTable).toBeDefined();
    expect(emptyFileTypeTable).toBeDefined();
    if (
      !emptyDepartmentSheet ||
      !emptyDepartmentTable ||
      !emptyClassificationTable ||
      !emptyFileTypeTable
    ) {
      throw new Error('Workbook không hợp lệ');
    }
    expect(strFromU8(emptyDepartmentSheet)).toContain('Không có dữ liệu');
    expect(strFromU8(emptyDepartmentTable)).toContain('ref="A1:G2"');
    expect(strFromU8(emptyClassificationTable)).toContain('ref="A1:G2"');
    expect(strFromU8(emptyFileTypeTable)).toContain('ref="A1:G2"');
  });
});

describe('getAnalyticsSecuritySignals', () => {
  it('tổng hợp các tín hiệu bảo mật cần chú ý', () => {
    expect(
      getAnalyticsSecuritySignals({
        ...analyticsSummary,
        totals: {
          ...analyticsSummary.totals,
          rejected: 2,
          shareRejected: 3,
          shareRevoked: 4,
        },
      }),
    ).toEqual({
      rejected: 2,
      shareRejected: 3,
      shareRevoked: 4,
      total: 9,
    });
  });

  it('trả về 0 khi không có tín hiệu bất thường', () => {
    expect(
      getAnalyticsSecuritySignals({
        ...analyticsSummary,
        totals: {
          ...analyticsSummary.totals,
          rejected: 0,
          shareRejected: 0,
          shareRevoked: 0,
        },
      }).total,
    ).toBe(0);
  });
});

describe('App', () => {
  function LocationProbe() {
    const location = useLocation();
    return <span data-testid="location">{`${location.pathname}${location.hash}`}</span>;
  }

  beforeEach(() => {
    mocks.currentUser = {
      userId: 'user-1',
      email: 'user@example.com',
      displayName: 'Trịnh Anh',
      departmentId: 'TECH',
      roles: ['EMPLOYEE'],
    };
    mocks.listAdminUsers.mockReset();
    mocks.listAdminAuditEvents.mockReset();
    mocks.logout.mockReset();
    mocks.runAdminUserAction.mockReset();
    mocks.createAdminUser.mockReset();
    mocks.updateAdminUser.mockReset();
    mocks.getAnalyticsEvents.mockReset();
    mocks.getAnalyticsSummary.mockReset();
    mocks.archiveDepartment.mockReset();
    mocks.createDepartment.mockReset();
    mocks.listDepartments.mockReset();
    mocks.updateDepartment.mockReset();
    mocks.updateDisplayName.mockReset();
    mocks.changePassword.mockReset();
    mocks.listDocuments.mockReset();
    mocks.listPendingShareRequests.mockReset();
    mocks.approveShareRequest.mockReset();
    mocks.rejectShareRequest.mockReset();
    mocks.createDepartmentShare.mockReset();
    mocks.createDownloadIntent.mockReset();
    mocks.triggerBrowserDownload.mockReset();
    mocks.listAdminUsers.mockResolvedValue(adminUsers);
    mocks.listAdminAuditEvents.mockResolvedValue({ items: [adminAuditEvents[0]] });
    mocks.listDepartments.mockResolvedValue(defaultDepartments);
    mocks.getAnalyticsSummary.mockResolvedValue(analyticsSummary);
    mocks.getAnalyticsEvents.mockResolvedValue({
      range: { days: 7, from: '2026-06-26', to: '2026-07-02' },
      items: [
        {
          eventId: 'analytics-event-1',
          eventType: 'DOCUMENT_DOWNLOAD_REQUESTED',
          occurredAt: '2026-07-02T08:00:00.000Z',
          date: '2026-07-02',
          outcome: 'SUCCESS',
          actorId: 'user-1',
          actorEmail: 'admin@example.com',
          actorDepartmentId: 'TECH',
          documentId: 'document-1',
          documentDepartmentId: 'TECH',
          classification: 'INTERNAL',
        },
      ],
    });
    mocks.createAdminUser.mockResolvedValue({
      id: 'user-new',
      name: 'Test Employee',
      email: 'employee@example.com',
      departmentId: 'TECH',
      roles: ['EMPLOYEE'],
      status: 'CONFIRMED',
      enabled: true,
      createdAt: '2026-06-30T04:36:48.000Z',
      updatedAt: '2026-06-30T04:36:48.000Z',
    });
    mocks.updateAdminUser.mockResolvedValue({
      id: 'user-2',
      name: 'Han HR',
      email: 'hr.employee@example.com',
      departmentId: 'TECH',
      roles: ['DEPARTMENT_ADMIN'],
      status: 'CONFIRMED',
      enabled: true,
      createdAt: '2026-06-30T04:36:48.000Z',
      updatedAt: '2026-06-30T05:36:48.000Z',
    });
    mocks.runAdminUserAction.mockResolvedValue({
      id: 'user-2',
      name: 'Han HR',
      email: 'hr.employee@example.com',
      departmentId: 'HR',
      roles: ['EMPLOYEE'],
      status: 'DISABLED',
      enabled: false,
      createdAt: '2026-06-30T04:36:48.000Z',
      updatedAt: '2026-06-30T05:36:48.000Z',
    });
    mocks.listDocuments.mockResolvedValue([readyDocument]);
    mocks.listPendingShareRequests.mockResolvedValue([]);
    mocks.approveShareRequest.mockResolvedValue({
      shareRequestId: 'share-request-1',
      status: 'APPROVED',
    });
    mocks.rejectShareRequest.mockResolvedValue({
      shareRequestId: 'share-request-1',
      status: 'REJECTED',
    });
    mocks.createDepartmentShare.mockResolvedValue({
      mode: 'GRANTED',
      documentId: 'document-1',
      targetDepartmentId: 'HR',
    });
    mocks.createDownloadIntent.mockResolvedValue({
      downloadUrl: 'https://signed.example/download',
      expiresAt: '2026-06-20T06:35:00.000Z',
      fileName: 'bao-cao.pdf',
    });
    window.localStorage.clear();
  });

  function renderApp() {
    return render(
      <MemoryRouter>
        <LocationProbe />
        <App />
      </MemoryRouter>,
    );
  }

  function openDepartmentsView() {
    fireEvent.click(screen.getByRole('button', { name: 'Phòng ban' }));
  }

  function getDepartmentOpenButton(label: string) {
    return (
      screen.queryByTitle(`Mở tài liệu phòng ${label}`) ??
      screen.getByRole('button', { name: new RegExp(label) })
    );
  }

  it('hiển thị dashboard với tài liệu từ API', async () => {
    renderApp();

    expect(screen.getByRole('heading', { name: 'Tài liệu cần bạn chú ý' })).toBeInTheDocument();
    expect(await screen.findByText('Báo cáo tuần kỹ thuật')).toBeInTheDocument();
    expect(screen.getAllByText('Sẵn sàng').length).toBeGreaterThan(0);
    expect(screen.getByText(/Cập nhật lần cuối/)).toBeInTheDocument();
  });

  it('ẩn mục quản trị với nhân viên thường', async () => {
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    expect(screen.queryByRole('button', { name: 'Quản trị' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Phân tích' })).not.toBeInTheDocument();
  });

  it('mở menu tài khoản để xem thông tin và đổi mật khẩu', async () => {
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');
    expect(screen.queryByRole('menuitem', { name: 'Đăng xuất' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Mở tài khoản Trịnh Anh/ }));

    expect(screen.getByRole('menu', { name: 'Tài khoản' })).toBeInTheDocument();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu', { name: 'Tài khoản' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Mở tài khoản Trịnh Anh/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Thông tin tài khoản' }));

    const infoDialog = screen.getByRole('dialog', { name: 'Thông tin tài khoản' });
    fireEvent.change(within(infoDialog).getByLabelText('Tên hiển thị'), {
      target: { value: 'Tên mới' },
    });
    expect(within(infoDialog).getByText('user@example.com')).toBeInTheDocument();
    expect(within(infoDialog).getByText('Kỹ thuật')).toBeInTheDocument();
    expect(within(infoDialog).getByText('Nhân viên')).toBeInTheDocument();
    fireEvent.click(within(infoDialog).getByRole('button', { name: 'Lưu thay đổi' }));

    await waitFor(() => expect(mocks.updateDisplayName).toHaveBeenCalledWith('Tên mới'));
    fireEvent.click(within(infoDialog).getByRole('button', { name: 'Đóng' }));
    fireEvent.click(screen.getByRole('button', { name: /Mở tài khoản Trịnh Anh/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Đổi mật khẩu' }));

    const passwordDialog = screen.getByRole('dialog', { name: 'Đổi mật khẩu' });
    fireEvent.change(within(passwordDialog).getByLabelText('Mật khẩu hiện tại'), {
      target: { value: 'OldPass123!' },
    });
    fireEvent.change(within(passwordDialog).getByLabelText('Mật khẩu mới'), {
      target: { value: 'NewPass123!' },
    });
    fireEvent.change(within(passwordDialog).getByLabelText('Nhập lại mật khẩu mới'), {
      target: { value: 'Mismatch123!' },
    });
    expect(within(passwordDialog).getByText('8+ ký tự').closest('li')).toHaveClass(
      'password-hint--valid',
    );
    expect(within(passwordDialog).getByText('Khớp').closest('li')).not.toHaveClass(
      'password-hint--valid',
    );
    fireEvent.click(within(passwordDialog).getByRole('button', { name: 'Đổi mật khẩu' }));
    expect(
      within(passwordDialog).getByText('Mật khẩu nhập lại không khớp.'),
    ).toBeInTheDocument();

    fireEvent.change(within(passwordDialog).getByLabelText('Nhập lại mật khẩu mới'), {
      target: { value: 'NewPass123!' },
    });
    expect(within(passwordDialog).getByText('Khớp').closest('li')).toHaveClass(
      'password-hint--valid',
    );
    fireEvent.click(within(passwordDialog).getByRole('button', { name: 'Đổi mật khẩu' }));

    await waitFor(() =>
      expect(mocks.changePassword).toHaveBeenCalledWith('OldPass123!', 'NewPass123!'),
    );
  });

  it('đăng xuất từ menu tài khoản góc phải', async () => {
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.click(screen.getByRole('button', { name: /Mở tài khoản Trịnh Anh/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Đăng xuất' }));

    expect(mocks.logout).toHaveBeenCalledOnce();
  });

  it('mở menu tài khoản từ user ở sidebar', async () => {
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.click(screen.getByRole('button', { name: /Mở menu người dùng Trịnh Anh/ }));

    expect(screen.getByRole('menu', { name: 'Tài khoản' })).toBeInTheDocument();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu', { name: 'Tài khoản' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Mở menu người dùng Trịnh Anh/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Thông tin tài khoản' }));

    expect(screen.getByRole('dialog', { name: 'Thông tin tài khoản' })).toBeInTheDocument();
  });

  it('hiển thị trang phân tích cho System Admin', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      roles: ['SYSTEM_ADMIN'],
      displayName: 'Duy Admin',
    };
    renderApp();

    fireEvent.click(screen.getByRole('button', { name: 'Phân tích' }));

    expect(screen.getByRole('heading', { name: 'Phân tích hệ thống' })).toBeInTheDocument();
    const analyticsPanel = screen
      .getByRole('heading', { name: 'Số liệu phân tích' })
      .closest('section');
    expect(analyticsPanel).not.toBeNull();
    await waitFor(() => expect(mocks.getAnalyticsSummary).toHaveBeenCalledWith({ days: 7 }));
    fireEvent.change(within(analyticsPanel as HTMLElement).getByLabelText('Khoảng thời gian'), {
      target: { value: '14' },
    });
    await waitFor(() => expect(mocks.getAnalyticsSummary).toHaveBeenLastCalledWith({ days: 14 }));
    fireEvent.change(within(analyticsPanel as HTMLElement).getByLabelText('Phòng ban'), {
      target: { value: 'TECH' },
    });
    fireEvent.change(within(analyticsPanel as HTMLElement).getByLabelText('Phân loại'), {
      target: { value: 'INTERNAL' },
    });
    await waitFor(() =>
      expect(mocks.getAnalyticsSummary).toHaveBeenLastCalledWith({
        days: 14,
        departmentId: 'TECH',
        classification: 'INTERNAL',
      }),
    );
    const createObjectURL = vi.fn(() => 'blob:analytics');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: createObjectURL,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: revokeObjectURL,
    });
    const anchorClick = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    fireEvent.click(
      within(analyticsPanel as HTMLElement).getByRole('button', { name: 'Xuất CSV' }),
    );
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:analytics');
    fireEvent.click(
      within(analyticsPanel as HTMLElement).getByRole('button', { name: 'Xuất Excel' }),
    );
    expect(createObjectURL).toHaveBeenCalledTimes(2);
    anchorClick.mockRestore();
    expect(screen.getByText('Yêu cầu upload')).toBeInTheDocument();
    expect(screen.getByText('02/07/2026')).toBeInTheDocument();
    expect(screen.queryByText('2026-07-02')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Tín hiệu bảo mật/ })).toBeInTheDocument();
    expect(screen.getByText('Có tín hiệu cần kiểm tra')).toBeInTheDocument();
    expect(screen.getByText('Tổng tín hiệu cần chú ý').nextElementSibling).toHaveTextContent('1');
    expect(screen.getByText('Chia sẻ đã thu hồi').nextElementSibling).toHaveTextContent('0');
    expect(screen.getByRole('heading', { name: /Đối soát số liệu/ })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Đối soát số liệu phân tích' })).toBeInTheDocument();
    expect(screen.getAllByText('Cần kiểm tra').length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { name: /Dung lượng lưu trữ/ })).toBeInTheDocument();
    expect(screen.getByText('Tổng dung lượng').nextElementSibling).toHaveTextContent('3,5 MB');
    expect(screen.getByText('Loại file lớn nhất').nextElementSibling).toHaveTextContent('PDF');
    expect(screen.getByRole('heading', { name: /Hoạt động người dùng/ })).toBeInTheDocument();
    expect(screen.getAllByText('admin@example.com').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Theo phòng ban').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Kỹ thuật').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Xem chi tiết tải xuống' }));
    expect(screen.getByRole('heading', { name: 'Tải xuống' })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Chi tiết số liệu phân tích' })).toBeInTheDocument();
    await waitFor(() =>
      expect(mocks.getAnalyticsEvents).toHaveBeenCalledWith({
        days: 14,
        departmentId: 'TECH',
        classification: 'INTERNAL',
        eventType: 'DOCUMENT_DOWNLOAD_REQUESTED',
        limit: 20,
      }),
    );
    expect(
      await screen.findByRole('table', { name: 'Event phân tích gần nhất' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Theo ngày')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Đóng' }));
    expect(
      screen.queryByRole('table', { name: 'Chi tiết số liệu phân tích' }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '02/07/2026' }));
    expect(screen.getByRole('heading', { name: 'Ngày 02/07/2026' })).toBeInTheDocument();
    await waitFor(() =>
      expect(mocks.getAnalyticsEvents).toHaveBeenLastCalledWith({
        days: 14,
        departmentId: 'TECH',
        classification: 'INTERNAL',
        date: '2026-07-02',
        limit: 20,
      }),
    );
    expect(screen.getByText('Tổng chia sẻ đã duyệt')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tải tài liệu lên' })).not.toBeInTheDocument();
  });

  it('hiển thị trang quản trị hệ thống cho System Admin', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      roles: ['SYSTEM_ADMIN'],
      displayName: 'Duy Admin',
    };
    renderApp();

    fireEvent.click(screen.getByRole('button', { name: 'Quản trị' }));

    expect(screen.getByRole('heading', { name: 'Quản trị hệ thống' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Người dùng nội bộ' })).toBeInTheDocument();
    await waitFor(() => expect(mocks.listAdminUsers).toHaveBeenCalled());
    expect(await screen.findByText('admin@example.com')).toBeInTheDocument();
    expect(screen.getByText('hr.employee@example.com')).toBeInTheDocument();
    expect(mocks.listAdminUsers).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Tải tài liệu lên' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tạo người dùng' })).toBeEnabled();
    expect(screen.getByText(/được đọc trực tiếp từ AWS Cognito/)).toBeInTheDocument();
    expect(screen.getByText(/khóa\/mở khóa/)).toBeInTheDocument();
    expect(screen.getByText(/Phiên cũ sẽ bị thu hồi/)).toBeInTheDocument();
    expect(screen.getByText('Tổng người dùng').nextElementSibling).toHaveTextContent('4');
    expect(screen.getAllByText('Đang hoạt động')[0]?.nextElementSibling).toHaveTextContent('3');
    expect(screen.getAllByText('Đã khóa')[0]?.nextElementSibling).toHaveTextContent('1');
  });

  it('tạo người dùng Cognito từ trang quản trị', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      roles: ['SYSTEM_ADMIN'],
      displayName: 'Duy Admin',
    };
    mocks.listAdminUsers.mockResolvedValueOnce(adminUsers).mockResolvedValueOnce([
      ...adminUsers,
      {
        id: 'user-new',
        name: 'Test Employee',
        email: 'employee@example.com',
        departmentId: 'TECH',
        roles: ['EMPLOYEE'],
        status: 'CONFIRMED',
        enabled: true,
        createdAt: '2026-06-30T04:36:48.000Z',
        updatedAt: '2026-06-30T04:36:48.000Z',
      },
    ]);
    renderApp();

    fireEvent.click(screen.getByRole('button', { name: 'Quản trị' }));
    await waitFor(() => expect(mocks.listAdminUsers).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: 'Tạo người dùng' }));
    const dialog = screen.getByRole('form', { name: 'Tạo người dùng' });

    fireEvent.change(within(dialog).getByLabelText('Email'), {
      target: { value: 'employee@example.com' },
    });
    fireEvent.change(within(dialog).getByLabelText('Tên hiển thị'), {
      target: { value: 'Test Employee' },
    });
    fireEvent.change(within(dialog).getByLabelText('Phòng ban'), {
      target: { value: 'TECH' },
    });
    fireEvent.change(within(dialog).getByLabelText('Vai trò'), {
      target: { value: 'EMPLOYEE' },
    });
    fireEvent.change(within(dialog).getByLabelText('Mật khẩu'), {
      target: { value: 'ExamplePassw0rd!A' },
    });
    fireEvent.submit(dialog);

    await waitFor(() =>
      expect(mocks.createAdminUser).toHaveBeenCalledWith({
        email: 'employee@example.com',
        name: 'Test Employee',
        departmentId: 'TECH',
        role: 'EMPLOYEE',
        password: 'ExamplePassw0rd!A',
      }),
    );
    await screen.findByText('Đã tạo người dùng employee@example.com.');
    expect(mocks.listAdminUsers).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('form', { name: 'Tạo người dùng' })).not.toBeInTheDocument();
  });

  it('đổi phòng ban và vai trò người dùng từ trang quản trị', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      roles: ['SYSTEM_ADMIN'],
      displayName: 'Duy Admin',
    };
    mocks.listAdminUsers.mockResolvedValueOnce(adminUsers).mockResolvedValueOnce([
      adminUsers[0],
      {
        ...adminUsers[1],
        departmentId: 'TECH',
        roles: ['DEPARTMENT_ADMIN'],
        updatedAt: '2026-06-30T05:36:48.000Z',
      },
      adminUsers[2],
      adminUsers[3],
    ]);
    renderApp();

    fireEvent.click(screen.getByRole('button', { name: 'Quản trị' }));
    await waitFor(() => expect(mocks.listAdminUsers).toHaveBeenCalledTimes(1));
    await screen.findByText('hr.employee@example.com');

    const editButtons = screen.getAllByRole('button', { name: 'Đổi vai trò' });
    expect(editButtons).toHaveLength(4);
    fireEvent.click(editButtons[1]!);
    const dialog = screen.getByRole('form', { name: 'Đổi vai trò' });
    expect(within(dialog).getByText(/sau khi phiên cũ bị thu hồi/)).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText('Phòng ban'), {
      target: { value: 'TECH' },
    });
    fireEvent.change(within(dialog).getByLabelText('Vai trò'), {
      target: { value: 'DEPARTMENT_ADMIN' },
    });
    fireEvent.submit(dialog);

    await waitFor(() =>
      expect(mocks.updateAdminUser).toHaveBeenCalledWith({
        email: 'hr.employee@example.com',
        departmentId: 'TECH',
        role: 'DEPARTMENT_ADMIN',
      }),
    );
    await screen.findByText(
      'Đã cập nhật người dùng hr.employee@example.com. Phiên cũ đã bị thu hồi, người dùng cần đăng nhập lại để nhận quyền mới.',
    );
    expect(mocks.listAdminUsers).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('form', { name: 'Đổi vai trò' })).not.toBeInTheDocument();
  });

  it('khóa tài khoản người dùng từ trang quản trị', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      email: 'admin@example.com',
      roles: ['SYSTEM_ADMIN'],
      displayName: 'Duy Admin',
    };
    mocks.listAdminUsers
      .mockResolvedValueOnce(adminUsers)
      .mockResolvedValueOnce([
        adminUsers[0],
        { ...adminUsers[1], enabled: false, status: 'DISABLED' },
        adminUsers[2],
        adminUsers[3],
      ]);
    renderApp();

    fireEvent.click(screen.getByRole('button', { name: 'Quản trị' }));
    await waitFor(() => expect(mocks.listAdminUsers).toHaveBeenCalledTimes(1));
    await screen.findByText('hr.employee@example.com');

    const lockButtons = screen.getAllByRole('button', { name: 'Khóa tài khoản' });
    fireEvent.click(lockButtons[1]!);

    await waitFor(() =>
      expect(mocks.runAdminUserAction).toHaveBeenCalledWith({
        email: 'hr.employee@example.com',
        action: 'DISABLE',
      }),
    );
    await screen.findByText(
      'Đã khóa tài khoản hr.employee@example.com và thu hồi phiên đăng nhập hiện có.',
    );
    expect(mocks.listAdminUsers).toHaveBeenCalledTimes(2);
  });

  it('mở khóa tài khoản người dùng từ trang quản trị', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      email: 'admin@example.com',
      roles: ['SYSTEM_ADMIN'],
      displayName: 'Duy Admin',
    };
    mocks.runAdminUserAction.mockResolvedValueOnce({
      ...adminUsers[3],
      enabled: true,
      status: 'ENABLED',
    });
    mocks.listAdminUsers
      .mockResolvedValueOnce(adminUsers)
      .mockResolvedValueOnce([
        adminUsers[0],
        adminUsers[1],
        adminUsers[2],
        { ...adminUsers[3], enabled: true, status: 'ENABLED' },
      ]);
    renderApp();

    fireEvent.click(screen.getByRole('button', { name: 'Quản trị' }));
    await waitFor(() => expect(mocks.listAdminUsers).toHaveBeenCalledTimes(1));
    await screen.findByText('sale@example.com');

    fireEvent.click(screen.getByRole('button', { name: 'Mở khóa' }));

    await waitFor(() =>
      expect(mocks.runAdminUserAction).toHaveBeenCalledWith({
        email: 'sale@example.com',
        action: 'ENABLE',
      }),
    );
    await screen.findByText('Đã mở khóa tài khoản sale@example.com.');
    expect(mocks.listAdminUsers).toHaveBeenCalledTimes(2);
  });

  it('reset mật khẩu người dùng từ trang quản trị', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      roles: ['SYSTEM_ADMIN'],
      displayName: 'Duy Admin',
    };
    renderApp();

    fireEvent.click(screen.getByRole('button', { name: 'Quản trị' }));
    await waitFor(() => expect(mocks.listAdminUsers).toHaveBeenCalledTimes(1));
    await screen.findByText('hr.employee@example.com');

    const resetButtons = screen.getAllByRole('button', { name: 'Reset mật khẩu' });
    fireEvent.click(resetButtons[1]!);
    const dialog = screen.getByRole('form', { name: 'Reset mật khẩu' });
    fireEvent.change(within(dialog).getByLabelText('Mật khẩu mới'), {
      target: { value: 'ExamplePassw0rd!A' },
    });
    fireEvent.submit(dialog);

    await waitFor(() =>
      expect(mocks.runAdminUserAction).toHaveBeenCalledWith({
        email: 'hr.employee@example.com',
        action: 'RESET_PASSWORD',
        password: 'ExamplePassw0rd!A',
      }),
    );
    await screen.findByText(
      'Đã reset mật khẩu cho hr.employee@example.com và thu hồi phiên đăng nhập hiện có.',
    );
    expect(screen.queryByRole('form', { name: 'Reset mật khẩu' })).not.toBeInTheDocument();
  });

  it('lọc người dùng quản trị theo từ khóa, phòng ban và vai trò', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      roles: ['SYSTEM_ADMIN'],
      displayName: 'Duy Admin',
    };
    renderApp();

    fireEvent.click(screen.getByRole('button', { name: 'Quản trị' }));
    await waitFor(() => expect(mocks.listAdminUsers).toHaveBeenCalled());
    await screen.findByText('admin@example.com');

    fireEvent.change(screen.getByPlaceholderText('Tên hoặc email'), {
      target: { value: 'han' },
    });
    expect(screen.getByText('hr.employee@example.com')).toBeInTheDocument();
    expect(screen.queryByText('admin@example.com')).not.toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('Tên hoặc email'), {
      target: { value: '' },
    });
    fireEvent.change(screen.getByLabelText('Phòng ban'), {
      target: { value: 'HR' },
    });
    expect(screen.getByText('hr.employee@example.com')).toBeInTheDocument();
    expect(screen.getByText('admin.hr@example.com')).toBeInTheDocument();
    expect(screen.queryByText('sale@example.com')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Vai trò'), {
      target: { value: 'DEPARTMENT_ADMIN' },
    });
    expect(screen.getByText('admin.hr@example.com')).toBeInTheDocument();
    expect(screen.queryByText('hr.employee@example.com')).not.toBeInTheDocument();
  });

  it('lọc người dùng quản trị theo trạng thái tài khoản', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      roles: ['SYSTEM_ADMIN'],
      displayName: 'Duy Admin',
    };
    renderApp();

    fireEvent.click(screen.getByRole('button', { name: 'Quản trị' }));
    await waitFor(() => expect(mocks.listAdminUsers).toHaveBeenCalled());
    await screen.findByText('sale@example.com');

    fireEvent.change(screen.getByLabelText('Trạng thái'), {
      target: { value: 'LOCKED' },
    });
    expect(screen.getByText('sale@example.com')).toBeInTheDocument();
    expect(screen.queryByText('hr.employee@example.com')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Trạng thái'), {
      target: { value: 'ACTIVE' },
    });
    expect(screen.getByText('hr.employee@example.com')).toBeInTheDocument();
    expect(screen.queryByText('sale@example.com')).not.toBeInTheDocument();
  });

  it('phân trang danh sách người dùng quản trị sau khi lọc', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      roles: ['SYSTEM_ADMIN'],
      displayName: 'Duy Admin',
    };
    mocks.listAdminUsers.mockResolvedValue(
      Array.from({ length: 12 }, (_, index) => ({
        id: `admin-user-${index + 1}`,
        name: `Người dùng ${String(index + 1).padStart(2, '0')}`,
        email: `user-${String(index + 1).padStart(2, '0')}@example.com`,
        departmentId: index % 2 === 0 ? 'TECH' : 'HR',
        roles: ['EMPLOYEE'],
        status: 'CONFIRMED',
        enabled: true,
        createdAt: `2026-07-${String(index + 1).padStart(2, '0')}T08:00:00.000Z`,
        updatedAt: `2026-07-${String(index + 1).padStart(2, '0')}T08:00:00.000Z`,
      })),
    );
    renderApp();

    fireEvent.click(screen.getByRole('button', { name: 'Quản trị' }));
    await screen.findByText('user-01@example.com');

    expect(screen.getByText('Đang xem 1-10 trong 12 người dùng')).toBeInTheDocument();
    expect(screen.queryByText('user-11@example.com')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Sau' }));

    expect(screen.getByText('Đang xem 11-12 trong 12 người dùng')).toBeInTheDocument();
    expect(screen.getByText('user-11@example.com')).toBeInTheDocument();
    expect(screen.queryByText('user-01@example.com')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Số dòng'), {
      target: { value: '20' },
    });

    expect(screen.getByText('Đang xem 1-12 trong 12 người dùng')).toBeInTheDocument();
    expect(screen.getByText('user-01@example.com')).toBeInTheDocument();
    expect(screen.getByText('user-12@example.com')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('Tên hoặc email'), {
      target: { value: 'khong-co-user' },
    });

    expect(screen.getByText('Không tìm thấy người dùng')).toBeInTheDocument();
    expect(screen.queryByText(/Đang xem/)).not.toBeInTheDocument();
  });

  it('hiển thị lỗi khi không tải được người dùng quản trị từ Cognito', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      roles: ['SYSTEM_ADMIN'],
      displayName: 'Duy Admin',
    };
    mocks.listAdminUsers.mockRejectedValue(new Error('fail'));
    renderApp();

    fireEvent.click(screen.getByRole('button', { name: 'Quản trị' }));

    expect(
      await screen.findByText('Không thể tải danh sách người dùng từ Cognito. Vui lòng thử lại.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('admin@example.com')).not.toBeInTheDocument();
  });

  it('làm mới danh sách tài liệu thủ công', async () => {
    mocks.listDocuments.mockResolvedValueOnce([readyDocument]).mockResolvedValueOnce([
      {
        ...readyDocument,
        documentId: 'document-new',
        title: 'Tài liệu vừa cập nhật',
        updatedAt: '2026-06-29T07:30:00.000Z',
      },
    ]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.click(screen.getByRole('button', { name: 'Làm mới' }));

    expect(await screen.findByText('Tài liệu vừa cập nhật')).toBeInTheDocument();
    expect(screen.queryByText('Báo cáo tuần kỹ thuật')).not.toBeInTheDocument();
    expect(mocks.listDocuments).toHaveBeenCalledTimes(2);
  });

  it('hiển thị lỗi khi làm mới danh sách tài liệu thất bại', async () => {
    mocks.listDocuments
      .mockResolvedValueOnce([readyDocument])
      .mockRejectedValueOnce(new Error('fail'));
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.click(screen.getByRole('button', { name: 'Làm mới' }));

    expect(
      await screen.findByText('Không thể cập nhật danh sách tài liệu. Vui lòng thử lại.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Làm mới' })).toBeEnabled();
  });

  it('tính số liệu dashboard từ tài liệu và yêu cầu chia sẻ thật', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      roles: ['SYSTEM_ADMIN'],
    };
    mocks.listDocuments.mockResolvedValue([
      makeDocument(1, {
        title: 'Tài liệu kỹ thuật',
        departmentId: 'TECH',
        sizeBytes: 5 * 1024 ** 3,
        status: 'READY',
        updatedAt: '2026-06-26T09:00:00.000Z',
      }),
      makeDocument(2, {
        title: 'Tài liệu nhân sự',
        departmentId: 'HR',
        sizeBytes: 2 * 1024 ** 3,
        status: 'SCANNING',
        updatedAt: '2026-06-26T10:00:00.000Z',
      }),
      makeDocument(3, {
        title: 'Tài liệu kinh doanh',
        departmentId: 'SA',
        sizeBytes: 1024 ** 3,
        status: 'REJECTED',
        updatedAt: '2026-06-26T08:00:00.000Z',
      }),
    ]);
    mocks.listPendingShareRequests.mockResolvedValue(pendingShareRequests);

    renderApp();

    expect(await screen.findByText('Tài liệu nhân sự')).toBeInTheDocument();
    expect(screen.getByText('1 tài liệu đang kiểm tra')).toBeInTheDocument();
    expect(screen.getByText('2 yêu cầu chia sẻ')).toBeInTheDocument();
    expect(screen.getByText('8,0 / 50 GB')).toBeInTheDocument();
    expect(screen.getByText('16% đã sử dụng')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Hoạt động gần đây' })).toBeInTheDocument();
    expect(screen.getByText('Tài liệu đang được kiểm tra')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Làm mới hoạt động gần đây' }));

    await waitFor(() => expect(mocks.listDocuments.mock.calls.length).toBeGreaterThanOrEqual(2));

    fireEvent.click(screen.getByRole('button', { name: /Xem hàng đợi/ }));

    expect(
      await screen.findByRole('heading', { name: 'Yêu cầu chia sẻ chờ duyệt' }),
    ).toBeInTheDocument();
  });

  it('mở lịch sử đầy đủ từ tổng quan sang lịch sử quản trị', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      roles: ['SYSTEM_ADMIN'],
    };

    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');
    fireEvent.click(screen.getByRole('button', { name: /Mở lịch sử đầy đủ/ }));

    expect(screen.getByRole('heading', { name: 'Lịch sử quản trị' })).toBeInTheDocument();
  });

  it('điều hướng sidebar sang trang tất cả tài liệu và quay lại tổng quan', async () => {
    renderApp();

    expect(await screen.findByText('Báo cáo tuần kỹ thuật')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Tất cả tài liệu' }));

    expect(screen.getByRole('heading', { level: 1, name: 'Tất cả tài liệu' })).toBeInTheDocument();
    expect(screen.queryByText('Tài liệu gần đây')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Hoạt động gần đây' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Tổng quan' }));

    expect(screen.getByRole('heading', { name: 'Tài liệu cần bạn chú ý' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Tài liệu gần đây' })).toBeInTheDocument();
  });

  it('mở trang tất cả tài liệu từ nút xem tất cả của dashboard', async () => {
    renderApp();

    expect(await screen.findByText('Báo cáo tuần kỹ thuật')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Xem tất cả' }));

    expect(screen.getByRole('heading', { level: 1, name: 'Tất cả tài liệu' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Hoạt động gần đây' })).not.toBeInTheDocument();
  });

  it('hiển thị riêng tài liệu được chia sẻ với người dùng', async () => {
    mocks.listDocuments.mockResolvedValue([readyDocument, scanningDocument, rejectedDocument]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.click(screen.getByRole('button', { name: /Được chia sẻ/ }));

    expect(
      screen.getByRole('heading', { level: 1, name: 'Được chia sẻ với tôi' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Tài liệu được chia sẻ' })).toBeInTheDocument();
    expect(screen.getByText('Quy trình toàn công ty')).toBeInTheDocument();
    expect(screen.getByText('Tài liệu định dạng lỗi')).toBeInTheDocument();
    expect(screen.queryByText('Báo cáo tuần kỹ thuật')).not.toBeInTheDocument();
  });

  it('hiển thị trạng thái rỗng khi chưa có tài liệu được chia sẻ', async () => {
    mocks.listDocuments.mockResolvedValue([readyDocument]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.click(screen.getByRole('button', { name: /Được chia sẻ/ }));

    expect(screen.getByText('Chưa có tài liệu được chia sẻ')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Khi có tài liệu toàn bộ nhân viên hoặc tài liệu phòng ban khác được chia sẻ, chúng sẽ xuất hiện tại đây.',
      ),
    ).toBeInTheDocument();
  });

  it('hiển thị trang gần đây theo thứ tự cập nhật mới nhất', async () => {
    mocks.listDocuments.mockResolvedValue([
      makeDocument(1, { title: 'Tài liệu cũ', updatedAt: '2026-06-01T06:00:00.000Z' }),
      makeDocument(2, { title: 'Tài liệu mới', updatedAt: '2026-06-27T06:00:00.000Z' }),
      makeDocument(3, { title: 'Tài liệu giữa', updatedAt: '2026-06-15T06:00:00.000Z' }),
    ]);
    renderApp();

    await screen.findByText('Tài liệu mới');

    fireEvent.click(screen.getByRole('button', { name: 'Gần đây' }));

    expect(screen.getByRole('heading', { level: 1, name: 'Gần đây' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Tài liệu cập nhật gần đây' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Hoạt động gần đây' })).not.toBeInTheDocument();

    const newest = screen.getByText('Tài liệu mới');
    const middle = screen.getByText('Tài liệu giữa');
    const oldest = screen.getByText('Tài liệu cũ');
    expect(newest.compareDocumentPosition(middle)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(middle.compareDocumentPosition(oldest)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('hiển thị trạng thái rỗng khi chưa có hoạt động gần đây', async () => {
    mocks.listDocuments.mockResolvedValue([]);
    renderApp();

    await screen.findByText('Chưa có tài liệu');

    fireEvent.click(screen.getByRole('button', { name: 'Gần đây' }));

    expect(screen.getByText('Chưa có hoạt động gần đây')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Khi tài liệu được tải lên, kiểm tra hoặc cập nhật, chúng sẽ xuất hiện tại đây.',
      ),
    ).toBeInTheDocument();
  });

  it('đánh dấu tài liệu và hiển thị trong trang đã đánh dấu', async () => {
    mocks.listDocuments.mockResolvedValue([readyDocument, scanningDocument]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.click(screen.getByRole('button', { name: 'Đánh dấu Báo cáo tuần kỹ thuật' }));
    fireEvent.click(screen.getByRole('button', { name: 'Đã đánh dấu' }));

    expect(screen.getByRole('heading', { level: 1, name: 'Đã đánh dấu' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Tài liệu đã đánh dấu' })).toBeInTheDocument();
    expect(screen.getByText('Báo cáo tuần kỹ thuật')).toBeInTheDocument();
    expect(screen.queryByText('Quy trình toàn công ty')).not.toBeInTheDocument();
  });

  it('bỏ đánh dấu tài liệu khỏi trang đã đánh dấu', async () => {
    mocks.listDocuments.mockResolvedValue([readyDocument]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.click(screen.getByRole('button', { name: 'Đánh dấu Báo cáo tuần kỹ thuật' }));
    fireEvent.click(screen.getByRole('button', { name: 'Đã đánh dấu' }));
    expect(screen.getByText('Báo cáo tuần kỹ thuật')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Bỏ đánh dấu Báo cáo tuần kỹ thuật' }));

    expect(screen.getByText('Chưa có tài liệu đánh dấu')).toBeInTheDocument();
    expect(screen.queryByText('Báo cáo tuần kỹ thuật')).not.toBeInTheDocument();
  });

  it('khôi phục tài liệu đã đánh dấu từ localStorage', async () => {
    window.localStorage.setItem('dms:bookmarked-documents', JSON.stringify(['document-2']));
    mocks.listDocuments.mockResolvedValue([readyDocument, scanningDocument]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.click(screen.getByRole('button', { name: 'Đã đánh dấu' }));

    expect(screen.getByText('Quy trình toàn công ty')).toBeInTheDocument();
    expect(screen.queryByText('Báo cáo tuần kỹ thuật')).not.toBeInTheDocument();
  });

  it('lọc tài liệu theo phòng ban từ sidebar', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      roles: ['SYSTEM_ADMIN'],
    };
    mocks.listDocuments.mockResolvedValue([readyDocument, scanningDocument, rejectedDocument]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    openDepartmentsView();
    expect(screen.getByRole('heading', { name: 'Tài liệu theo phòng ban' })).toBeInTheDocument();
    expect(getDepartmentOpenButton('Nhân sự')).toBeEnabled();
    expect(getDepartmentOpenButton('Kỹ thuật')).toBeEnabled();

    fireEvent.click(getDepartmentOpenButton('Nhân sự'));

    expect(
      screen.getByRole('heading', { level: 1, name: 'Tài liệu phòng Nhân sự' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Danh sách tài liệu phòng ban' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Quy trình toàn công ty')).toBeInTheDocument();
    expect(screen.queryByText('Báo cáo tuần kỹ thuật')).not.toBeInTheDocument();
    expect(screen.queryByText('Tài liệu định dạng lỗi')).not.toBeInTheDocument();

    openDepartmentsView();
    fireEvent.click(getDepartmentOpenButton('Kỹ thuật'));

    expect(
      screen.getByRole('heading', { level: 1, name: 'Tài liệu phòng Kỹ thuật' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Báo cáo tuần kỹ thuật')).toBeInTheDocument();
    expect(screen.queryByText('Quy trình toàn công ty')).not.toBeInTheDocument();
  });

  it('chỉ cho nhân viên mở phòng ban của chính mình', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      departmentId: 'HR',
      roles: ['EMPLOYEE'],
    };
    mocks.listDocuments.mockResolvedValue([readyDocument, scanningDocument, rejectedDocument]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    openDepartmentsView();

    expect(getDepartmentOpenButton('Nhân sự')).toBeEnabled();
    expect(getDepartmentOpenButton('Kỹ thuật')).toBeDisabled();
    expect(getDepartmentOpenButton('Kinh doanh')).toBeDisabled();

    fireEvent.click(getDepartmentOpenButton('Nhân sự'));

    expect(
      screen.getByRole('heading', { level: 1, name: 'Tài liệu phòng Nhân sự' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Quy trình toàn công ty')).toBeInTheDocument();
    expect(screen.queryByText('Báo cáo tuần kỹ thuật')).not.toBeInTheDocument();
  });

  it('cho System Admin tạo phòng ban trên trang phòng ban', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      roles: ['SYSTEM_ADMIN'],
    };
    mocks.createDepartment.mockResolvedValue({
      departmentId: 'FIN',
      name: 'Tài chính',
      status: 'ACTIVE',
      isSystem: false,
      documentCount: 0,
      createdAt: '2026-07-04T08:00:00.000Z',
      updatedAt: '2026-07-04T08:00:00.000Z',
    });
    mocks.listDepartments
      .mockResolvedValueOnce(defaultDepartments)
      .mockResolvedValueOnce([
        ...defaultDepartments,
        {
          departmentId: 'FIN',
          name: 'Tài chính',
          status: 'ACTIVE',
          isSystem: false,
          documentCount: 0,
          createdAt: '2026-07-04T08:00:00.000Z',
          updatedAt: '2026-07-04T08:00:00.000Z',
        },
      ]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    openDepartmentsView();
    fireEvent.click(screen.getByRole('button', { name: 'Tạo phòng ban' }));

    const dialog = screen.getByRole('dialog', { name: 'Tạo phòng ban' });
    fireEvent.change(within(dialog).getByLabelText('Mã phòng ban'), {
      target: { value: 'FIN' },
    });
    fireEvent.change(within(dialog).getByLabelText('Tên phòng ban'), {
      target: { value: 'Tài chính' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo phòng ban' }));

    await waitFor(() =>
      expect(mocks.createDepartment).toHaveBeenCalledWith({
        departmentId: 'FIN',
        name: 'Tài chính',
      }),
    );
    expect(screen.queryByRole('dialog', { name: 'Tạo phòng ban' })).not.toBeInTheDocument();
    expect(screen.getByText('Đã tạo phòng ban Tài chính.')).toBeInTheDocument();
    expect(getDepartmentOpenButton('Tài chính')).toBeEnabled();
  });

  it('cho System Admin sửa và xóa phòng ban tự tạo', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      roles: ['SYSTEM_ADMIN'],
    };
    const financeDepartment = {
      departmentId: 'FIN',
      name: 'Tài chính',
      status: 'ACTIVE',
      isSystem: false,
      documentCount: 0,
      createdAt: '2026-07-04T08:00:00.000Z',
      updatedAt: '2026-07-04T08:00:00.000Z',
    };
    const operationsDepartment = {
      ...financeDepartment,
      name: 'Vận hành',
      updatedAt: '2026-07-04T08:05:00.000Z',
    };
    mocks.updateDepartment.mockResolvedValue(operationsDepartment);
    mocks.archiveDepartment.mockResolvedValue({
      ...operationsDepartment,
      status: 'ARCHIVED',
    });
    mocks.listDepartments
      .mockResolvedValueOnce([...defaultDepartments, financeDepartment])
      .mockResolvedValueOnce([...defaultDepartments, operationsDepartment])
      .mockResolvedValueOnce(defaultDepartments);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    openDepartmentsView();
    fireEvent.click(screen.getByRole('button', { name: 'Mở thao tác phòng Tài chính' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Đổi tên' }));

    const editDialog = screen.getByRole('dialog', { name: 'Chỉnh sửa phòng ban' });
    fireEvent.change(within(editDialog).getByLabelText('Tên phòng ban'), {
      target: { value: 'Vận hành' },
    });
    fireEvent.click(within(editDialog).getByRole('button', { name: 'Lưu thay đổi' }));

    await waitFor(() =>
      expect(mocks.updateDepartment).toHaveBeenCalledWith('FIN', { name: 'Vận hành' }),
    );
    expect(screen.getByText('Đã cập nhật phòng ban Vận hành.')).toBeInTheDocument();
    expect(getDepartmentOpenButton('Vận hành')).toBeEnabled();
    expect(screen.queryByText('Tài chính')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Mở thao tác phòng Vận hành' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Xóa phòng ban' }));
    fireEvent.click(screen.getByRole('button', { name: 'Xóa phòng ban' }));

    await waitFor(() => expect(mocks.archiveDepartment).toHaveBeenCalledWith('FIN'));
    expect(screen.getByText('Đã xóa phòng ban Vận hành.')).toBeInTheDocument();
    expect(screen.queryByTitle('Mở tài liệu phòng Vận hành')).not.toBeInTheDocument();
  });

  it('ẩn nút tạo phòng ban với nhân viên thường', async () => {
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    openDepartmentsView();

    expect(screen.queryByRole('button', { name: 'Tạo phòng ban' })).not.toBeInTheDocument();
  });

  it('bỏ lọc phòng ban khi chuyển sang tất cả tài liệu', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      roles: ['SYSTEM_ADMIN'],
    };
    mocks.listDocuments.mockResolvedValue([readyDocument, scanningDocument, rejectedDocument]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    openDepartmentsView();
    fireEvent.click(getDepartmentOpenButton('Nhân sự'));
    expect(screen.queryByText('Báo cáo tuần kỹ thuật')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Tất cả tài liệu' }));

    expect(screen.getByRole('heading', { level: 1, name: 'Tất cả tài liệu' })).toBeInTheDocument();
    expect(screen.getByText('Báo cáo tuần kỹ thuật')).toBeInTheDocument();
    expect(screen.getByText('Quy trình toàn công ty')).toBeInTheDocument();
    expect(screen.getByText('Tài liệu định dạng lỗi')).toBeInTheDocument();
  });

  it('hiển thị trạng thái rỗng theo phòng ban được chọn', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      roles: ['SYSTEM_ADMIN'],
    };
    mocks.listDocuments.mockResolvedValue([readyDocument]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    openDepartmentsView();
    fireEvent.click(getDepartmentOpenButton('Nhân sự'));

    expect(screen.getByText('Chưa có tài liệu phòng Nhân sự')).toBeInTheDocument();
    expect(
      screen.getByText('Tài liệu thuộc phòng Nhân sự sẽ xuất hiện tại đây.'),
    ).toBeInTheDocument();
  });

  it('kết hợp lọc phòng ban với trạng thái, phân loại và phạm vi', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      roles: ['SYSTEM_ADMIN'],
    };
    mocks.listDocuments.mockResolvedValue([readyDocument, scanningDocument, rejectedDocument]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    openDepartmentsView();
    fireEvent.click(getDepartmentOpenButton('Nhân sự'));
    expect(screen.getByText('Đang xem tài liệu phòng Nhân sự')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Trạng thái'), {
      target: { value: 'PROCESSING' },
    });
    fireEvent.change(screen.getByLabelText('Phân loại'), {
      target: { value: 'PUBLIC' },
    });
    fireEvent.change(screen.getByLabelText('Phạm vi'), {
      target: { value: 'ALL_EMPLOYEES' },
    });

    expect(screen.getByText('Quy trình toàn công ty')).toBeInTheDocument();
    expect(screen.queryByText('Báo cáo tuần kỹ thuật')).not.toBeInTheDocument();
    expect(screen.queryByText('Tài liệu định dạng lỗi')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Trạng thái'), {
      target: { value: 'READY' },
    });

    expect(screen.getByText('Không tìm thấy tài liệu phù hợp')).toBeInTheDocument();
    expect(screen.queryByText('Quy trình toàn công ty')).not.toBeInTheDocument();
  });

  it('quay về trang đầu khi đổi phòng ban', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      roles: ['SYSTEM_ADMIN'],
    };
    const hrDocuments = Array.from({ length: 15 }, (_, index) =>
      makeDocument(101 + index, {
        title: `Tài liệu nhân sự ${String(index + 1).padStart(2, '0')}`,
        departmentId: 'HR',
        ownerEmail: `hr-${index + 1}@example.com`,
      }),
    );
    mocks.listDocuments.mockResolvedValue([
      ...hrDocuments,
      ...Array.from({ length: 10 }, (_, index) =>
        makeDocument(index + 1, {
          title: `Tài liệu kỹ thuật ${String(index + 1).padStart(2, '0')}`,
          departmentId: 'TECH',
        }),
      ),
    ]);
    renderApp();

    await screen.findByText('Tài liệu nhân sự 01');

    fireEvent.click(screen.getByRole('button', { name: 'Sau' }));
    expect(screen.getByText('Trang 2 / 3')).toBeInTheDocument();
    expect(screen.getByText('Tài liệu nhân sự 11')).toBeInTheDocument();

    openDepartmentsView();
    fireEvent.click(getDepartmentOpenButton('Nhân sự'));

    expect(screen.getByText('Trang 1 / 2')).toBeInTheDocument();
    expect(screen.getByText('Tài liệu nhân sự 01')).toBeInTheDocument();
    expect(screen.queryByText('Tài liệu nhân sự 11')).not.toBeInTheDocument();
  });

  it('chọn một tài liệu sẵn sàng và tải xuống từ thanh hành động', async () => {
    mocks.listDocuments.mockResolvedValue([readyDocument, scanningDocument]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.click(screen.getByRole('checkbox', { name: 'Chọn Báo cáo tuần kỹ thuật' }));

    expect(screen.getByText('Đã chọn 1 tài liệu')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tải xuống' }));

    await waitFor(() => expect(mocks.createDownloadIntent).toHaveBeenCalledWith('document-1'));
    expect(mocks.triggerBrowserDownload).toHaveBeenCalledWith({
      downloadUrl: 'https://signed.example/download',
      expiresAt: '2026-06-20T06:35:00.000Z',
      fileName: 'bao-cao.pdf',
    });
  });

  it('không cho tải xuống khi chọn tài liệu chưa sẵn sàng', async () => {
    mocks.listDocuments.mockResolvedValue([scanningDocument]);
    renderApp();

    await screen.findByText('Quy trình toàn công ty');

    fireEvent.click(screen.getByRole('checkbox', { name: 'Chọn Quy trình toàn công ty' }));

    expect(screen.getByText('Đã chọn 1 tài liệu')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tải xuống' })).toBeDisabled();
  });

  it('chọn tất cả tài liệu trên trang hiện tại và bỏ chọn', async () => {
    mocks.listDocuments.mockResolvedValue([readyDocument, scanningDocument, rejectedDocument]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.click(screen.getByRole('checkbox', { name: 'Chọn tất cả tài liệu trên trang' }));

    expect(screen.getByText('Đã chọn 3 tài liệu')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tải xuống' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Bỏ chọn' }));

    expect(screen.queryByText('Đã chọn 3 tài liệu')).not.toBeInTheDocument();
  });

  it('tự bỏ chọn tài liệu không còn trong danh sách sau khi lọc', async () => {
    mocks.listDocuments.mockResolvedValue([readyDocument, scanningDocument]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.click(screen.getByRole('checkbox', { name: 'Chọn Báo cáo tuần kỹ thuật' }));
    expect(screen.getByText('Đã chọn 1 tài liệu')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Trạng thái'), {
      target: { value: 'PROCESSING' },
    });

    await waitFor(() => {
      expect(screen.queryByText('Đã chọn 1 tài liệu')).not.toBeInTheDocument();
    });
    expect(screen.getByText('Quy trình toàn công ty')).toBeInTheDocument();
  });

  it('mở menu thao tác nhanh của tài liệu', async () => {
    mocks.listDocuments.mockResolvedValue([readyDocument]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.click(screen.getByRole('button', { name: 'Tùy chọn cho Báo cáo tuần kỹ thuật' }));

    expect(screen.getByRole('menuitem', { name: 'Xem chi tiết' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Tải xuống' })).toBeEnabled();
    expect(screen.getByRole('menuitem', { name: 'Đánh dấu' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Lịch sử hoạt động' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Chia sẻ' })).toBeInTheDocument();
  });

  it('mở trang chi tiết khi bấm tên tài liệu', async () => {
    mocks.listDocuments.mockResolvedValue([readyDocument]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.click(screen.getByRole('button', { name: 'Báo cáo tuần kỹ thuật' }));

    expect(screen.getByTestId('location')).toHaveTextContent('/documents/document-1');
  });

  it('không điều hướng khi bấm checkbox, tải xuống hoặc menu thao tác nhanh', async () => {
    mocks.listDocuments.mockResolvedValue([readyDocument]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.click(screen.getByRole('checkbox', { name: 'Chọn Báo cáo tuần kỹ thuật' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/');

    fireEvent.click(screen.getByRole('button', { name: 'Tải Báo cáo tuần kỹ thuật' }));
    await waitFor(() => expect(mocks.createDownloadIntent).toHaveBeenCalledWith('document-1'));
    expect(screen.getByTestId('location')).toHaveTextContent('/');

    fireEvent.click(screen.getByRole('button', { name: 'Tùy chọn cho Báo cáo tuần kỹ thuật' }));
    expect(screen.getByRole('menuitem', { name: 'Chia sẻ' })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/');
  });

  it('hiển thị trạng thái đang tải khi tạo liên kết tải xuống', async () => {
    let resolveDownload!: (value: {
      downloadUrl: string;
      expiresAt: string;
      fileName: string;
    }) => void;
    mocks.createDownloadIntent.mockReturnValue(
      new Promise((resolve) => {
        resolveDownload = resolve;
      }),
    );
    mocks.listDocuments.mockResolvedValue([readyDocument]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.click(screen.getByRole('button', { name: 'Tải Báo cáo tuần kỹ thuật' }));

    const loadingButton = await screen.findByRole('button', {
      name: 'Đang tải Báo cáo tuần kỹ thuật',
    });
    expect(loadingButton).toBeDisabled();
    expect(loadingButton).toHaveAttribute('title', 'Đang tạo liên kết tải xuống');

    resolveDownload({
      downloadUrl: 'https://signed.example/download',
      expiresAt: '2026-06-20T06:35:00.000Z',
      fileName: 'bao-cao.pdf',
    });
  });

  it('chỉ mở một menu thao tác nhanh tại một thời điểm', async () => {
    mocks.listDocuments.mockResolvedValue([readyDocument, scanningDocument]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    const readyOptions = screen.getByRole('button', {
      name: 'Tùy chọn cho Báo cáo tuần kỹ thuật',
    });
    const scanningOptions = screen.getByRole('button', {
      name: 'Tùy chọn cho Quy trình toàn công ty',
    });

    fireEvent.click(readyOptions);
    expect(screen.getAllByRole('menu')).toHaveLength(1);
    expect(readyOptions).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(scanningOptions);

    expect(screen.getAllByRole('menu')).toHaveLength(1);
    expect(readyOptions).toHaveAttribute('aria-expanded', 'false');
    expect(scanningOptions).toHaveAttribute('aria-expanded', 'true');
  });

  it('đóng menu thao tác nhanh khi bấm ra ngoài', async () => {
    mocks.listDocuments.mockResolvedValue([readyDocument]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.click(screen.getByRole('button', { name: 'Tùy chọn cho Báo cáo tuần kỹ thuật' }));
    expect(screen.getByRole('menuitem', { name: 'Chia sẻ' })).toBeInTheDocument();

    fireEvent.mouseDown(document.body);

    expect(screen.queryByRole('menuitem', { name: 'Chia sẻ' })).not.toBeInTheDocument();
  });

  it('đóng menu thao tác nhanh bằng phím Esc', async () => {
    mocks.listDocuments.mockResolvedValue([readyDocument]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.click(screen.getByRole('button', { name: 'Tùy chọn cho Báo cáo tuần kỹ thuật' }));
    expect(screen.getByRole('menuitem', { name: 'Chia sẻ' })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('menuitem', { name: 'Chia sẻ' })).not.toBeInTheDocument();
  });

  it('mở modal chia sẻ phòng ban từ menu thao tác nhanh', async () => {
    mocks.listDocuments.mockResolvedValue([readyDocument]);
    mocks.listDepartments.mockResolvedValue([
      ...defaultDepartments,
      {
        departmentId: 'FIN',
        name: 'Tài chính',
        status: 'ACTIVE',
        isSystem: false,
        documentCount: 0,
        createdAt: '2026-07-05T08:00:00.000Z',
        updatedAt: '2026-07-05T08:00:00.000Z',
      },
    ]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.click(screen.getByRole('button', { name: 'Tùy chọn cho Báo cáo tuần kỹ thuật' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Chia sẻ' }));

    expect(screen.queryByRole('menuitem', { name: 'Chia sẻ' })).not.toBeInTheDocument();
    const dialog = screen.getByRole('dialog', { name: 'Chia sẻ phòng ban' });
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByText('Báo cáo tuần kỹ thuật')).toBeInTheDocument();
    expect(screen.getByLabelText('Phòng ban nhận')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Tài chính' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Kỹ thuật' })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('Phòng ban nhận')).toHaveFocus());

    fireEvent.change(screen.getByLabelText('Phòng ban nhận'), {
      target: { value: 'HR' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Chia sẻ' }));

    await waitFor(() =>
      expect(mocks.createDepartmentShare).toHaveBeenCalledWith('document-1', 'HR'),
    );
    expect(screen.getByText('Đã chia sẻ tài liệu cho phòng ban đã chọn.')).toBeInTheDocument();
  });

  it('đóng modal chia sẻ phòng ban bằng phím Esc', async () => {
    mocks.listDocuments.mockResolvedValue([readyDocument]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.click(screen.getByRole('button', { name: 'Tùy chọn cho Báo cáo tuần kỹ thuật' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Chia sẻ' }));
    expect(screen.getByRole('dialog', { name: 'Chia sẻ phòng ban' })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('dialog', { name: 'Chia sẻ phòng ban' })).not.toBeInTheDocument();
  });

  it('đóng modal chia sẻ phòng ban bằng nút hủy', async () => {
    mocks.listDocuments.mockResolvedValue([readyDocument]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.click(screen.getByRole('button', { name: 'Tùy chọn cho Báo cáo tuần kỹ thuật' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Chia sẻ' }));
    fireEvent.click(screen.getByRole('button', { name: 'Hủy' }));

    expect(screen.queryByRole('dialog', { name: 'Chia sẻ phòng ban' })).not.toBeInTheDocument();
  });

  it('hiển thị thông báo chờ duyệt khi chia sẻ tài liệu cần phê duyệt', async () => {
    mocks.listDocuments.mockResolvedValue([{ ...readyDocument, classification: 'CONFIDENTIAL' }]);
    mocks.createDepartmentShare.mockResolvedValue({
      mode: 'PENDING_APPROVAL',
      documentId: 'document-1',
      targetDepartmentId: 'HR',
      shareRequestId: 'share-request-1',
    });
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.click(screen.getByRole('button', { name: 'Tùy chọn cho Báo cáo tuần kỹ thuật' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Chia sẻ' }));
    fireEvent.change(screen.getByLabelText('Phòng ban nhận'), {
      target: { value: 'HR' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Chia sẻ' }));

    expect(
      await screen.findByText('Đã gửi yêu cầu chia sẻ, đang chờ quản trị phòng ban duyệt.'),
    ).toBeInTheDocument();
  });

  it('tải xuống từ menu thao tác nhanh và đóng menu', async () => {
    mocks.listDocuments.mockResolvedValue([readyDocument]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.click(screen.getByRole('button', { name: 'Tùy chọn cho Báo cáo tuần kỹ thuật' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Tải xuống' }));

    await waitFor(() => expect(mocks.createDownloadIntent).toHaveBeenCalledWith('document-1'));
    expect(screen.queryByRole('menuitem', { name: 'Tải xuống' })).not.toBeInTheDocument();
  });

  it('đánh dấu tài liệu từ menu thao tác nhanh', async () => {
    mocks.listDocuments.mockResolvedValue([readyDocument]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.click(screen.getByRole('button', { name: 'Tùy chọn cho Báo cáo tuần kỹ thuật' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Đánh dấu' }));

    expect(screen.queryByRole('menuitem', { name: 'Đánh dấu' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Tùy chọn cho Báo cáo tuần kỹ thuật' }));

    expect(screen.getByRole('menuitem', { name: 'Bỏ đánh dấu' })).toBeInTheDocument();
  });

  it('không cho tải xuống từ menu khi tài liệu chưa sẵn sàng', async () => {
    mocks.listDocuments.mockResolvedValue([scanningDocument]);
    renderApp();

    await screen.findByText('Quy trình toàn công ty');

    fireEvent.click(screen.getByRole('button', { name: 'Tùy chọn cho Quy trình toàn công ty' }));

    expect(screen.getByRole('menuitem', { name: 'Tải xuống' })).toBeDisabled();
  });

  it('lọc tài liệu theo từ khóa', async () => {
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.change(screen.getByPlaceholderText('Tìm theo tên, người tạo, phòng ban...'), {
      target: { value: 'không tồn tại' },
    });

    expect(screen.getByText('Không tìm thấy tài liệu phù hợp')).toBeInTheDocument();
    expect(screen.queryByText('Báo cáo tuần kỹ thuật')).not.toBeInTheDocument();

    const clearFilterButtons = screen.getAllByRole('button', { name: 'Xóa lọc' });
    expect(clearFilterButtons.length).toBeGreaterThan(0);
    fireEvent.click(clearFilterButtons[clearFilterButtons.length - 1]!);

    expect(screen.getByText('Báo cáo tuần kỹ thuật')).toBeInTheDocument();
  });

  it('lọc tài liệu theo trạng thái đang xử lý', async () => {
    mocks.listDocuments.mockResolvedValue([readyDocument, scanningDocument, rejectedDocument]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.change(screen.getByLabelText('Trạng thái'), {
      target: { value: 'PROCESSING' },
    });

    expect(screen.getByText('Quy trình toàn công ty')).toBeInTheDocument();
    expect(screen.queryByText('Báo cáo tuần kỹ thuật')).not.toBeInTheDocument();
    expect(screen.queryByText('Tài liệu định dạng lỗi')).not.toBeInTheDocument();
  });

  it('lọc tài liệu theo phân loại', async () => {
    mocks.listDocuments.mockResolvedValue([readyDocument, scanningDocument, rejectedDocument]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.change(screen.getByLabelText('Phân loại'), {
      target: { value: 'RESTRICTED' },
    });

    expect(screen.getByText('Tài liệu định dạng lỗi')).toBeInTheDocument();
    expect(screen.queryByText('Báo cáo tuần kỹ thuật')).not.toBeInTheDocument();
    expect(screen.queryByText('Quy trình toàn công ty')).not.toBeInTheDocument();
  });

  it('lọc tài liệu theo phạm vi toàn bộ nhân viên', async () => {
    mocks.listDocuments.mockResolvedValue([readyDocument, scanningDocument, rejectedDocument]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.change(screen.getByLabelText('Phạm vi'), {
      target: { value: 'ALL_EMPLOYEES' },
    });

    expect(screen.getByText('Quy trình toàn công ty')).toBeInTheDocument();
    expect(screen.getAllByText('Toàn bộ nhân viên').length).toBeGreaterThan(0);
    expect(screen.queryByText('Báo cáo tuần kỹ thuật')).not.toBeInTheDocument();
  });

  it('xóa toàn bộ bộ lọc tài liệu', async () => {
    mocks.listDocuments.mockResolvedValue([readyDocument, scanningDocument]);
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.change(screen.getByLabelText('Trạng thái'), {
      target: { value: 'PROCESSING' },
    });
    expect(screen.queryByText('Báo cáo tuần kỹ thuật')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Xóa lọc' }));

    expect(screen.getByText('Báo cáo tuần kỹ thuật')).toBeInTheDocument();
    expect(screen.getByText('Quy trình toàn công ty')).toBeInTheDocument();
  });

  it('sắp xếp tài liệu theo tên A-Z', async () => {
    mocks.listDocuments.mockResolvedValue([
      makeDocument(1, { title: 'Gamma' }),
      makeDocument(2, { title: 'Alpha' }),
      makeDocument(3, { title: 'Beta' }),
    ]);
    renderApp();

    await screen.findByText('Gamma');
    fireEvent.change(screen.getByLabelText('Sắp xếp'), {
      target: { value: 'TITLE_ASC' },
    });

    const alpha = screen.getByText('Alpha');
    const beta = screen.getByText('Beta');
    const gamma = screen.getByText('Gamma');
    expect(alpha.compareDocumentPosition(beta)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(beta.compareDocumentPosition(gamma)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('sắp xếp tài liệu theo thời gian cũ nhất', async () => {
    mocks.listDocuments.mockResolvedValue([
      makeDocument(1, { title: 'Mới', updatedAt: '2026-06-24T06:00:00.000Z' }),
      makeDocument(2, { title: 'Cũ', updatedAt: '2026-06-01T06:00:00.000Z' }),
    ]);
    renderApp();

    await screen.findByText('Mới');
    fireEvent.change(screen.getByLabelText('Sắp xếp'), {
      target: { value: 'UPDATED_ASC' },
    });

    const oldDocument = screen.getByText('Cũ');
    const newDocument = screen.getByText('Mới');
    expect(oldDocument.compareDocumentPosition(newDocument)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('phân trang tài liệu sang trang sau', async () => {
    mocks.listDocuments.mockResolvedValue(
      Array.from({ length: 12 }, (_, index) => makeDocument(index + 1)),
    );
    renderApp();

    expect(await screen.findByText('Tài liệu 12')).toBeInTheDocument();
    expect(screen.queryByText('Tài liệu 02')).not.toBeInTheDocument();
    expect(screen.getByText('Đang xem 1-10 trong 12 tài liệu')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Trước' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Sau' }));

    expect(screen.getByText('Tài liệu 02')).toBeInTheDocument();
    expect(screen.getByText('Tài liệu 01')).toBeInTheDocument();
    expect(screen.queryByText('Tài liệu 12')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sau' })).toBeDisabled();
  });

  it('quay về trang 1 khi đổi bộ lọc tài liệu', async () => {
    mocks.listDocuments.mockResolvedValue([
      ...Array.from({ length: 10 }, (_, index) => makeDocument(index + 1)),
      makeDocument(11, {
        title: 'File đang quét',
        status: 'SCANNING',
        updatedAt: '2026-05-01T06:00:00.000Z',
      }),
      makeDocument(12, { updatedAt: '2026-04-01T06:00:00.000Z' }),
    ]);
    renderApp();

    await screen.findByText('Tài liệu 10');
    fireEvent.click(screen.getByRole('button', { name: 'Sau' }));
    expect(screen.getByText('File đang quét')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Trạng thái'), {
      target: { value: 'PROCESSING' },
    });

    expect(screen.getByText('File đang quét')).toBeInTheDocument();
    expect(screen.getByText('Trang 1 / 1')).toBeInTheDocument();
  });

  it('mở form tạo yêu cầu tải lên', () => {
    renderApp();

    fireEvent.click(screen.getByRole('button', { name: 'Tải tài liệu lên' }));

    expect(screen.getByRole('heading', { name: 'Tạo yêu cầu tải lên' })).toBeInTheDocument();
    expect(screen.getByLabelText('Tiêu đề')).toBeInTheDocument();
    expect(screen.getAllByLabelText('Phân loại').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('File')).toBeInTheDocument();
  });

  it('poll lại sau 5 giây khi còn tài liệu đang xử lý', async () => {
    vi.useFakeTimers();
    mocks.listDocuments.mockResolvedValue([{ ...readyDocument, status: 'SCANNING' }]);

    renderApp();

    await vi.waitFor(() => expect(mocks.listDocuments).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(screen.getByText('Đang quét')).toBeInTheDocument());
    await vi.advanceTimersByTimeAsync(5000);
    await vi.waitFor(() => expect(mocks.listDocuments.mock.calls.length).toBeGreaterThanOrEqual(2));
    vi.useRealTimers();
  });

  it('hiển thị lý do khi tài liệu bị từ chối', async () => {
    mocks.listDocuments.mockResolvedValue([
      {
        ...readyDocument,
        status: 'REJECTED',
        statusReason: 'Định dạng thực của file không khớp phần mở rộng và MIME type.',
      },
    ]);

    renderApp();

    expect(await screen.findByText('Bị từ chối')).toBeInTheDocument();
    expect(
      screen.getByText('Định dạng thực của file không khớp phần mở rộng và MIME type.'),
    ).toBeInTheDocument();
  });

  it('tạo download intent từ nút tải nhanh', async () => {
    renderApp();
    await screen.findByText('Báo cáo tuần kỹ thuật');

    fireEvent.click(screen.getByRole('button', { name: 'Tải Báo cáo tuần kỹ thuật' }));

    await vi.waitFor(() => expect(mocks.createDownloadIntent).toHaveBeenCalledWith('document-1'));
    expect(mocks.triggerBrowserDownload).toHaveBeenCalled();
  });

  it('không hiển thị hàng đợi duyệt chia sẻ cho nhân viên thường', async () => {
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');

    expect(screen.queryByRole('button', { name: 'Duyệt chia sẻ' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Yêu cầu chia sẻ chờ duyệt' }),
    ).not.toBeInTheDocument();
    expect(mocks.listPendingShareRequests).not.toHaveBeenCalled();
  });

  it('hiển thị hàng đợi duyệt chia sẻ cho Department Admin', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      userId: 'department-admin-1',
      email: 'department-admin@example.com',
      departmentId: 'TECH',
      roles: ['DEPARTMENT_ADMIN'],
    };
    mocks.listPendingShareRequests.mockResolvedValue(pendingShareRequests);

    renderApp();

    fireEvent.click(await screen.findByRole('button', { name: 'Duyệt chia sẻ' }));
    expect(
      await screen.findByRole('heading', { name: 'Yêu cầu chia sẻ chờ duyệt' }),
    ).toBeInTheDocument();
    expect(screen.getByText('2 yêu cầu đang chờ')).toBeInTheDocument();
    expect(screen.getByText('Bảng lương kỹ thuật')).toBeInTheDocument();
    expect(screen.getByText('Mã nguồn dự án')).toBeInTheDocument();
    expect(screen.getByText(/owner@example.com/)).toBeInTheDocument();
    expect(screen.getAllByText('Sở hữu').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Nhận').length).toBeGreaterThan(0);
  });

  it('phân trang yêu cầu chia sẻ chờ duyệt', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      userId: 'department-admin-1',
      email: 'department-admin@example.com',
      departmentId: 'TECH',
      roles: ['DEPARTMENT_ADMIN'],
    };
    mocks.listPendingShareRequests.mockResolvedValue(manyPendingShareRequests);

    renderApp();

    fireEvent.click(await screen.findByRole('button', { name: 'Duyệt chia sẻ' }));
    expect(await screen.findByText('Yêu cầu chia sẻ 1')).toBeInTheDocument();
    expect(screen.getByText('Đang xem 1-5 trong 6 yêu cầu')).toBeInTheDocument();
    expect(screen.getByText('Trang 1 / 2')).toBeInTheDocument();
    expect(screen.queryByText('Yêu cầu chia sẻ 6')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Sau' }));

    expect(screen.getByText('Yêu cầu chia sẻ 6')).toBeInTheDocument();
    expect(screen.getByText('Đang xem 6-6 trong 6 yêu cầu')).toBeInTheDocument();
    expect(screen.getByText('Trang 2 / 2')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Trước' }));

    expect(screen.getByText('Yêu cầu chia sẻ 1')).toBeInTheDocument();
    expect(screen.queryByText('Yêu cầu chia sẻ 6')).not.toBeInTheDocument();
  });

  it('lọc yêu cầu chia sẻ theo nhãn dữ liệu', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      userId: 'department-admin-1',
      email: 'department-admin@example.com',
      departmentId: 'TECH',
      roles: ['DEPARTMENT_ADMIN'],
    };
    mocks.listPendingShareRequests.mockResolvedValue(pendingShareRequests);

    renderApp();
    fireEvent.click(await screen.findByRole('button', { name: 'Duyệt chia sẻ' }));
    await screen.findByText('Bảng lương kỹ thuật');

    fireEvent.click(screen.getByRole('button', { name: 'Hạn chế' }));

    expect(screen.queryByText('Bảng lương kỹ thuật')).not.toBeInTheDocument();
    expect(screen.getByText('Mã nguồn dự án')).toBeInTheDocument();
  });

  it('duyệt yêu cầu chia sẻ và refresh dữ liệu', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      userId: 'department-admin-1',
      email: 'department-admin@example.com',
      departmentId: 'TECH',
      roles: ['DEPARTMENT_ADMIN'],
    };
    mocks.listPendingShareRequests.mockResolvedValue(pendingShareRequests);

    renderApp();
    fireEvent.click(await screen.findByRole('button', { name: 'Duyệt chia sẻ' }));
    await screen.findByText('Bảng lương kỹ thuật');

    fireEvent.click(screen.getAllByRole('button', { name: 'Duyệt' })[0]!);

    await vi.waitFor(() =>
      expect(mocks.approveShareRequest).toHaveBeenCalledWith('share-request-1'),
    );
    expect(await screen.findByText('Đã duyệt yêu cầu chia sẻ.')).toBeInTheDocument();
    expect(mocks.listDocuments.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('từ chối yêu cầu chia sẻ bằng form lý do', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      userId: 'department-admin-1',
      email: 'department-admin@example.com',
      departmentId: 'TECH',
      roles: ['DEPARTMENT_ADMIN'],
    };
    mocks.listPendingShareRequests.mockResolvedValue(pendingShareRequests);

    renderApp();
    fireEvent.click(await screen.findByRole('button', { name: 'Duyệt chia sẻ' }));
    await screen.findByText('Bảng lương kỹ thuật');

    fireEvent.click(screen.getAllByRole('button', { name: 'Từ chối' })[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận từ chối' }));

    expect(screen.getByText('Vui lòng nhập lý do từ chối từ 3 ký tự trở lên.')).toBeInTheDocument();
    expect(mocks.rejectShareRequest).not.toHaveBeenCalled();

    fireEvent.change(
      screen.getByPlaceholderText('Nhập lý do để người yêu cầu biết cần điều chỉnh gì.'),
      {
        target: { value: 'Tài liệu chứa dữ liệu nhạy cảm chưa đủ căn cứ chia sẻ.' },
      },
    );
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận từ chối' }));

    await vi.waitFor(() =>
      expect(mocks.rejectShareRequest).toHaveBeenCalledWith(
        'share-request-1',
        'Tài liệu chứa dữ liệu nhạy cảm chưa đủ căn cứ chia sẻ.',
      ),
    );
    expect(await screen.findByText('Đã từ chối yêu cầu chia sẻ.')).toBeInTheDocument();
  });

  it('mở panel thông báo từ biểu tượng chuông', async () => {
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');
    fireEvent.click(screen.getByRole('button', { name: 'Thông báo (1)' }));

    const dialog = screen.getByRole('dialog', { name: 'Thông báo' });
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByText('Tài liệu đã sẵn sàng')).toBeInTheDocument();
  });

  it('hiển thị thông báo yêu cầu chia sẻ cho Department Admin', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      userId: 'department-admin-1',
      email: 'department-admin@example.com',
      departmentId: 'TECH',
      roles: ['DEPARTMENT_ADMIN'],
    };
    mocks.listPendingShareRequests.mockResolvedValue(pendingShareRequests);

    renderApp();

    await waitFor(() => expect(mocks.listPendingShareRequests).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole('button', { name: 'Thông báo (3)' }));

    expect(screen.getByRole('dialog', { name: 'Thông báo' })).toBeInTheDocument();
    expect(screen.getAllByText('Yêu cầu chia sẻ chờ duyệt').length).toBeGreaterThan(0);
    expect(screen.getByText(/từ TECH đến HR/)).toBeInTheDocument();
  });

  it('đánh dấu thông báo đã xem khi bấm vào', async () => {
    renderApp();

    await screen.findByText('Báo cáo tuần kỹ thuật');
    fireEvent.click(screen.getByRole('button', { name: 'Thông báo (1)' }));

    const notification = screen.getByRole('button', { name: /Tài liệu đã sẵn sàng/ });
    fireEvent.click(notification);

    expect(window.localStorage.getItem('dms:seen-notifications')).toContain(
      'document-document-1-READY',
    );
    expect(screen.queryByRole('button', { name: 'Thông báo (1)' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Thông báo' }));
    expect(screen.getByRole('button', { name: /Tài liệu đã sẵn sàng/ })).toHaveClass('is-seen');
  });

  it('không xóa thông báo đã xem trong lúc danh sách tài liệu đang tải', async () => {
    window.localStorage.setItem(
      'dms:seen-notifications',
      JSON.stringify(['document-document-1-READY']),
    );
    let resolveDocuments: (items: (typeof readyDocument)[]) => void = () => undefined;
    mocks.listDocuments.mockReturnValue(
      new Promise((resolve) => {
        resolveDocuments = resolve;
      }),
    );

    renderApp();

    expect(window.localStorage.getItem('dms:seen-notifications')).toContain(
      'document-document-1-READY',
    );

    resolveDocuments([readyDocument]);
    await screen.findByText('Báo cáo tuần kỹ thuật');

    expect(screen.getByRole('button', { name: 'Thông báo' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Thông báo (1)' })).not.toBeInTheDocument();
  });

  it('hiển thị trang lịch sử quản trị riêng cho System Admin', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      roles: ['SYSTEM_ADMIN'],
      displayName: 'Duy Admin',
    };
    renderApp();

    fireEvent.click(screen.getByRole('button', { name: 'Lịch sử quản trị' }));

    expect(screen.getByRole('heading', { name: 'Lịch sử quản trị' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Lịch sử thao tác tài khoản' })).toBeInTheDocument();
    await waitFor(() => expect(mocks.listAdminAuditEvents).toHaveBeenCalledTimes(1));
    expect(await screen.findAllByText('Tạo người dùng')).toHaveLength(2);
    expect(screen.getByText('admin@example.com')).toBeInTheDocument();
    expect(screen.getByText('employee@example.com')).toBeInTheDocument();
    expect(screen.getAllByText('Thành công')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Tải tài liệu lên' })).not.toBeInTheDocument();
    expect(screen.queryByText('Kho tài liệu')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Tất cả tài liệu' })).not.toBeInTheDocument();

    const auditPanel = screen.getByRole('table', { name: 'Lịch sử quản trị' }).closest('section');
    if (!auditPanel) throw new Error('Admin audit panel was not rendered');
    fireEvent.click(within(auditPanel).getByRole('button', { name: 'Làm mới' }));
    await waitFor(() => expect(mocks.listAdminAuditEvents).toHaveBeenCalledTimes(2));
  });

  it('lọc lịch sử quản trị theo email và thao tác', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      roles: ['SYSTEM_ADMIN'],
      displayName: 'Duy Admin',
    };
    mocks.listAdminAuditEvents.mockImplementation(async (input) => {
      if (input?.query === 'hihi') return { items: adminAuditEvents };
      if (input?.query === 'hr.employee') return { items: [adminAuditEvents[1]] };
      if (input?.action === 'ADMIN_USER_DISABLED') return { items: [adminAuditEvents[2]] };
      return { items: adminAuditEvents };
    });
    renderApp();

    fireEvent.click(screen.getByRole('button', { name: 'Lịch sử quản trị' }));
    await screen.findByText('employee@example.com');

    const searchInput = screen.getByPlaceholderText('Email người thực hiện hoặc tài khoản');
    fireEvent.change(searchInput, {
      target: { value: 'hihi' },
    });

    await waitFor(() =>
      expect(mocks.listAdminAuditEvents).toHaveBeenLastCalledWith({
        limit: 10,
        query: 'hihi',
      }),
    );
    expect(screen.getByText('Không có lịch sử phù hợp')).toBeInTheDocument();
    expect(screen.queryByText('employee@example.com')).not.toBeInTheDocument();

    fireEvent.change(searchInput, {
      target: { value: 'hr.employee' },
    });

    await waitFor(() =>
      expect(mocks.listAdminAuditEvents).toHaveBeenLastCalledWith({
        limit: 10,
        query: 'hr.employee',
      }),
    );
    expect(screen.getByText('hr.employee@example.com')).toBeInTheDocument();
    expect(screen.queryByText('employee@example.com')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Xóa lọc' }));
    fireEvent.change(screen.getByLabelText('Thao tác'), {
      target: { value: 'ADMIN_USER_DISABLED' },
    });

    await waitFor(() =>
      expect(mocks.listAdminAuditEvents).toHaveBeenLastCalledWith({
        action: 'ADMIN_USER_DISABLED',
        limit: 10,
      }),
    );
    expect(screen.getByText('lock@example.com')).toBeInTheDocument();
    expect(screen.getAllByText('Khóa tài khoản')).toHaveLength(2);
    expect(screen.queryByText('hr.employee@example.com')).not.toBeInTheDocument();
  });

  it('phân trang lịch sử quản trị khi có nhiều bản ghi', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      roles: ['SYSTEM_ADMIN'],
      displayName: 'Duy Admin',
    };
    const firstPage = Array.from({ length: 10 }, (_, index) => ({
      ...adminAuditEvents[0],
      eventId: `event-page-${index + 1}`,
      targetEmail: `audit-${String(index + 1).padStart(2, '0')}@example.com`,
      occurredAt: `2026-07-01T05:${String(index).padStart(2, '0')}:00.000Z`,
    }));
    const secondPage = Array.from({ length: 2 }, (_, index) => ({
      ...adminAuditEvents[0],
      eventId: `event-page-${index + 11}`,
      targetEmail: `audit-${String(index + 11).padStart(2, '0')}@example.com`,
      occurredAt: `2026-07-01T05:${String(index + 10).padStart(2, '0')}:00.000Z`,
    }));
    mocks.listAdminAuditEvents.mockImplementation(async (input) =>
      input?.cursor === 'cursor-page-2'
        ? { items: secondPage }
        : { items: firstPage, nextCursor: 'cursor-page-2' },
    );
    renderApp();

    fireEvent.click(screen.getByRole('button', { name: 'Lịch sử quản trị' }));
    await screen.findByText('audit-01@example.com');

    expect(screen.getByText('Đang xem 10 thao tác trên trang 1')).toBeInTheDocument();
    expect(screen.queryByText('audit-11@example.com')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Sau' }));

    await waitFor(() =>
      expect(mocks.listAdminAuditEvents).toHaveBeenLastCalledWith({
        cursor: 'cursor-page-2',
        limit: 10,
      }),
    );
    expect(screen.getByText('Trang 2')).toBeInTheDocument();
    expect(screen.getByText('Đang xem 2 thao tác trên trang 2')).toBeInTheDocument();
    expect(screen.getByText('audit-11@example.com')).toBeInTheDocument();
    expect(screen.getByText('audit-12@example.com')).toBeInTheDocument();
    expect(screen.queryByText('audit-01@example.com')).not.toBeInTheDocument();
  });

  it('hiển thị phân tích giới hạn phòng ban cho Department Admin', async () => {
    mocks.currentUser = {
      ...mocks.currentUser,
      roles: ['DEPARTMENT_ADMIN'],
      departmentId: 'HR',
      displayName: 'Han HR',
    };
    renderApp();

    expect(screen.queryByRole('button', { name: 'Quản trị' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lịch sử quản trị' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Phân tích' }));

    const analyticsPanel = screen
      .getByRole('heading', { name: 'Số liệu phân tích' })
      .closest('section');
    expect(analyticsPanel).not.toBeNull();
    await waitFor(() =>
      expect(mocks.getAnalyticsSummary).toHaveBeenCalledWith({ days: 7, departmentId: 'HR' }),
    );
    expect(within(analyticsPanel as HTMLElement).getByLabelText('Phòng ban')).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Xem chi tiết tải xuống' }));
    await waitFor(() =>
      expect(mocks.getAnalyticsEvents).toHaveBeenCalledWith({
        days: 7,
        departmentId: 'HR',
        eventType: 'DOCUMENT_DOWNLOAD_REQUESTED',
        limit: 20,
      }),
    );
  });
});
