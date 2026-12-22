
import { useCallback, useEffect, useState } from "react";
import { api, setAuthToken } from "../services/api";

interface BoardNotification {
  id: string;
  message?: string;
  commenter?: string | null;
  created_at?: string;
  is_read?: boolean;
  isRead?: boolean;
  read?: boolean;
  read_at?: string | null;
}

interface NotificationsPanelProps {
  boardId: string;
  token: string;
  recipient: string;
  onClose: () => void;
}

function hasBeenRead(notification: BoardNotification): boolean {
  return Boolean(
    notification.is_read ??
    notification.isRead ??
    notification.read ??
    notification.read_at
  );
}

export default function NotificationsPanel({
  boardId,
  token,
  recipient,
  onClose,
}: NotificationsPanelProps) {
  const [notifications, setNotifications] = useState<BoardNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [markingId, setMarkingId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const loadNotifications = useCallback(async () => {
    if (!recipient) {
      setError("Account username unavailable. Please open the board while signed in.");
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      setAuthToken(token);

      const response = await api.get(
        `/boards/${boardId}/notifications?recipient=${encodeURIComponent(recipient)}&limit=50`
      );

      const items: BoardNotification[] =
        response.data.notifications ?? [];

      setNotifications(items);

      setUnreadCount(
        Number(
          response.data.unreadCount ??
          items.filter((item) => !hasBeenRead(item)).length
        )
      );

      setError("");
    } catch (err) {
      console.error("Unable to load notifications:", err);
      setError("Unable to load notifications.");
    } finally {
      setLoading(false);
    }
  }, [boardId, token, recipient]);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  const markAsRead = async (notification: BoardNotification) => {
    if (markingId || hasBeenRead(notification)) return;

    try {
      setMarkingId(notification.id);
      setAuthToken(token);

      await api.patch(
        `/boards/${boardId}/notifications/${encodeURIComponent(notification.id)}/read`,
        { recipient }
      );

      await loadNotifications();
    } catch (err) {
      console.error("Unable to mark notification as read:", err);
      setError("Unable to update notification.");
    } finally {
      setMarkingId(null);
    }
  };

  return (
    <aside className="absolute right-0 top-0 z-[70] flex h-full w-full max-w-[410px] flex-col border-l border-white/10 bg-[#11111d] shadow-2xl">
      <div className="flex items-center justify-between border-b border-white/10 p-5">
        <div>
          <h2 className="text-lg font-semibold text-white">
            Notifications
          </h2>

          <p className="mt-1 text-xs text-gray-400">
            {unreadCount} unread notification{unreadCount === 1 ? "" : "s"}
          </p>
        </div>

        <button
          onClick={onClose}
          className="rounded-lg px-3 py-2 text-gray-400 hover:bg-white/10 hover:text-white"
          aria-label="Close notifications"
        >
          ✕
        </button>
      </div>

      <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
        <span className="text-xs text-gray-400">
          Your recent mentions
        </span>

        <button
          onClick={() => void loadNotifications()}
          className="text-xs text-violet-300 hover:text-violet-200"
        >
          Refresh
        </button>
      </div>

      {error && (
        <p className="m-4 rounded-lg bg-red-500/10 p-3 text-xs text-red-300">
          {error}
        </p>
      )}

      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {loading && (
          <p className="py-8 text-center text-sm text-gray-400">
            Loading notifications...
          </p>
        )}

        {!loading && !error && notifications.length === 0 && (
          <div className="py-12 text-center">
            <div className="mb-3 text-4xl">🔔</div>
            <p className="text-sm text-gray-300">
              You're all caught up!
            </p>
            <p className="mt-1 text-xs text-gray-500">
              New mentions will appear here.
            </p>
          </div>
        )}

        {notifications.map((notification) => {
          const read = hasBeenRead(notification);

          return (
            <div
              key={notification.id}
              className={`rounded-xl border p-4 ${
                read
                  ? "border-white/10 bg-[#191927]"
                  : "border-violet-500/40 bg-violet-500/10"
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-white">
                      {read ? "Mention" : "New mention"}
                    </span>

                    {!read && (
                      <span className="h-2 w-2 rounded-full bg-violet-400" />
                    )}
                  </div>

                  <p className="mt-2 break-words text-sm text-gray-300">
                    {notification.message || "You were mentioned in a comment."}
                  </p>

                  {notification.commenter && (
                    <p className="mt-2 text-xs text-violet-300">
                      From: {notification.commenter}
                    </p>
                  )}

                  {notification.created_at && (
                    <p className="mt-2 text-[10px] text-gray-500">
                      {new Date(notification.created_at).toLocaleString()}
                    </p>
                  )}
                </div>
              </div>

              {!read && (
                <button
                  onClick={() => void markAsRead(notification)}
                  disabled={markingId !== null}
                  className="mt-4 rounded-lg border border-violet-500/30 bg-violet-500/10 px-3 py-2 text-xs font-medium text-violet-300 hover:bg-violet-500/20 disabled:opacity-50"
                >
                  {markingId === notification.id
                    ? "Updating..."
                    : "Mark as read"}
                </button>
              )}

              {read && (
                <p className="mt-3 text-xs text-green-400">
                  ✓ Read
                </p>
              )}
            </div>
          );
        })}
      </div>
    </aside>
  );
}
