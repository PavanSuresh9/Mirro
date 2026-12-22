import { pool } from "../config/db.js";
import { randomUUID } from "crypto";

export async function createBoard(
  workspaceId?: string | null,
  createdBy?: string | null
) {
  const id = randomUUID();

  await pool.query(
    `INSERT INTO boards
      (id, name, workspace_id, created_by)
     VALUES ($1, $2, $3, $4)`,
    [
      id,
      "Untitled Board",
      workspaceId ?? null,
      createdBy ?? null,
    ]
  );

  return id;
}

export async function getBoardObjects(boardId: string) {
  const result = await pool.query(
    `SELECT *
     FROM board_objects
     WHERE board_id = $1
     ORDER BY created_at`,
    [boardId]
  );

  return result.rows;
}

export async function createBoardObject(
  boardId: string,
  data: {
    type: string;
    x: number;
    y: number;
    w: number;
    h: number;
    text?: string;
  }
) {
  const id = randomUUID();

  const result = await pool.query(
    `INSERT INTO board_objects
     (id, board_id, type, x, y, w, h, text)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING *`,
    [
      id,
      boardId,
      data.type,
      data.x,
      data.y,
      data.w,
      data.h,
      data.text ?? "",
    ]
  );

  return result.rows[0];
}

// =====================================================
// CREATE BOARD INSIDE A WORKSPACE
// =====================================================

export async function createWorkspaceBoard(
  workspaceId: string,
  userId: string,
  name: string
) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const membership = await client.query(
      `SELECT role
       FROM workspace_members
       WHERE workspace_id = $1
         AND user_id = $2`,
      [workspaceId, userId]
    );

    if (membership.rows.length === 0) {
      await client.query("ROLLBACK");
      return null;
    }

    const boardId = randomUUID();

    const result = await client.query(
      `INSERT INTO boards
        (id, name, workspace_id, created_by)
       VALUES ($1, $2, $3, $4)
       RETURNING id, name, workspace_id, created_by,
                 created_at, updated_at`,
      [boardId, name.trim(), workspaceId, userId]
    );

    await client.query("COMMIT");

    return {
      ...result.rows[0],
      member_role: membership.rows[0].role,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

// =====================================================
// GET BOARDS INSIDE A WORKSPACE
// =====================================================

export async function getWorkspaceBoards(
  workspaceId: string,
  userId: string
) {
  const membership = await pool.query(
    `SELECT role
     FROM workspace_members
     WHERE workspace_id = $1
       AND user_id = $2`,
    [workspaceId, userId]
  );

  if (membership.rows.length === 0) {
    return null;
  }

  const result = await pool.query(
    `SELECT
       id,
       name,
       workspace_id,
       created_by,
       created_at,
       updated_at
     FROM boards
     WHERE workspace_id = $1
     ORDER BY updated_at DESC NULLS LAST`,
    [workspaceId]
  );

  return result.rows;
}