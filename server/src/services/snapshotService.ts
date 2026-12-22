import { randomUUID } from "crypto";
import * as Y from "yjs";
import { pool } from "../config/db.js";

export async function createBoardSnapshot(
  boardId: string,
  createdByRole: string,
  label: string,
  doc: Y.Doc
) {
  const id = randomUUID();

  // Capture the current Yjs document state.
  const snapshotData = Y.encodeStateAsUpdate(doc);

  const result = await pool.query(
    `INSERT INTO board_snapshots
      (id, board_id, snapshot_data, label, created_by_role)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, board_id, label, created_by_role, created_at`,
    [
      id,
      boardId,
      Buffer.from(snapshotData),
      label,
      createdByRole,
    ]
  );

  return result.rows[0];
}

export async function getBoardSnapshots(boardId: string) {
  const result = await pool.query(
    `SELECT id, board_id, label, created_by_role, created_at
     FROM board_snapshots
     WHERE board_id = $1
     ORDER BY created_at DESC`,
    [boardId]
  );

  return result.rows;
}

export async function restoreBoardSnapshot(
  boardId: string,
  snapshotId: string,
  currentDoc: Y.Doc
) {
  const result = await pool.query(
    `SELECT snapshot_data
     FROM board_snapshots
     WHERE id = $1 AND board_id = $2`,
    [snapshotId, boardId]
  );

  if (result.rows.length === 0) {
    return null;
  }

  // Load the saved snapshot into a temporary Yjs document.
  const snapshotDoc = new Y.Doc();

  try {
    Y.applyUpdate(
      snapshotDoc,
      new Uint8Array(result.rows[0].snapshot_data)
    );

    const savedObjects =
      snapshotDoc.getMap<Record<string, unknown>>("objects");

    const currentObjects =
      currentDoc.getMap<Record<string, unknown>>("objects");

    // Replace the current board state with the saved state.
    // This creates a normal Yjs update, so collaborators
    // receive the restored board and persistence saves it.
    currentDoc.transact(() => {
      currentObjects.clear();

      savedObjects.forEach((object, id) => {
        currentObjects.set(id, object);
      });
    });

    return {
      restored: true,
      objectCount: savedObjects.size,
    };
  } finally {
    snapshotDoc.destroy();
  }
}