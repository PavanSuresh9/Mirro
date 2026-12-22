
import * as Y from "yjs";
import { pool } from "../config/db.js";

const loading = new Map<string, Promise<void>>();
const saveQueues = new Map<string, Promise<void>>();

async function saveUpdate(
  boardId: string,
  update: Uint8Array
): Promise<void> {
  const previous = saveQueues.get(boardId) ?? Promise.resolve();

  const next = previous
    .catch(() => undefined)
    .then(async () => {
      await pool.query(
        `INSERT INTO board_updates (board_id, update_data)
         VALUES ($1, $2)`,
        [boardId, Buffer.from(update)]
      );

      console.log(`Yjs update saved: ${boardId}`);
    });

  saveQueues.set(boardId, next);
  await next;
}

async function bindState(
  boardId: string,
  doc: Y.Doc
): Promise<void> {
  const task = (async () => {
    const result = await pool.query(
      `SELECT update_data
       FROM board_updates
       WHERE board_id = $1
       ORDER BY id`,
      [boardId]
    );

    for (const row of result.rows) {
      Y.applyUpdate(doc, new Uint8Array(row.update_data));
    }

    doc.on("update", (update: Uint8Array) => {
      void saveUpdate(boardId, update).catch((error) => {
        console.error("Yjs persistence error:", error);
      });
    });

    console.log(
      `Yjs document loaded: ${boardId}. Updates: ${result.rows.length}. Objects: ${doc.getMap("objects").size}`
    );
  })();

  loading.set(boardId, task);

  try {
    await task;
  } catch (error) {
    loading.delete(boardId);
    throw error;
  }
}

export async function waitForBoardState(
  boardId: string
): Promise<void> {
  const task = loading.get(boardId);

  if (task) {
    await task;
  }
}

export const yjsPersistence = {
  bindState,

  writeState: async (boardId: string, doc: Y.Doc) => {
    await saveQueues.get(boardId);

    const fullState = Y.encodeStateAsUpdate(doc);

    await saveUpdate(boardId, fullState);

    console.log(`Yjs full state saved: ${boardId}`);

    // Allow the next connection to load a fresh document.
    loading.delete(boardId);
  },
};
