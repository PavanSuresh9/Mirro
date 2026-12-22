import { pool } from "../config/db.js";
import { randomUUID } from "crypto";

export interface CreateCommentData {
  content: string;
  parentId?: string | null;
  mentions?: string[];
}

function normalizeRecipient(value: string): string {
  return value.trim().replace(/^@+/, "").toLowerCase();
}

export async function createComment(
  boardId: string,
  userRole: string,
  data: CreateCommentData
) {
  const client = await pool.connect();
  const id = randomUUID();

  try {
    await client.query("BEGIN");

    const result = await client.query(
      `INSERT INTO board_comments
        (id, board_id, parent_id, user_role, content, mentions)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [
        id,
        boardId,
        data.parentId ?? null,
        userRole,
        data.content,
        JSON.stringify(data.mentions ?? []),
      ]
    );

    const recipients = Array.from(
      new Set(
        (data.mentions ?? [])
          .map(normalizeRecipient)
          .filter((recipient) => recipient.length > 0)
      )
    );

    const excerpt = data.content.replace(/\s+/g, " ").trim().slice(0, 180);
    const message = `${userRole} mentioned you in a comment: ${excerpt}`;

    for (const recipient of recipients) {
      await client.query(
        `INSERT INTO board_notifications
          (id, board_id, comment_id, recipient, actor_role, message)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [randomUUID(), boardId, id, recipient, userRole, message]
      );
    }

    await client.query("COMMIT");
    return result.rows[0];
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function getBoardComments(boardId: string) {
  const result = await pool.query(
    `SELECT *
     FROM board_comments
     WHERE board_id = $1
     ORDER BY created_at ASC`,
    [boardId]
  );

  return result.rows;
}

export async function resolveComment(
  boardId: string,
  commentId: string,
  resolved: boolean
) {
  const result = await pool.query(
    `UPDATE board_comments
     SET resolved = $1, updated_at = CURRENT_TIMESTAMP
     WHERE id = $2 AND board_id = $3
     RETURNING *`,
    [resolved, commentId, boardId]
  );

  return result.rows[0] ?? null;
}

export async function getBoardNotifications(
  boardId: string,
  recipient: string,
  limit = 50
) {
  const normalizedRecipient = normalizeRecipient(recipient);
  const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 100);

  const [notificationsResult, unreadResult] = await Promise.all([
    pool.query(
      `SELECT id, board_id, comment_id, recipient, actor_role,
              message, is_read, created_at
       FROM board_notifications
       WHERE board_id = $1 AND recipient = $2
       ORDER BY created_at DESC
       LIMIT $3`,
      [boardId, normalizedRecipient, safeLimit]
    ),
    pool.query(
      `SELECT COUNT(*)::int AS unread_count
       FROM board_notifications
       WHERE board_id = $1
         AND recipient = $2
         AND is_read = FALSE`,
      [boardId, normalizedRecipient]
    ),
  ]);

  return {
    notifications: notificationsResult.rows,
    unreadCount: unreadResult.rows[0]?.unread_count ?? 0,
  };
}

export async function markBoardNotificationRead(
  boardId: string,
  notificationId: string,
  recipient: string
) {
  const normalizedRecipient = normalizeRecipient(recipient);

  const result = await pool.query(
    `UPDATE board_notifications
     SET is_read = TRUE
     WHERE id = $1
       AND board_id = $2
       AND recipient = $3
     RETURNING id, board_id, comment_id, recipient, actor_role,
               message, is_read, created_at`,
    [notificationId, boardId, normalizedRecipient]
  );

  return result.rows[0] ?? null;
}