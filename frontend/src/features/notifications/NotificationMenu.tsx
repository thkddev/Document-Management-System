import { Bell, ShieldCheck, X } from 'lucide-react';

export type NotificationTone = 'INFO' | 'SUCCESS' | 'WARNING' | 'DANGER';

export interface AppNotification {
  id: string;
  title: string;
  description: string;
  meta: string;
  tone: NotificationTone;
  target: { type: 'DOCUMENT'; documentId: string } | { type: 'SHARE_REVIEW' };
}

const seenNotificationsStorageKey = 'dms:seen-notifications';

export function readSeenNotificationIds(): ReadonlySet<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const rawValue = window.localStorage.getItem(seenNotificationsStorageKey);
    const parsed = rawValue ? (JSON.parse(rawValue) as unknown) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

export function persistSeenNotificationIds(ids: ReadonlySet<string>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(seenNotificationsStorageKey, JSON.stringify([...ids]));
  } catch {
    // Local notification state is non-critical.
  }
}

interface NotificationMenuProps {
  notifications: AppNotification[];
  seenNotificationIds: ReadonlySet<string>;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  onNotificationClick: (notification: AppNotification) => void;
}

export function NotificationMenu({
  notifications,
  seenNotificationIds,
  open,
  onToggle,
  onClose,
  onNotificationClick,
}: NotificationMenuProps) {
  const unseenNotificationCount = notifications.filter(
    (notification) => !seenNotificationIds.has(notification.id),
  ).length;

  return (
    <div className="notification-menu">
      <button
        className="icon-button notification-button"
        aria-label={`Thông báo${unseenNotificationCount > 0 ? ` (${unseenNotificationCount})` : ''}`}
        aria-expanded={open}
        onClick={onToggle}
      >
        <Bell size={19} />
        {unseenNotificationCount > 0 && (
          <span className="notification-badge">{unseenNotificationCount}</span>
        )}
      </button>
      {open && (
        <div className="notification-panel" role="dialog" aria-label="Thông báo">
          <div className="notification-panel-heading">
            <div>
              <p className="section-kicker">Trung tâm</p>
              <h2>Thông báo</h2>
            </div>
            <button className="icon-button" aria-label="Đóng thông báo" onClick={onClose}>
              <X size={17} />
            </button>
          </div>

          {notifications.length === 0 ? (
            <div className="notification-empty">
              <ShieldCheck size={22} />
              <strong>Không có việc cần chú ý</strong>
              <p>Các tài liệu và yêu cầu chia sẻ hiện ổn định.</p>
            </div>
          ) : (
            <ul className="notification-list">
              {notifications.map((notification) => (
                <li key={notification.id}>
                  <button
                    className={`notification-item notification-item--${notification.tone.toLowerCase()}${
                      seenNotificationIds.has(notification.id) ? ' is-seen' : ''
                    }`}
                    onClick={() => onNotificationClick(notification)}
                  >
                    <span>
                      <strong>{notification.title}</strong>
                      <small>{notification.description}</small>
                    </span>
                    <em>{notification.meta}</em>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
