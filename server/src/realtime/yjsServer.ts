
import type { Server } from "http";
import type { IncomingMessage } from "http";
import type { Duplex } from "node:stream";

import {
  WebSocketServer,
  type WebSocket,
} from "ws";

import jwt from "jsonwebtoken";

import {
  setupWSConnection,
  setPersistence,
  getYDoc,
} from "y-websocket/bin/utils";

import { pool } from "../config/db.js";
import { JWT_SECRET } from "../config/env.js";

import {
  yjsPersistence,
  waitForBoardState,
} from "./yjsPersistence.js";

type Role = "owner" | "editor" | "commenter" | "viewer";

type TokenPayload = {
  boardId: string;
  role: Role;
  userId?: string;
};

// Yjs protocol message types.
const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;

// Yjs synchronization message types.
const SYNC_STEP_1 = 0;

function readVarUint(data: Uint8Array, offset: number) {
  let value = 0;
  let multiplier = 1;
  let position = offset;

  while (position < data.length) {
    const byte = data[position++];
    value += (byte & 0x7f) * multiplier;

    if ((byte & 0x80) === 0) {
      return {
        value,
        nextOffset: position,
      };
    }

    multiplier *= 128;

    if (multiplier > Number.MAX_SAFE_INTEGER) {
      throw new Error("Invalid Yjs message");
    }
  }

  throw new Error("Incomplete Yjs message");
}

// =====================================================
// READ-ONLY CONNECTION PROTECTION
// =====================================================

function canReadOnlyUserSend(message: unknown): boolean {
  let data: Uint8Array;

  if (message instanceof ArrayBuffer) {
    data = new Uint8Array(message);
  } else if (ArrayBuffer.isView(message)) {
    data = new Uint8Array(
      message.buffer,
      message.byteOffset,
      message.byteLength
    );
  } else if (Array.isArray(message) && message.length > 0) {
    const first = message[0];

    if (!(first instanceof Uint8Array)) {
      return false;
    }

    data = first;
  } else {
    return false;
  }

  try {
    const outer = readVarUint(data, 0);

    // Allow awareness messages for live cursors.
    if (outer.value === MESSAGE_AWARENESS) {
      return true;
    }

    if (outer.value !== MESSAGE_SYNC) {
      return false;
    }

    const inner = readVarUint(data, outer.nextOffset);

    // Only permit requests for the server's document state.
    return inner.value === SYNC_STEP_1;
  } catch {
    return false;
  }
}

function protectReadOnlyConnection(ws: WebSocket) {
  const originalEmit = ws.emit.bind(ws);

  ws.emit = ((event: string | symbol, ...args: unknown[]) => {
    if (event === "message") {
      const message = args[0];

      if (!canReadOnlyUserSend(message)) {
        console.warn(
          "Blocked document modification from read-only user"
        );

        return false;
      }
    }

    return originalEmit(event as never, ...(args as never[]));
  }) as typeof ws.emit;
}

// =====================================================
// WORKSPACE MEMBERSHIP VALIDATION
// =====================================================

async function authorizeUserBoardAccess(
  boardId: string,
  userId: string,
  role: Role
): Promise<boolean> {
  const result = await pool.query(
    `SELECT wm.role AS workspace_role
     FROM boards b
     INNER JOIN workspace_members wm
       ON wm.workspace_id = b.workspace_id
     WHERE b.id = $1
       AND wm.user_id = $2`,
    [boardId, userId]
  );

  if (result.rows.length === 0) {
    return false;
  }

  const workspaceRole = result.rows[0].workspace_role;

  // Only workspace owners may use owner-level tokens.
  if (role === "owner" && workspaceRole !== "owner") {
    return false;
  }

  return true;
}

// =====================================================
// WEBSOCKET UPGRADE REJECTION
// =====================================================

function rejectUpgrade(
  socket: Duplex,
  status: number,
  message: string
) {
  if (socket.destroyed) {
    return;
  }

  const statusText =
    status === 401
      ? "Unauthorized"
      : status === 403
        ? "Forbidden"
        : "Service Unavailable";

  socket.write(
    `HTTP/1.1 ${status} ${statusText}\r\n` +
      "Connection: close\r\n" +
      "Content-Type: text/plain\r\n" +
      `Content-Length: ${Buffer.byteLength(message)}\r\n` +
      "\r\n" +
      message
  );

  socket.destroy();
}

// =====================================================
// YJS WEBSOCKET SERVER
// =====================================================

export function setupYjsServer(server: Server) {
  const wss = new WebSocketServer({
    noServer: true,
  });

  setPersistence(yjsPersistence);

  server.on("upgrade", (request, socket, head) => {
    void (async () => {
      const url = new URL(
        request.url || "/",
        `http://${request.headers.host}`
      );

      const prefix = "/collaboration/";

      if (!url.pathname.startsWith(prefix)) {
        socket.destroy();
        return;
      }

      const boardId = url.pathname.slice(prefix.length);
      const token = url.searchParams.get("token");

      if (!boardId || boardId.includes("/") || !token) {
        rejectUpgrade(
          socket,
          401,
          "Missing board ID or authentication token"
        );

        return;
      }

      let user: TokenPayload;

      try {
        const decoded = jwt.verify(
          token,
          JWT_SECRET
        ) as TokenPayload;

        if (
          !decoded.boardId ||
          !["owner", "editor", "commenter", "viewer"].includes(
            decoded.role
          ) ||
          (decoded.userId !== undefined &&
            typeof decoded.userId !== "string")
        ) {
          rejectUpgrade(
            socket,
            401,
            "Invalid token payload"
          );

          return;
        }

        user = decoded;
      } catch {
        rejectUpgrade(
          socket,
          401,
          "Invalid or expired token"
        );

        return;
      }

      if (user.boardId !== boardId) {
        rejectUpgrade(
          socket,
          403,
          "Board access denied"
        );

        return;
      }

      // Account-linked board tokens must belong to an
      // active member of the board's workspace.
      // Legacy evaluation tokens have no userId.
      if (user.userId) {
        try {
          const authorized = await authorizeUserBoardAccess(
            boardId,
            user.userId,
            user.role
          );

          if (!authorized) {
            console.warn(
              `Blocked Yjs access: user ${user.userId} is not authorized for board ${boardId}`
            );

            rejectUpgrade(
              socket,
              403,
              "You are not authorized to access this board"
            );

            return;
          }
        } catch (error) {
          console.error(
            "Workspace membership validation failed:",
            error
          );

          rejectUpgrade(
            socket,
            503,
            "Could not verify workspace membership"
          );

          return;
        }
      }

      if (socket.destroyed) {
        return;
      }

      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit(
          "connection",
          ws,
          request,
          boardId,
          user.role
        );
      });
    })().catch((error) => {
      console.error("WebSocket upgrade error:", error);

      if (!socket.destroyed) {
        rejectUpgrade(
          socket,
          503,
          "Could not initialize collaboration connection"
        );
      }
    });
  });

  // =====================================================
  // YJS CONNECTION HANDLING
  // =====================================================

  wss.on(
    "connection",
    async (
      ws: WebSocket,
      request: IncomingMessage,
      boardId: string,
      role: Role
    ) => {
      try {
        getYDoc(boardId, true);

        await waitForBoardState(boardId);

        if (role === "viewer" || role === "commenter") {
          protectReadOnlyConnection(ws);
        }

        console.log(
          `Yjs connected: ${boardId} | Role: ${role}`
        );

        setupWSConnection(ws, request, {
          docName: boardId,
          gc: true,
        });
      } catch (error) {
        console.error(
          "Yjs connection initialization failed:",
          error
        );

        ws.close();
      }
    }
  );

  console.log("Mirro Yjs WebSocket service initialized");
}
