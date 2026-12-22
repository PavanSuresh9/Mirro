
import { useCallback, useEffect, useState } from "react";
import BoardCanvas from "./components/BoardCanvas";
import { api, setAuthToken } from "./services/api";
import {
  createSession,
  type EvalSession,
} from "./services/boardService";

const STORAGE_KEY = "mirro_board_session";
const AUTH_STORAGE_KEY = "mirro_account_session";

type ShareRole = "editor" | "commenter" | "viewer";
type BoardRole = "owner" | ShareRole;

interface BoardComment {
  id: string;
  board_id: string;
  parent_id: string | null;
  user_role: string;
  content: string;
  mentions: string[];
  resolved: boolean;
  created_at: string;
}

interface BoardSnapshot {
  id: string;
  board_id: string;
  label: string;
  created_by_role: string;
  created_at: string;
}

interface BoardNotification {
  id: string;
  message?: string;
  commenter?: string | null;
  created_at?: string;
  is_read?: boolean;
  isRead?: boolean;
  read?: boolean;
  read_at?: string | null;
  readAt?: string | null;
  status?: string;
}

function getInitialSession(): EvalSession | null {
  const params = new URLSearchParams(window.location.search);
  const boardId = params.get("board");
  const token = params.get("token");

  if (boardId && token) {
    return {
      board_id: boardId,
      owner_token: token,
      editor_token: token,
      commenter_token: "",
      viewer_token: "",
    };
  }

  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved ? (JSON.parse(saved) as EvalSession) : null;
  } catch {
    return null;
  }
}

function getInitialRole(): BoardRole {
  const params = new URLSearchParams(window.location.search);

  if (!params.has("board") || !params.has("token")) {
    return "owner";
  }

  const role = params.get("role");

  if (
    role === "owner" ||
    role === "editor" ||
    role === "commenter" ||
    role === "viewer"
  ) {
    return role;
  }

  return "editor";
}

function getCurrentUsername(): string {
  try {
    const saved = localStorage.getItem(AUTH_STORAGE_KEY);

    if (!saved) return "";

    const session = JSON.parse(saved);

    return session.user?.username ?? "";
  } catch {
    return "";
  }
}

function hasBeenRead(notification: BoardNotification): boolean {
  const readValue =
    notification.is_read ??
    notification.isRead ??
    notification.read;

  if (typeof readValue === "boolean") {
    return readValue;
  }

  if (notification.read_at !== undefined) {
    return notification.read_at !== null;
  }

  if (notification.readAt !== undefined) {
    return notification.readAt !== null;
  }

  if (typeof notification.status === "string") {
    return notification.status.toLowerCase() === "read";
  }

  return false;
}

// =====================================================
// COMMENTS PANEL
// =====================================================

function CommentsPanel({
  boardId,
  token,
  role,
  onClose,
}: {
  boardId: string;
  token: string;
  role: BoardRole;
  onClose: () => void;
}) {
  const [comments, setComments] = useState<BoardComment[]>([]);
  const [content, setContent] = useState("");
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  const canComment = role !== "viewer";
  const canResolve = role === "owner" || role === "editor";

  const loadComments = useCallback(async () => {
    try {
      setAuthToken(token);

      const response = await api.get(
        `/boards/${boardId}/comments`
      );

      setComments(response.data.comments ?? []);
      setError("");
    } catch (err) {
      console.error("Unable to load comments:", err);
      setError("Unable to load comments.");
    } finally {
      setLoading(false);
    }
  }, [boardId, token]);

  useEffect(() => {
    void loadComments();
  }, [loadComments]);

  const submitComment = async () => {
    if (!content.trim() || sending) return;

    try {
      setSending(true);
      setAuthToken(token);

      const mentions = Array.from(
        new Set(
          content.match(/@\w+/g)?.map((mention) => mention.slice(1)) ?? []
        )
      );

      await api.post(`/boards/${boardId}/comments`, {
        content: content.trim(),
        parentId: replyTo,
        mentions,
      });

      setContent("");
      setReplyTo(null);
      await loadComments();
    } catch (err) {
      console.error("Unable to send comment:", err);
      setError("Unable to send comment. Check your permissions.");
    } finally {
      setSending(false);
    }
  };

  const toggleResolved = async (comment: BoardComment) => {
    try {
      setAuthToken(token);

      await api.patch(
        `/boards/${boardId}/comments/${comment.id}`,
        { resolved: !comment.resolved }
      );

      await loadComments();
    } catch (err) {
      console.error("Unable to update comment:", err);
      setError("Unable to update comment.");
    }
  };

  const parentComments = comments.filter(
    (comment) => !comment.parent_id
  );

  return (
    <aside className="absolute right-0 top-0 z-[60] flex h-full w-full max-w-[390px] flex-col border-l border-white/10 bg-[#11111d] shadow-2xl">
      <div className="flex items-center justify-between border-b border-white/10 p-5">
        <div>
          <h2 className="text-lg font-semibold text-white">
            Comments
          </h2>
          <p className="mt-1 text-xs text-gray-400">
            Collaborate and discuss ideas
          </p>
        </div>

        <button
          onClick={onClose}
          className="rounded-lg px-3 py-2 text-gray-400 hover:bg-white/10 hover:text-white"
          aria-label="Close comments"
        >
          ✕
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {loading && (
          <p className="text-sm text-gray-400">
            Loading comments...
          </p>
        )}

        {!loading && parentComments.length === 0 && (
          <div className="py-12 text-center">
            <div className="mb-3 text-4xl">💬</div>
            <p className="text-sm text-gray-300">
              No comments yet
            </p>
            <p className="mt-1 text-xs text-gray-500">
              Start a conversation with your team.
            </p>
          </div>
        )}

        {parentComments.map((comment) => {
          const replies = comments.filter(
            (item) => item.parent_id === comment.id
          );

          return (
            <div
              key={comment.id}
              className="rounded-xl border border-white/10 bg-[#191927] p-3"
            >
              <div className="mb-2 flex items-center justify-between">
                <span className="rounded-md bg-violet-500/15 px-2 py-1 text-xs capitalize text-violet-300">
                  {comment.user_role}
                </span>

                <span className="text-[10px] text-gray-500">
                  {new Date(comment.created_at).toLocaleString()}
                </span>
              </div>

              <p className="whitespace-pre-wrap break-words text-sm text-gray-200">
                {comment.content}
              </p>

              {comment.mentions?.length > 0 && (
                <p className="mt-2 text-xs text-violet-300">
                  Mentions: {comment.mentions.map((m) => `@${m}`).join(", ")}
                </p>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-3">
                {canComment && (
                  <button
                    onClick={() => {
                      setReplyTo(comment.id);
                      setContent("");
                    }}
                    className="text-xs text-violet-300 hover:text-violet-200"
                  >
                    Reply
                  </button>
                )}

                {canResolve && (
                  <button
                    onClick={() => void toggleResolved(comment)}
                    className="text-xs text-gray-400 hover:text-white"
                  >
                    {comment.resolved ? "Reopen" : "Resolve"}
                  </button>
                )}

                {comment.resolved && (
                  <span className="text-xs text-green-400">
                    ✓ Resolved
                  </span>
                )}
              </div>

              {replies.map((reply) => (
                <div
                  key={reply.id}
                  className="ml-3 mt-3 border-l-2 border-violet-500/40 pl-3"
                >
                  <div className="mb-1 flex items-center gap-2">
                    <span className="text-xs capitalize text-violet-300">
                      {reply.user_role}
                    </span>
                    <span className="text-[10px] text-gray-500">
                      {new Date(reply.created_at).toLocaleString()}
                    </span>
                  </div>

                  <p className="whitespace-pre-wrap break-words text-sm text-gray-300">
                    {reply.content}
                  </p>
                </div>
              ))}
            </div>
          );
        })}
      </div>

      {error && (
        <p className="border-t border-white/10 px-4 py-2 text-xs text-red-400">
          {error}
        </p>
      )}

      {canComment ? (
        <div className="border-t border-white/10 p-4">
          {replyTo && (
            <div className="mb-2 flex items-center justify-between text-xs text-violet-300">
              Replying to comment
              <button
                onClick={() => setReplyTo(null)}
                className="text-gray-400 hover:text-white"
              >
                Cancel
              </button>
            </div>
          )}

          <textarea
            value={content}
            onChange={(event) => setContent(event.target.value)}
            placeholder="Write a comment... Use @name to mention someone"
            rows={3}
            maxLength={5000}
            className="w-full resize-none rounded-xl border border-white/10 bg-[#1b1b2a] p-3 text-sm text-white outline-none placeholder:text-gray-500 focus:border-violet-500"
          />

          <button
            onClick={() => void submitComment()}
            disabled={!content.trim() || sending}
            className="mt-3 w-full rounded-lg bg-violet-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {sending
              ? "Sending..."
              : replyTo
                ? "Send reply"
                : "Post comment"}
          </button>
        </div>
      ) : (
        <div className="border-t border-white/10 p-4 text-center text-xs text-gray-400">
          Viewer access: comments are read-only.
        </div>
      )}
    </aside>
  );
}

// =====================================================
// VERSION HISTORY PANEL
// =====================================================

function VersionHistoryPanel({
  boardId,
  token,
  role,
  onClose,
}: {
  boardId: string;
  token: string;
  role: BoardRole;
  onClose: () => void;
}) {
  const [snapshots, setSnapshots] = useState<BoardSnapshot[]>([]);
  const [label, setLabel] = useState("Manual snapshot");
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const canManage = role === "owner" || role === "editor";

  const loadSnapshots = useCallback(async () => {
    try {
      setAuthToken(token);

      const response = await api.get(
        `/boards/${boardId}/snapshots`
      );

      setSnapshots(response.data.snapshots ?? []);
      setError("");
    } catch (err) {
      console.error("Unable to load version history:", err);
      setError("Unable to load version history.");
    } finally {
      setLoading(false);
    }
  }, [boardId, token]);

  useEffect(() => {
    void loadSnapshots();
  }, [loadSnapshots]);

  const createSnapshot = async () => {
    if (creating) return;

    try {
      setCreating(true);
      setError("");
      setNotice("");
      setAuthToken(token);

      const snapshotLabel = label.trim() || "Manual snapshot";

      await api.post(
        `/boards/${boardId}/snapshots`,
        { label: snapshotLabel }
      );

      setNotice("Snapshot created successfully.");
      setLabel("Manual snapshot");

      await loadSnapshots();
    } catch (err) {
      console.error("Unable to create snapshot:", err);
      setError("Unable to create snapshot. Check your permissions.");
    } finally {
      setCreating(false);
    }
  };

  const restoreSnapshot = async (snapshot: BoardSnapshot) => {
    const confirmed = window.confirm(
      `Restore "${snapshot.label}"?\n\nYour current board will automatically be backed up before restoring.`
    );

    if (!confirmed || restoringId) return;

    try {
      setRestoringId(snapshot.id);
      setError("");
      setNotice("");
      setAuthToken(token);

      await api.post(
        `/boards/${boardId}/snapshots/${snapshot.id}/restore`
      );

      setNotice(
        `Restored "${snapshot.label}" successfully.`
      );

      await loadSnapshots();
    } catch (err) {
      console.error("Unable to restore snapshot:", err);
      setError("Unable to restore this version.");
    } finally {
      setRestoringId(null);
    }
  };

  return (
    <aside className="absolute right-0 top-0 z-[60] flex h-full w-full max-w-[410px] flex-col border-l border-white/10 bg-[#11111d] shadow-2xl">
      <div className="flex items-center justify-between border-b border-white/10 p-5">
        <div>
          <h2 className="text-lg font-semibold text-white">
            Version History
          </h2>
          <p className="mt-1 text-xs text-gray-400">
            Save and restore previous board versions
          </p>
        </div>

        <button
          onClick={onClose}
          className="rounded-lg px-3 py-2 text-gray-400 hover:bg-white/10 hover:text-white"
          aria-label="Close version history"
        >
          ✕
        </button>
      </div>

      {canManage && (
        <div className="border-b border-white/10 p-4">
          <label className="mb-2 block text-xs font-medium text-gray-400">
            Snapshot name
          </label>

          <input
            type="text"
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            maxLength={255}
            placeholder="Enter version name"
            className="w-full rounded-lg border border-white/10 bg-[#1b1b2a] px-3 py-2.5 text-sm text-white outline-none placeholder:text-gray-500 focus:border-violet-500"
          />

          <button
            onClick={() => void createSnapshot()}
            disabled={creating || !label.trim()}
            className="mt-3 w-full rounded-lg bg-violet-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {creating ? "Creating snapshot..." : "+ Save current version"}
          </button>
        </div>
      )}

      {notice && (
        <div className="mx-4 mt-3 rounded-lg border border-green-500/20 bg-green-500/10 p-3 text-xs text-green-300">
          {notice}
        </div>
      )}

      {error && (
        <div className="mx-4 mt-3 rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-xs text-red-300">
          {error}
        </div>
      )}

      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-gray-200">
            Saved versions
          </h3>

          <button
            onClick={() => void loadSnapshots()}
            className="text-xs text-violet-300 hover:text-violet-200"
          >
            Refresh
          </button>
        </div>

        {loading && (
          <p className="py-8 text-center text-sm text-gray-400">
            Loading versions...
          </p>
        )}

        {!loading && snapshots.length === 0 && (
          <div className="py-12 text-center">
            <div className="mb-3 text-4xl">🕘</div>
            <p className="text-sm text-gray-300">
              No saved versions yet
            </p>
            <p className="mt-1 text-xs text-gray-500">
              Save your first version to start tracking changes.
            </p>
          </div>
        )}

        {snapshots.map((snapshot) => (
          <div
            key={snapshot.id}
            className="rounded-xl border border-white/10 bg-[#191927] p-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h4 className="break-words text-sm font-semibold text-white">
                  {snapshot.label || "Untitled snapshot"}
                </h4>

                <p className="mt-2 text-xs text-gray-400">
                  {new Date(snapshot.created_at).toLocaleString()}
                </p>

                <p className="mt-1 text-xs capitalize text-violet-300">
                  Created by: {snapshot.created_by_role}
                </p>
              </div>

              <span className="shrink-0 rounded-md bg-violet-500/15 px-2 py-1 text-[10px] text-violet-300">
                Saved
              </span>
            </div>

            {canManage && (
              <button
                onClick={() => void restoreSnapshot(snapshot)}
                disabled={restoringId !== null}
                className="mt-4 w-full rounded-lg border border-violet-500/30 bg-violet-500/10 px-3 py-2 text-xs font-medium text-violet-300 hover:bg-violet-500/20 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {restoringId === snapshot.id
                  ? "Restoring..."
                  : "Restore this version"}
              </button>
            )}
          </div>
        ))}
      </div>

      {!canManage && (
        <div className="border-t border-white/10 p-4 text-center text-xs text-gray-400">
          Viewer access: version history is read-only.
        </div>
      )}
    </aside>
  );
}

// =====================================================
// NOTIFICATIONS PANEL
// =====================================================

function NotificationsPanel({
  boardId,
  token,
  recipient,
  onClose,
}: {
  boardId: string;
  token: string;
  recipient: string;
  onClose: () => void;
}) {
  const [notifications, setNotifications] = useState<BoardNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [markingId, setMarkingId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const loadNotifications = useCallback(async () => {
    if (!recipient) {
      setError(
        "Account username unavailable. Open this board while signed in."
      );
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      setAuthToken(token);

      const response = await api.get(
        `/boards/${boardId}/notifications?recipient=${encodeURIComponent(
          recipient
        )}&limit=50`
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
        `/boards/${boardId}/notifications/${encodeURIComponent(
          notification.id
        )}/read`,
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
                    {notification.message ||
                      "You were mentioned in a comment."}
                  </p>

                  {notification.commenter && (
                    <p className="mt-2 text-xs text-violet-300">
                      From: {notification.commenter}
                    </p>
                  )}

                  {notification.created_at && (
                    <p className="mt-2 text-[10px] text-gray-500">
                      {new Date(
                        notification.created_at
                      ).toLocaleString()}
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

// =====================================================
// MAIN APP
// =====================================================

export default function App() {
  const [boardSession, setBoardSession] =
    useState<EvalSession | null>(getInitialSession);

  const [boardRole, setBoardRole] =
    useState<BoardRole>(getInitialRole);

  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [showShareDialog, setShowShareDialog] = useState(false);

  const [shareRole, setShareRole] =
    useState<ShareRole>("editor");

  const [showComments, setShowComments] = useState(false);
  const [showVersionHistory, setShowVersionHistory] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);

  const [recipientHandle] = useState<string>(getCurrentUsername);

  const openBoard = async () => {
    try {
      setOpening(true);
      setError("");

      const session = await createSession();

      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(session)
      );

      setBoardSession(session);
      setBoardRole("owner");
    } catch (err) {
      console.error("Unable to open board:", err);
      setError(
        "Unable to connect to the server. Make sure the backend is running."
      );
    } finally {
      setOpening(false);
    }
  };

  const shareBoard = async () => {
    if (!boardSession) return;

    if (boardRole !== "owner") {
      setError("Only the board owner can create an invite link.");
      return;
    }

    try {
      const response = await api.post(
        `/boards/${boardSession.board_id}/share-link`,
        { role: shareRole },
        {
          headers: {
            Authorization: `Bearer ${boardSession.owner_token}`,
          },
        }
      );

      const shareUrl = new URL(window.location.href);
      shareUrl.search = "";
      shareUrl.searchParams.set("board", boardSession.board_id);
      shareUrl.searchParams.set("token", response.data.token);
      shareUrl.searchParams.set("role", shareRole);

      await navigator.clipboard.writeText(shareUrl.toString());
      setCopied(true);
      setError("");
    } catch (err) {
      console.error("Unable to create or copy the invite link:", err);
      setError(
        "Unable to create or copy the invite link. Please try again and check browser clipboard permissions."
      );
    }
  };

  if (boardSession) {
    return (
      <div className="relative h-screen w-screen">
        {showShareDialog && boardRole === "owner" && (
          <div className="absolute inset-0 z-[100] flex items-center justify-center bg-black/70 p-4">
            <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#151522] p-6 text-white shadow-2xl">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-lg font-semibold">Share this board</h2>
                <button
                  onClick={() => {
                    setShowShareDialog(false);
                    setCopied(false);
                    setError("");
                  }}
                  className="rounded-lg px-3 py-1 text-gray-400 hover:bg-white/10 hover:text-white"
                  aria-label="Close share dialog"
                >
                  ✕
                </button>
              </div>

              <p className="mb-4 text-sm text-gray-400">
                Choose what invited collaborators are allowed to do.
              </p>

              <label className="mb-2 block text-sm font-medium text-gray-200">
                Permission
              </label>
              <select
                value={shareRole}
                onChange={(event) => {
                  setShareRole(event.target.value as ShareRole);
                  setCopied(false);
                  setError("");
                }}
                className="mb-4 w-full rounded-lg border border-white/10 bg-[#222233] px-3 py-3 text-sm text-white outline-none"
              >
                <option value="editor">Editor — can edit the board</option>
                <option value="commenter">Commenter — can comment</option>
                <option value="viewer">Viewer — can only view</option>
              </select>

              <button
                onClick={() => void shareBoard()}
                className="w-full rounded-lg bg-violet-600 px-4 py-3 text-sm font-semibold text-white hover:bg-violet-500"
              >
                {copied ? "Invite link copied!" : "Copy invite link"}
              </button>

              {error && (
                <p className="mt-3 text-sm text-red-300">{error}</p>
              )}
              {copied && (
                <p className="mt-3 text-sm text-green-300">
                  Share this link with your collaborator. It grants {shareRole} access.
                </p>
              )}
            </div>
          </div>
        )}

        <button
          onClick={() => {
            setShowComments((value) => !value);
            setShowVersionHistory(false);
            setShowNotifications(false);
          }}
          className="absolute right-5 top-20 z-50 rounded-xl border border-white/10 bg-[#151522] px-4 py-3 text-sm font-medium text-white shadow-lg hover:bg-[#252538]"
        >
          💬 Comments
        </button>

        <button
          onClick={() => {
            setShowVersionHistory((value) => !value);
            setShowComments(false);
            setShowNotifications(false);
          }}
          className="absolute right-5 top-32 z-50 rounded-xl border border-white/10 bg-[#151522] px-4 py-3 text-sm font-medium text-white shadow-lg hover:bg-[#252538]"
        >
          🕘 Version History
        </button>

        <button
          onClick={() => {
            setShowNotifications((value) => !value);
            setShowComments(false);
            setShowVersionHistory(false);
          }}
          className="absolute right-5 top-44 z-50 rounded-xl border border-white/10 bg-[#151522] px-4 py-3 text-sm font-medium text-white shadow-lg hover:bg-[#252538]"
        >
          🔔 Notifications
        </button>

        {error && (
          <div className="absolute right-5 top-56 z-50 rounded-lg bg-red-500/20 px-4 py-2 text-sm text-red-300">
            {error}
          </div>
        )}

        <BoardCanvas
          boardId={boardSession.board_id}
          token={boardSession.owner_token}
          role={boardRole}
          onShare={() => {
            setShowShareDialog(true);
            setCopied(false);
            setError("");
          }}
        />

        {showComments && (
          <CommentsPanel
            boardId={boardSession.board_id}
            token={boardSession.owner_token}
            role={boardRole}
            onClose={() => setShowComments(false)}
          />
        )}

        {showVersionHistory && (
          <VersionHistoryPanel
            boardId={boardSession.board_id}
            token={boardSession.owner_token}
            role={boardRole}
            onClose={() => setShowVersionHistory(false)}
          />
        )}

        {showNotifications && (
          <NotificationsPanel
            boardId={boardSession.board_id}
            token={boardSession.owner_token}
            recipient={recipientHandle}
            onClose={() => setShowNotifications(false)}
          />
        )}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#09090f] p-8 text-white">
      <header className="mb-12 flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold">Mirro</h1>
          <p className="mt-2 text-gray-400">
            Think together. Build together.
          </p>
        </div>

        <button
          onClick={() => void openBoard()}
          disabled={opening}
          className="rounded-xl bg-violet-600 px-5 py-3 font-medium hover:bg-violet-500 disabled:opacity-50"
        >
          {opening ? "Creating board..." : "+ Create new board"}
        </button>
      </header>

      <main>
        <h2 className="mb-5 text-xl font-semibold">
          Your workspace
        </h2>

        <div
          onClick={() => void openBoard()}
          className="max-w-sm cursor-pointer rounded-2xl border border-white/10 bg-[#151522] p-6 transition hover:border-violet-500/60"
        >
          <div className="mb-5 flex h-36 items-center justify-center rounded-xl bg-violet-500/10 text-5xl">
            ✨
          </div>

          <h3 className="font-semibold">Product Brainstorming</h3>
          <p className="mt-2 text-sm text-gray-400">
            Open your collaborative whiteboard
          </p>
        </div>

        {error && (
          <p className="mt-5 text-sm text-red-400">{error}</p>
        )}
      </main>
    </div>
  );
}
