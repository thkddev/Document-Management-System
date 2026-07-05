import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  CircleUserRound,
  Download,
  FileClock,
  KeyRound,
  LogOut,
  Send,
  Menu,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  FileTypeMark,
  type MainView,
  NavContent,
  accessScopeLabels,
  classificationLabels,
  departmentOptions,
  fileType,
  formatSize,
  formatUpdatedAt,
  statusLabels,
  toInitials,
} from '../App';
import { useAuth } from '../features/auth/AuthContext';
import {
  isPasswordPolicySatisfied,
  PasswordRequirementHints,
} from '../features/auth/PasswordRequirementHints';
import {
  NotificationMenu,
  persistSeenNotificationIds,
  readSeenNotificationIds,
  type AppNotification,
  type NotificationTone,
} from '../features/notifications/NotificationMenu';
import { ApiRequestError } from '../lib/api-client';
import {
  createDepartmentShare,
  createDownloadIntent,
  getDocumentDetail,
  listDocuments,
  listDocumentAuditEvents,
  listDepartmentShares,
  revokeDepartmentShare,
  triggerBrowserDownload,
  type AuditAction,
  type DepartmentShareSummary,
  type DocumentAuditEvent,
  type DocumentDetail,
  type DocumentStatus,
  type DocumentSummary,
} from '../lib/documents';
import { listDepartments } from '../lib/departments';

const auditActionLabels: Record<AuditAction, string> = {
  UPLOAD_INTENT_CREATED: 'Tạo yêu cầu tải lên',
  UPLOAD_VALIDATED: 'Xác minh upload',
  MALWARE_SCAN_STARTED: 'Bắt đầu quét an toàn',
  DOCUMENT_READY: 'Tài liệu sẵn sàng',
  DOCUMENT_REJECTED: 'Từ chối tài liệu',
  MALWARE_DETECTED: 'Phát hiện mã độc',
  PROCESSING_FAILED: 'Xử lý thất bại',
  MESSAGE_DEAD_LETTERED: 'Chuyển vào hàng đợi lỗi',
  DOCUMENT_DOWNLOAD_REQUESTED: 'Tạo liên kết tải xuống',
  DOCUMENT_SHARE_REQUESTED: 'Yêu cầu chia sẻ',
  DOCUMENT_SHARE_GRANTED: 'Cấp quyền chia sẻ',
  DOCUMENT_SHARE_APPROVED: 'Duyệt chia sẻ',
  DOCUMENT_SHARE_REJECTED: 'Từ chối chia sẻ',
  DOCUMENT_SHARE_REVOKED: 'Thu hồi chia sẻ',
};

function auditActorLabel(event: DocumentAuditEvent): string {
  if (event.actorType === 'SYSTEM') return 'Hệ thống';
  return event.actorId.includes('@') ? event.actorId : `Người dùng ${event.actorId}`;
}

function auditDetailLabel(event: DocumentAuditEvent): string {
  if (event.reason) return event.reason;
  if (event.details?.targetDepartmentId) {
    return `Phòng ban đích: ${event.details.targetDepartmentId}`;
  }
  if (event.details?.mode) {
    return `Chế độ: ${event.details.mode}`;
  }
  return `Phiên bản v${event.versionNumber}`;
}

function auditErrorMessage(err: unknown): string {
  if (err instanceof ApiRequestError) {
    if (err.status === 404 && err.error.code === 'DOCUMENT_NOT_FOUND') {
      return 'Bạn không có quyền xem lịch sử hoạt động của tài liệu này.';
    }
    if (err.status === 404) {
      return 'Chưa tải được lịch sử hoạt động. Vui lòng kiểm tra backend đã deploy route audit-events.';
    }
    return err.message;
  }
  return err instanceof Error
    ? err.message
    : 'Không thể tải lịch sử hoạt động. Vui lòng thử lại.';
}

const processingNotificationStatuses = new Set<DocumentStatus>([
  'UPLOAD_PENDING',
  'UPLOADED',
  'VALIDATING',
  'SCANNING',
]);

const blockedNotificationStatuses = new Set<DocumentStatus>(['REJECTED', 'INFECTED', 'FAILED']);
const pendingMainViewStorageKey = 'dms:pending-main-view';

type DepartmentOption = {
  id: string;
  label: string;
};

const defaultShareDepartments: DepartmentOption[] = departmentOptions.map((department) => ({
  id: department.id,
  label: department.label,
}));

function notificationToneForStatus(status: DocumentStatus): NotificationTone {
  if (status === 'READY') return 'SUCCESS';
  if (blockedNotificationStatuses.has(status)) return 'DANGER';
  return 'INFO';
}

function notificationDescriptionForDocument(document: DocumentSummary): string {
  if (document.status === 'READY') {
    return 'Tài liệu đã sẵn sàng để xem và tải xuống.';
  }
  if (document.statusReason) return document.statusReason;
  if (blockedNotificationStatuses.has(document.status)) {
    return 'Tài liệu cần được kiểm tra lại trước khi sử dụng.';
  }
  return 'Hệ thống đang xử lý và sẽ tự động cập nhật trạng thái.';
}

export function DocumentDetailPage() {
  const { documentId = '' } = useParams();
  const navigate = useNavigate();
  const { currentUser, logout, updateDisplayName, changePassword } = useAuth();
  const [document, setDocument] = useState<DocumentDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [accountMenuAnchor, setAccountMenuAnchor] = useState<'header' | 'sidebar'>('header');
  const [accountDialog, setAccountDialog] = useState<'INFO' | 'PASSWORD' | null>(null);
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
  const accountMenuRef = useRef<HTMLDivElement | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState('');
  const [targetDepartmentId, setTargetDepartmentId] = useState('');
  const [sharing, setSharing] = useState(false);
  const [shareMessage, setShareMessage] = useState('');
  const [shareError, setShareError] = useState('');
  const [departmentShares, setDepartmentShares] = useState<DepartmentShareSummary[]>([]);
  const [sharesLoading, setSharesLoading] = useState(false);
  const [sharesError, setSharesError] = useState('');
  const [sharesMessage, setSharesMessage] = useState('');
  const [revokeTargetDepartmentId, setRevokeTargetDepartmentId] = useState('');
  const [revokingDepartmentId, setRevokingDepartmentId] = useState<string | null>(null);
  const [auditEvents, setAuditEvents] = useState<DocumentAuditEvent[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState('');
  const [documentNotifications, setDocumentNotifications] = useState<DocumentSummary[]>([]);
  const [availableDepartments, setAvailableDepartments] =
    useState<DepartmentOption[]>(defaultShareDepartments);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [seenNotificationIds, setSeenNotificationIds] =
    useState<ReadonlySet<string>>(readSeenNotificationIds);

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

    window.document.addEventListener('mousedown', handleOutsideMouseDown);
    window.document.addEventListener('keydown', handleEscape);
    return () => {
      window.document.removeEventListener('mousedown', handleOutsideMouseDown);
      window.document.removeEventListener('keydown', handleEscape);
    };
  }, [accountMenuOpen]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    void getDocumentDetail(documentId)
      .then((item) => {
        if (active) setDocument(item);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setDocument(null);
        setError(
          err instanceof ApiRequestError && err.status === 404
            ? 'Không tìm thấy tài liệu hoặc bạn không có quyền truy cập.'
            : err instanceof Error
              ? err.message
              : 'Không thể tải thông tin tài liệu. Vui lòng thử lại.',
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [documentId]);

  useEffect(() => {
    let active = true;
    void listDocuments()
      .then((items) => {
        if (active) setDocumentNotifications(items);
      })
      .catch(() => {
        if (active) setDocumentNotifications([]);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleDownload(): Promise<void> {
    if (!document || document.status !== 'READY') return;
    setDownloading(true);
    setDownloadError('');
    try {
      triggerBrowserDownload(await createDownloadIntent(document.documentId));
    } catch (err) {
      setDownloadError(
        err instanceof Error ? err.message : 'Không thể tạo liên kết tải xuống. Vui lòng thử lại.',
      );
    } finally {
      setDownloading(false);
    }
  }

  function handleNotificationClick(notification: AppNotification): void {
    const nextSeenNotificationIds = new Set(seenNotificationIds);
    nextSeenNotificationIds.add(notification.id);
    persistSeenNotificationIds(nextSeenNotificationIds);
    setSeenNotificationIds(nextSeenNotificationIds);
    setNotificationsOpen(false);

    if (
      notification.target.type === 'DOCUMENT' &&
      notification.target.documentId !== documentId
    ) {
      navigate(`/documents/${notification.target.documentId}`);
    }
  }

  const displayName = currentUser?.displayName ?? '';
  const departmentId = currentUser?.departmentId ?? '';
  const canManageSystem = currentUser?.roles.includes('SYSTEM_ADMIN') ?? false;
  const canViewAnalytics =
    currentUser?.roles.some((role) => role === 'SYSTEM_ADMIN' || role === 'DEPARTMENT_ADMIN') ??
    false;
  const accountDepartmentLabel =
    availableDepartments.find((department) => department.id === departmentId)?.label ??
    departmentOptions.find((department) => department.id === departmentId)?.label ??
    departmentId;
  const accountRoleLabel =
    currentUser?.roles
      .map((role) => {
        if (role === 'SYSTEM_ADMIN') return 'System Admin';
        if (role === 'DEPARTMENT_ADMIN') return 'Department Admin';
        return 'Nhân viên';
      })
      .join(', ') || 'Nhân viên';
  const canCreateDepartmentShare =
    !!document &&
    !!currentUser &&
    (document.ownerId === currentUser.userId ||
      document.departmentId === currentUser.departmentId ||
      currentUser.roles.includes('SYSTEM_ADMIN'));
  const canManageDepartmentShares =
    !!document &&
    !!currentUser &&
    (document.ownerId === currentUser.userId ||
      currentUser.roles.includes('SYSTEM_ADMIN') ||
      (currentUser.roles.includes('DEPARTMENT_ADMIN') &&
        currentUser.departmentId === document.departmentId));
  const shareDepartmentOptions = availableDepartments.filter(
    (item) => item.id !== document?.departmentId,
  );
  const requiresShareApproval =
    document?.classification === 'CONFIDENTIAL' || document?.classification === 'RESTRICTED';
  const notifications = useMemo<AppNotification[]>(() => {
    const sourceDocuments = new Map<string, DocumentSummary>();
    for (const item of documentNotifications) {
      sourceDocuments.set(item.documentId, item);
    }
    if (document) {
      sourceDocuments.set(document.documentId, document);
    }

    return [...sourceDocuments.values()]
      .filter(
        (item) =>
          item.status === 'READY' ||
          processingNotificationStatuses.has(item.status) ||
          blockedNotificationStatuses.has(item.status),
      )
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
      .slice(0, 8)
      .map((item) => ({
        id: `document-${item.documentId}-${item.status}`,
        title:
          item.status === 'READY'
            ? 'Tài liệu đã sẵn sàng'
            : blockedNotificationStatuses.has(item.status)
              ? 'Tài liệu cần chú ý'
              : 'Tài liệu đang xử lý',
        description: `${item.title} · ${notificationDescriptionForDocument(item)}`,
        meta: statusLabels[item.status],
        tone: notificationToneForStatus(item.status),
        target: { type: 'DOCUMENT', documentId: item.documentId },
      }));
  }, [document, documentNotifications]);

  useEffect(() => {
    if (notifications.length === 0) return;
    const activeIds = new Set(notifications.map((notification) => notification.id));
    setSeenNotificationIds((current) => {
      const next = new Set([...current].filter((id) => activeIds.has(id)));
      if (next.size === current.size) return current;
      persistSeenNotificationIds(next);
      return next;
    });
  }, [notifications]);

  useEffect(() => {
    let mounted = true;
    void listDepartments()
      .then((items) => {
        if (!mounted) return;
        setAvailableDepartments(
          items
            .filter((department) => department.status === 'ACTIVE')
            .map((department) => ({
              id: department.departmentId,
              label: department.name,
            })),
        );
      })
      .catch(() => {
        if (mounted) {
          setAvailableDepartments(defaultShareDepartments);
        }
      });
    return () => {
      mounted = false;
    };
  }, []);

  function departmentLabel(departmentIdValue: string): string {
    return (
      availableDepartments.find((department) => department.id === departmentIdValue)?.label ??
      departmentOptions.find((department) => department.id === departmentIdValue)?.label ??
      departmentIdValue
    );
  }

  async function refreshDepartmentShares(documentIdValue: string): Promise<void> {
    setSharesLoading(true);
    try {
      setDepartmentShares(await listDepartmentShares(documentIdValue));
      setSharesError('');
    } catch (err) {
      setDepartmentShares([]);
      setSharesError(
        err instanceof Error
          ? err.message
          : 'Không thể tải danh sách quyền đã chia sẻ. Vui lòng thử lại.',
      );
    } finally {
      setSharesLoading(false);
    }
  }

  useEffect(() => {
    if (!document || !canManageDepartmentShares) {
      setDepartmentShares([]);
      return;
    }
    void refreshDepartmentShares(document.documentId);
  }, [canManageDepartmentShares, document]);

  useEffect(() => {
    if (!document) {
      setAuditEvents([]);
      setAuditError('');
      return;
    }
    let active = true;
    setAuditLoading(true);
    setAuditError('');
    void listDocumentAuditEvents(document.documentId)
      .then((items) => {
        if (active) setAuditEvents(items);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setAuditEvents([]);
        setAuditError(auditErrorMessage(err));
      })
      .finally(() => {
        if (active) setAuditLoading(false);
      });
    return () => {
      active = false;
    };
  }, [document]);

  async function handleDepartmentShare(): Promise<void> {
    if (!document || !targetDepartmentId) return;
    setSharing(true);
    setShareMessage('');
    setShareError('');
    try {
      const result = await createDepartmentShare(document.documentId, targetDepartmentId);
      setShareMessage(
        result.mode === 'GRANTED'
          ? 'Đã chia sẻ tài liệu cho phòng ban đã chọn.'
          : 'Đã gửi yêu cầu duyệt chia sẻ.',
      );
      if (result.mode === 'GRANTED' && canManageDepartmentShares) {
        await refreshDepartmentShares(document.documentId);
      }
    } catch (err) {
      setShareError(err instanceof Error ? err.message : 'Không thể chia sẻ tài liệu.');
    } finally {
      setSharing(false);
    }
  }

  function openRevokeConfirmation(targetDepartmentIdValue: string): void {
    setRevokeTargetDepartmentId(targetDepartmentIdValue);
    setSharesError('');
    setSharesMessage('');
  }

  function closeRevokeConfirmation(): void {
    setRevokeTargetDepartmentId('');
  }

  async function handleRevokeDepartmentShare(): Promise<void> {
    if (!document || !revokeTargetDepartmentId) return;
    setRevokingDepartmentId(revokeTargetDepartmentId);
    setSharesError('');
    setSharesMessage('');
    try {
      await revokeDepartmentShare(document.documentId, revokeTargetDepartmentId);
      await refreshDepartmentShares(document.documentId);
      setSharesMessage('Đã thu hồi quyền chia sẻ.');
      closeRevokeConfirmation();
    } catch (err) {
      setSharesError(
        err instanceof Error
          ? err.message
          : 'Không thể thu hồi quyền chia sẻ. Vui lòng thử lại.',
      );
    } finally {
      setRevokingDepartmentId(null);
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

  function navigateToMainView(view?: MainView): void {
    if (view && typeof window !== 'undefined') {
      window.sessionStorage.setItem(pendingMainViewStorageKey, view);
    }
    navigate('/');
  }

  function toggleAccountMenu(anchor: 'header' | 'sidebar'): void {
    setAccountMenuAnchor(anchor);
    setAccountMenuOpen((open) => (accountMenuAnchor === anchor ? !open : true));
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <NavContent
          displayName={displayName}
          departmentId={departmentId}
          canManageSystem={canManageSystem}
          canViewAnalytics={canViewAnalytics}
          accountMenuOpen={accountMenuOpen && accountMenuAnchor === 'sidebar'}
          onToggleAccountMenu={() => toggleAccountMenu('sidebar')}
          onOpenAccountInfo={openAccountInfoDialog}
          onOpenPassword={openPasswordDialog}
          onLogout={() => {
            setAccountMenuOpen(false);
            logout();
          }}
          accountMenuContainerRef={accountMenuAnchor === 'sidebar' ? accountMenuRef : undefined}
          onNavigate={navigateToMainView}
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
              displayName={displayName}
              departmentId={departmentId}
              canManageSystem={canManageSystem}
              canViewAnalytics={canViewAnalytics}
              accountMenuOpen={accountMenuOpen && accountMenuAnchor === 'sidebar'}
              onToggleAccountMenu={() => toggleAccountMenu('sidebar')}
              onOpenAccountInfo={openAccountInfoDialog}
              onOpenPassword={openPasswordDialog}
              onLogout={() => {
                setAccountMenuOpen(false);
                logout();
              }}
              accountMenuContainerRef={accountMenuAnchor === 'sidebar' ? accountMenuRef : undefined}
              onNavigate={(view) => {
                setMobileNavOpen(false);
                navigateToMainView(view);
              }}
            />
          </div>
        </div>
      )}

      <main className="main-content">
        <header className="topbar detail-topbar">
          <button
            className="icon-button mobile-menu"
            aria-label="Mở điều hướng"
            onClick={() => setMobileNavOpen(true)}
          >
            <Menu size={21} />
          </button>
          <div className="detail-breadcrumb">
            <span>Tài liệu</span>
            <span aria-hidden="true">/</span>
            <strong>{document?.title ?? 'Chi tiết'}</strong>
          </div>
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
              aria-label={`Mở tài khoản ${displayName || toInitials(displayName)}`}
              aria-haspopup="menu"
              aria-expanded={accountMenuOpen && accountMenuAnchor === 'header'}
              onClick={() => toggleAccountMenu('header')}
              title="Mở tài khoản"
            >
              <CircleUserRound size={20} />
              <span>{displayName || toInitials(displayName)}</span>
              <ChevronDown size={15} />
            </button>
            {accountMenuOpen && accountMenuAnchor === 'header' && (
              <div className="account-menu" role="menu" aria-label="Tài khoản">
                <button
                  type="button"
                  role="menuitem"
                  onClick={openAccountInfoDialog}
                >
                  <CircleUserRound size={16} />
                  Thông tin tài khoản
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={openPasswordDialog}
                >
                  <KeyRound size={16} />
                  Đổi mật khẩu
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAccountMenuOpen(false);
                    logout();
                  }}
                >
                  <LogOut size={16} />
                  Đăng xuất
                </button>
              </div>
            )}
          </div>
        </header>

        {accountDialog === 'INFO' && (
          <div className="share-modal-backdrop" role="presentation">
            <form
              className="share-modal account-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="detail-account-info-heading"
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
                <h2 id="detail-account-info-heading">Thông tin tài khoản</h2>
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
                  <dd>{accountDepartmentLabel || 'Chưa có phòng ban'}</dd>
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
              aria-labelledby="detail-change-password-heading"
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
                <h2 id="detail-change-password-heading">Đổi mật khẩu</h2>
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

        <section className="workspace detail-workspace" aria-labelledby="detail-title">
          <button className="detail-back" onClick={() => navigate('/')}>
            <ArrowLeft size={16} />
            Quay lại danh sách
          </button>

          {loading && (
            <div className="detail-state" aria-live="polite">
              <FileClock size={30} />
              <h1 id="detail-title">Đang tải thông tin tài liệu</h1>
              <p>Hệ thống đang kiểm tra quyền truy cập và lấy metadata mới nhất.</p>
            </div>
          )}

          {!loading && error && (
            <div className="detail-state detail-state--error" role="alert">
              <FileClock size={30} />
              <h1 id="detail-title">Không thể mở tài liệu</h1>
              <p>{error}</p>
              <button className="quiet-button" onClick={() => navigate('/')}>
                Quay lại danh sách
              </button>
            </div>
          )}

          {!loading && document && (
            <>
              <div className="detail-heading">
                <div className="detail-identity">
                  <FileTypeMark type={fileType(document)} />
                  <div>
                    <p className="section-kicker">Hồ sơ tài liệu</p>
                    <h1 id="detail-title">{document.title}</h1>
                    <p>{document.originalFileName}</p>
                  </div>
                </div>
                <button
                  className="primary-action"
                  disabled={document.status !== 'READY' || downloading}
                  onClick={() => void handleDownload()}
                  title={
                    document.status === 'READY'
                      ? 'Tạo liên kết tải xuống có hiệu lực 5 phút'
                      : 'Tài liệu chưa sẵn sàng để tải xuống'
                  }
                >
                  <Download size={18} />
                  {downloading ? 'Đang tạo liên kết' : 'Tải xuống'}
                </button>
              </div>

              <div className={`detail-status detail-status--${document.status.toLowerCase()}`}>
                <ShieldCheck size={20} />
                <div>
                  <strong>{statusLabels[document.status]}</strong>
                  <p>
                    {document.status === 'READY'
                      ? 'Tài liệu đã vượt qua kiểm tra và sẵn sàng tải xuống.'
                      : (document.statusReason ?? 'Tài liệu chưa sẵn sàng để tải xuống.')}
                  </p>
                </div>
              </div>

              {downloadError && (
                <p className="document-load-error detail-download-error" role="alert">
                  {downloadError}
                </p>
              )}

              <div className="detail-grid">
                <section className="detail-section" aria-labelledby="metadata-heading">
                  <div className="detail-section-heading">
                    <p className="section-kicker">Metadata</p>
                    <h2 id="metadata-heading">Thông tin tài liệu</h2>
                  </div>
                  <dl className="detail-metadata">
                    <div>
                      <dt>Người sở hữu</dt>
                      <dd>{document.ownerEmail}</dd>
                    </div>
                    <div>
                      <dt>Phòng ban</dt>
                      <dd>{document.departmentId}</dd>
                    </div>
                    <div>
                      <dt>Phân loại</dt>
                      <dd>{classificationLabels[document.classification]}</dd>
                    </div>
                    <div>
                      <dt>Phạm vi truy cập</dt>
                      <dd>{accessScopeLabels[document.accessScope]}</dd>
                    </div>
                    <div>
                      <dt>Phiên bản hiện tại</dt>
                      <dd>v{document.currentVersion}</dd>
                    </div>
                    <div>
                      <dt>Dung lượng</dt>
                      <dd>{formatSize(document.sizeBytes)}</dd>
                    </div>
                    <div>
                      <dt>Loại nội dung</dt>
                      <dd>{document.contentType}</dd>
                    </div>
                    <div>
                      <dt>Ngày tạo</dt>
                      <dd>{formatUpdatedAt(document.createdAt)}</dd>
                    </div>
                    <div>
                      <dt>Cập nhật gần nhất</dt>
                      <dd>{formatUpdatedAt(document.updatedAt)}</dd>
                    </div>
                  </dl>
                </section>

                <aside className="detail-guidance" aria-labelledby="access-heading">
                  <p className="section-kicker">Truy cập an toàn</p>
                  <h2 id="access-heading">Liên kết tải có thời hạn</h2>
                  <p>Mỗi lần tải, hệ thống cấp một liên kết riêng có hiệu lực trong 5 phút.</p>
                  <dl>
                    <div>
                      <dt>Trạng thái</dt>
                      <dd>{statusLabels[document.status]}</dd>
                    </div>
                    <div>
                      <dt>Tài liệu</dt>
                      <dd>{document.documentId}</dd>
                    </div>
                  </dl>
                </aside>
              </div>

              {canCreateDepartmentShare && (
                <section className="detail-section share-section" aria-labelledby="share-heading">
                  <div className="detail-section-heading">
                    <p className="section-kicker">Chia sẻ an toàn</p>
                    <h2 id="share-heading">Chia sẻ phòng ban</h2>
                  </div>
                  <div className="share-form">
                    <label>
                      <span>Phòng ban nhận</span>
                      <select
                        value={targetDepartmentId}
                        onChange={(event) => setTargetDepartmentId(event.target.value)}
                        disabled={sharing}
                      >
                        <option value="">Chọn phòng ban</option>
                        {shareDepartmentOptions.map((department) => (
                          <option key={department.id} value={department.id}>
                            {department.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      className="primary-action"
                      type="button"
                      disabled={!targetDepartmentId || sharing}
                      onClick={() => void handleDepartmentShare()}
                    >
                      <Send size={18} />
                      {sharing ? 'Đang xử lý' : 'Chia sẻ'}
                    </button>
                  </div>
                  {requiresShareApproval && (
                    <p className="share-hint">
                      Tài liệu nhạy cảm cần Department Admin phê duyệt trước khi chia sẻ.
                    </p>
                  )}
                  {shareMessage && (
                    <p className="upload-status upload-status--success">{shareMessage}</p>
                  )}
                  {shareError && <p className="upload-status upload-status--error">{shareError}</p>}
                </section>
              )}

              {canManageDepartmentShares && (
                <section
                  className="detail-section share-section"
                  aria-labelledby="shared-access-heading"
                >
                  <div className="detail-section-heading">
                    <p className="section-kicker">Quản lý quyền</p>
                    <h2 id="shared-access-heading">Quyền đã chia sẻ</h2>
                  </div>

                  {sharesLoading && (
                    <p className="share-hint" aria-live="polite">
                      Đang tải danh sách quyền đã chia sẻ.
                    </p>
                  )}
                  {sharesError && (
                    <p className="document-load-error detail-download-error" role="alert">
                      {sharesError}
                    </p>
                  )}
                  {sharesMessage && (
                    <p className="upload-status upload-status--success">{sharesMessage}</p>
                  )}

                  {!sharesLoading && !sharesError && departmentShares.length === 0 && (
                    <p className="share-hint">
                      Tài liệu chưa được chia sẻ cho phòng ban khác.
                    </p>
                  )}

                  {departmentShares.length > 0 && (
                    <ul className="shared-access-list">
                      {departmentShares.map((share) => (
                        <li key={share.targetDepartmentId}>
                          <div>
                            <strong>{departmentLabel(share.targetDepartmentId)}</strong>
                            <span>{share.targetDepartmentId}</span>
                          </div>
                          <small>
                            Cấp quyền lúc {formatUpdatedAt(share.approvedAt)} bởi{' '}
                            {share.approvedBy}
                          </small>
                          <button
                            className="quiet-button quiet-button--danger"
                            type="button"
                            disabled={revokingDepartmentId === share.targetDepartmentId}
                            onClick={() => openRevokeConfirmation(share.targetDepartmentId)}
                          >
                            <Trash2 size={15} />
                            Thu hồi
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}

                  {revokeTargetDepartmentId && (
                    <div className="share-revoke-confirm" role="group" aria-live="polite">
                      <div>
                        <p className="section-kicker">Xác nhận thu hồi</p>
                        <strong>
                          Thu hồi quyền của {departmentLabel(revokeTargetDepartmentId)}?
                        </strong>
                        <p>
                          Phòng ban này sẽ không còn xem hoặc tải tài liệu nếu không có quyền khác.
                        </p>
                      </div>
                      <div className="share-review-actions">
                        <button
                          className="quiet-button quiet-button--danger"
                          type="button"
                          disabled={revokingDepartmentId === revokeTargetDepartmentId}
                          onClick={() => void handleRevokeDepartmentShare()}
                        >
                          Xác nhận thu hồi
                        </button>
                        <button
                          className="quiet-button"
                          type="button"
                          disabled={revokingDepartmentId === revokeTargetDepartmentId}
                          onClick={closeRevokeConfirmation}
                        >
                          Hủy
                        </button>
                      </div>
                    </div>
                  )}
                </section>
              )}

              <section className="detail-section audit-section" aria-labelledby="audit-heading">
                <div className="detail-section-heading">
                  <p className="section-kicker">Nhật ký</p>
                  <h2 id="audit-heading">Lịch sử hoạt động</h2>
                </div>

                {auditLoading && (
                  <p className="share-hint" aria-live="polite">
                    Đang tải lịch sử hoạt động.
                  </p>
                )}
                {auditError && (
                  <p className="document-load-error detail-download-error" role="alert">
                    {auditError}
                  </p>
                )}
                {!auditLoading && !auditError && auditEvents.length === 0 && (
                  <p className="share-hint">Chưa có hoạt động nào cho tài liệu này.</p>
                )}
                {auditEvents.length > 0 && (
                  <ol className="audit-timeline">
                    {auditEvents.map((event) => (
                      <li key={event.eventId}>
                        <div>
                          <strong>{auditActionLabels[event.action]}</strong>
                          <span>{auditDetailLabel(event)}</span>
                        </div>
                        <small>
                          {formatUpdatedAt(event.occurredAt)} · {auditActorLabel(event)}
                        </small>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            </>
          )}
        </section>
      </main>
    </div>
  );
}
