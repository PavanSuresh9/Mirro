import { createServer } from "http";
import { randomUUID } from "crypto";
import { setupYjsServer } from "./realtime/yjsServer.js";
import { getYDoc } from "y-websocket/bin/utils";
import { waitForBoardState } from "./realtime/yjsPersistence.js";

import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import dotenv from "dotenv";
import jwt from "jsonwebtoken";

import { pool } from "./config/db.js";
import { JWT_SECRET, CLIENT_URL } from "./config/env.js";
import { initializeDatabase } from "./config/initDb.js";
import { createBoard } from "./services/boardService.js";
import authRouter from "./routes/authRoutes.js";

import {
  createComment,
  getBoardComments,
  resolveComment,
  getBoardNotifications,
  markBoardNotificationRead,
} from "./services/commentService.js";

import {
  createBoardSnapshot,
  getBoardSnapshots,
  restoreBoardSnapshot,
} from "./services/snapshotService.js";

import {
  clusterStickyNotes,
  generateDiagram,
  summarizeBoard,
} from "./services/aiService.js";

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;
const allowedClientOrigins = CLIENT_URL
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(
  cors({
    origin(origin, callback) {
      // Non-browser clients (health checks, command-line tools) have no Origin.
      if (!origin) return callback(null, true);

      // Keep local development permissive; production must list the frontend URL.
      if (process.env.NODE_ENV !== "production") {
        return callback(null, true);
      }

      if (allowedClientOrigins.includes(origin)) {
        return callback(null, true);
      }

      return callback(new Error("Origin is not allowed by CORS"));
    },
  })
);
app.use(express.json({ limit: "1mb" }));
app.use("/api", authRouter);

type Role = "owner" | "editor" | "commenter" | "viewer";

type TokenPayload = {
  boardId: string;
  role: Role;
  userId?: string;
};

type ObjectType =
  | "sticky"
  | "rect"
  | "ellipse"
  | "text"
  | "connector"
  | "frame";

type BoardObject = {
  id: string;
  type: ObjectType;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  fill?: string;
};

const allowedObjectTypes: ObjectType[] = [
  "sticky",
  "rect",
  "ellipse",
  "text",
  "connector",
  "frame",
];

function getObjectFill(type: ObjectType): string {
  if (type === "sticky") return "#fde68a";
  if (type === "frame") return "#27273a";
  return "#93c5fd";
}

function createToken(boardId: string, role: Role) {
  return jwt.sign({ boardId, role }, JWT_SECRET, {
    expiresIn: "7d",
  });
}

// =====================================================
// AUTHENTICATION AND PERMISSIONS
// =====================================================

async function authenticate(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const authorization = req.headers.authorization;

  if (!authorization?.startsWith("Bearer ")) {
    return res.status(401).json({
      error: "Missing authorization token",
    });
  }

  const token = authorization.split(" ")[1];

  let decoded: TokenPayload;

  // 1. Verify the JWT.
  try {
    decoded = jwt.verify(
      token,
      JWT_SECRET
    ) as TokenPayload;
  } catch {
    return res.status(401).json({
      error: "Invalid or expired token",
    });
  }

  // 2. Validate the board token payload.
  if (
    !decoded.boardId ||
    !["owner", "editor", "commenter", "viewer"].includes(
      decoded.role
    ) ||
    (
      decoded.userId !== undefined &&
      (
        typeof decoded.userId !== "string" ||
        decoded.userId.length === 0
      )
    )
  ) {
    return res.status(401).json({
      error: "Invalid token payload",
    });
  }

  // 3. Legacy evaluation tokens have no userId.
  // Preserve their existing evaluation API access.
  if (decoded.userId) {
    try {
      const membership = await pool.query(
        `SELECT wm.role AS workspace_role
         FROM boards b
         INNER JOIN workspace_members wm
           ON wm.workspace_id = b.workspace_id
         WHERE b.id = $1
           AND wm.user_id = $2`,
        [decoded.boardId, decoded.userId]
      );

      // The user must belong to the board's workspace.
      if (membership.rows.length === 0) {
        return res.status(403).json({
          error: "You are not a member of this board's workspace",
        });
      }

      const workspaceRole =
        membership.rows[0].workspace_role;

      // Only workspace owners can use owner-level tokens.
      if (
        decoded.role === "owner" &&
        workspaceRole !== "owner"
      ) {
        return res.status(403).json({
          error: "Owner permission required",
        });
      }
    } catch (error) {
      console.error(
        "Workspace membership validation failed:",
        error
      );

      return res.status(503).json({
        error: "Unable to verify workspace membership",
      });
    }
  }

  // 4. Attach authenticated user to the request.
  (
    req as Request & { user?: TokenPayload }
  ).user = decoded;

  next();
}
function requireRole(...roles: Role[]) {
  return (
    req: Request,
    res: Response,
    next: NextFunction
  ) => {
    const user = (
      req as Request & { user?: TokenPayload }
    ).user;

    if (!user || !roles.includes(user.role)) {
      return res.status(403).json({
        error: "Permission denied",
      });
    }

    next();
  };
}

function getUser(req: Request): TokenPayload {
  return (
    req as Request & { user: TokenPayload }
  ).user;
}

function checkBoardAccess(
  req: Request,
  res: Response
): boolean {
  const user = getUser(req);
  const boardId = String(req.params.boardId);

  if (user.boardId !== boardId) {
    res.status(403).json({
      error: "Access denied",
    });

    return false;
  }

  return true;
}

// =====================================================
// CREATE ROLE-SCOPED BOARD INVITE LINK
// =====================================================

app.post(
  "/api/boards/:boardId/share-link",
  authenticate,
  requireRole("owner"),
  (req, res) => {
    if (!checkBoardAccess(req, res)) return;

    const role = req.body?.role;
    if (!["editor", "commenter", "viewer"].includes(role)) {
      return res.status(400).json({
        error: "Choose editor, commenter, or viewer access",
      });
    }

    const boardId = String(req.params.boardId);
    return res.status(201).json({
      token: createToken(boardId, role as Role),
      role,
    });
  }
);

// =====================================================
// YJS DOCUMENT ACCESS
// =====================================================

async function getBoardDocument(boardId: string) {
  const doc = getYDoc(boardId, true);

  await waitForBoardState(boardId);

  return doc;
}

async function getBoardObjectMap(boardId: string) {
  const doc = await getBoardDocument(boardId);

  return {
    doc,
    objectsMap: doc.getMap<BoardObject>("objects"),
  };
}

// =====================================================
// HEALTH AND EVALUATION SESSION
// =====================================================

app.get("/api/health", (_req, res) => {
  res.json({
    status: "success",
    message: "Mirro API is running",
  });
});

app.post("/api/eval/session", async (_req, res) => {
  try {
    const boardId = await createBoard();

    res.status(201).json({
      board_id: boardId,
      owner_token: createToken(boardId, "owner"),
      editor_token: createToken(boardId, "editor"),
      commenter_token: createToken(boardId, "commenter"),
      viewer_token: createToken(boardId, "viewer"),
    });
  } catch (error) {
    console.error(error);

    res.status(500).json({
      error: "Could not create board",
    });
  }
});

// =====================================================
// BOARD OBJECTS
// =====================================================

app.get(
  "/api/boards/:boardId/objects",
  authenticate,
  async (req, res) => {
    try {
      if (!checkBoardAccess(req, res)) return;

      const boardId = String(req.params.boardId);

      const { objectsMap } =
        await getBoardObjectMap(boardId);

      const objects = Array.from(
        objectsMap.entries()
      ).map(([id, object]) => ({
        ...object,
        id,
        text: object.text ?? "",
      }));

      res.json({ objects });
    } catch (error) {
      console.error(error);

      res.status(500).json({
        error: "Could not retrieve objects",
      });
    }
  }
);

app.post(
  "/api/boards/:boardId/objects",
  authenticate,
  requireRole("owner", "editor"),
  async (req, res) => {
    try {
      if (!checkBoardAccess(req, res)) return;

      const boardId = String(req.params.boardId);

      const { type, x, y, w, h, text } = req.body;

      if (!allowedObjectTypes.includes(type)) {
        return res.status(400).json({
          error: "Invalid object type",
        });
      }

      if (
        typeof x !== "number" ||
        !Number.isFinite(x) ||
        typeof y !== "number" ||
        !Number.isFinite(y) ||
        typeof w !== "number" ||
        !Number.isFinite(w) ||
        w <= 0 ||
        typeof h !== "number" ||
        !Number.isFinite(h) ||
        h <= 0
      ) {
        return res.status(400).json({
          error: "Invalid object dimensions",
        });
      }

      if (
        text !== undefined &&
        typeof text !== "string"
      ) {
        return res.status(400).json({
          error: "Invalid object text",
        });
      }

      const { doc, objectsMap } =
        await getBoardObjectMap(boardId);

      const newObject: BoardObject = {
        id: randomUUID(),
        type,
        x,
        y,
        w,
        h,
        text: text ?? "",
        fill: getObjectFill(type),
      };

      doc.transact(() => {
        objectsMap.set(newObject.id, newObject);
      });

      res.status(201).json(newObject);
    } catch (error) {
      console.error(error);

      res.status(500).json({
        error: "Could not create object",
      });
    }
  }
);

app.patch(
  "/api/boards/:boardId/objects/:objectId",
  authenticate,
  requireRole("owner", "editor"),
  async (req, res) => {
    try {
      if (!checkBoardAccess(req, res)) return;

      const boardId = String(req.params.boardId);
      const objectId = String(req.params.objectId);

      const { doc, objectsMap } =
        await getBoardObjectMap(boardId);

      const existingObject = objectsMap.get(objectId);

      if (!existingObject) {
        return res.status(404).json({
          error: "Object not found",
        });
      }

      const updates: Partial<BoardObject> = {};

      const { type, x, y, w, h, text } = req.body;

      if (type !== undefined) {
        if (!allowedObjectTypes.includes(type)) {
          return res.status(400).json({
            error: "Invalid object type",
          });
        }

        updates.type = type;
      }

      const numericFields = { x, y, w, h };

      for (const [field, value] of Object.entries(
        numericFields
      )) {
        if (value !== undefined) {
          if (
            typeof value !== "number" ||
            !Number.isFinite(value)
          ) {
            return res.status(400).json({
              error: `Invalid ${field} value`,
            });
          }

          if (
            (field === "w" || field === "h") &&
            value <= 0
          ) {
            return res.status(400).json({
              error: `${field} must be greater than zero`,
            });
          }

          (updates as Record<string, unknown>)[field] =
            value;
        }
      }

      if (text !== undefined) {
        if (typeof text !== "string") {
          return res.status(400).json({
            error: "Invalid object text",
          });
        }

        updates.text = text;
      }

      if (Object.keys(updates).length === 0) {
        return res.status(400).json({
          error: "No valid fields to update",
        });
      }

      const updatedObject: BoardObject = {
        ...existingObject,
        ...updates,
      };

      if (updates.type) {
        updatedObject.fill = getObjectFill(
          updatedObject.type
        );
      }

      doc.transact(() => {
        objectsMap.set(objectId, updatedObject);
      });

      res.json(updatedObject);
    } catch (error) {
      console.error(error);

      res.status(500).json({
        error: "Could not update object",
      });
    }
  }
);

// =====================================================
// SNAPSHOTS AND VERSION HISTORY
// =====================================================

app.post(
  "/api/boards/:boardId/snapshots",
  authenticate,
  requireRole("owner", "editor"),
  async (req, res) => {
    try {
      if (!checkBoardAccess(req, res)) return;

      const boardId = String(req.params.boardId);
      const user = getUser(req);

      const label =
        typeof req.body.label === "string" &&
        req.body.label.trim().length > 0
          ? req.body.label.trim()
          : "Manual snapshot";

      if (label.length > 255) {
        return res.status(400).json({
          error: "Snapshot label cannot exceed 255 characters",
        });
      }

      const doc = await getBoardDocument(boardId);

      const snapshot = await createBoardSnapshot(
        boardId,
        user.role,
        label,
        doc
      );

      res.status(201).json({
        message: "Snapshot created successfully",
        snapshot,
      });
    } catch (error) {
      console.error(error);

      res.status(500).json({
        error: "Could not create snapshot",
      });
    }
  }
);

app.get(
  "/api/boards/:boardId/snapshots",
  authenticate,
  async (req, res) => {
    try {
      if (!checkBoardAccess(req, res)) return;

      const snapshots = await getBoardSnapshots(
        String(req.params.boardId)
      );

      res.json({ snapshots });
    } catch (error) {
      console.error(error);

      res.status(500).json({
        error: "Could not retrieve snapshots",
      });
    }
  }
);

app.post(
  "/api/boards/:boardId/snapshots/:snapshotId/restore",
  authenticate,
  requireRole("owner", "editor"),
  async (req, res) => {
    try {
      if (!checkBoardAccess(req, res)) return;

      const boardId = String(req.params.boardId);
      const snapshotId = String(req.params.snapshotId);
      const user = getUser(req);

      const doc = await getBoardDocument(boardId);

      await createBoardSnapshot(
        boardId,
        user.role,
        "Automatic backup before restore",
        doc
      );

      const restoreResult = await restoreBoardSnapshot(
        boardId,
        snapshotId,
        doc
      );

      if (!restoreResult) {
        return res.status(404).json({
          error: "Snapshot not found",
        });
      }

      res.json({
        message: "Snapshot restored successfully",
        restored: true,
        object_count: restoreResult.objectCount,
      });
    } catch (error) {
      console.error(error);

      res.status(500).json({
        error: "Could not restore snapshot",
      });
    }
  }
);

// =====================================================
// AI FACILITATOR
// =====================================================

// 1. CLUSTER SELECTED STICKY NOTES

app.post(
  "/api/boards/:boardId/ai/cluster",
  authenticate,
  requireRole("owner", "editor"),
  async (req, res) => {
    try {
      if (!checkBoardAccess(req, res)) return;

      const { objectIds } = req.body;

      if (
        !Array.isArray(objectIds) ||
        objectIds.length < 2 ||
        objectIds.length > 100 ||
        !objectIds.every(
          (id: unknown) => typeof id === "string"
        ) ||
        new Set(objectIds).size !== objectIds.length
      ) {
        return res.status(400).json({
          error: "Provide between 2 and 100 unique sticky note IDs",
        });
      }

      const { objectsMap } = await getBoardObjectMap(
        String(req.params.boardId)
      );

      const selectedStickies = objectIds.map(
        (id: string) => objectsMap.get(id)
      );

      if (
        selectedStickies.some(
          (object) =>
            !object ||
            object.type !== "sticky" ||
            typeof object.text !== "string"
        )
      ) {
        return res.status(400).json({
          error: "All selected IDs must belong to existing sticky notes",
        });
      }

      const result = await clusterStickyNotes(
        selectedStickies.map((object, index) => ({
          id: objectIds[index],
          text: object!.text,
        }))
      );

      res.json({
        message: "Sticky note clusters generated",
        ...result,
      });
    } catch (error) {
      console.error("AI clustering error:", error);

      res.status(500).json({
        error: "Unable to cluster sticky notes",
      });
    }
  }
);

// 2. TEXT TO DIAGRAM

app.post(
  "/api/boards/:boardId/ai/diagram",
  authenticate,
  requireRole("owner", "editor"),
  async (req, res) => {
    try {
      if (!checkBoardAccess(req, res)) return;

      const { description } = req.body;

      if (
        typeof description !== "string" ||
        description.trim().length < 10 ||
        description.length > 3000
      ) {
        return res.status(400).json({
          error: "Description must contain between 10 and 3000 characters",
        });
      }

      const diagram = await generateDiagram(description);

      res.json({
        message: "Diagram generated successfully",
        diagram,
      });
    } catch (error) {
      console.error("AI diagram error:", error);

      res.status(500).json({
        error: "Unable to generate diagram",
      });
    }
  }
);

// 3. BOARD SUMMARY AND ACTION ITEMS

app.post(
  "/api/boards/:boardId/ai/summary",
  authenticate,
  requireRole("owner", "editor"),
  async (req, res) => {
    try {
      if (!checkBoardAccess(req, res)) return;

      const { objectsMap } = await getBoardObjectMap(
        String(req.params.boardId)
      );

      const stickies = Array.from(
        objectsMap.entries()
      )
        .filter(
          ([, object]) =>
            object.type === "sticky" &&
            typeof object.text === "string" &&
            object.text.trim().length > 0
        )
        .map(([id, object]) => ({
          id,
          text: object.text,
        }));

      if (stickies.length === 0) {
        return res.status(400).json({
          error: "Add some sticky notes before summarizing the board",
        });
      }

      if (stickies.length > 100) {
        return res.status(400).json({
          error: "Board summary currently supports up to 100 sticky notes",
        });
      }

      const result = await summarizeBoard(stickies);

      res.json({
        message: "Board summary generated successfully",
        ...result,
      });
    } catch (error) {
      console.error("AI summary error:", error);

      res.status(500).json({
        error: "Unable to summarize board",
      });
    }
  }
);

// =====================================================
// IN-APP MENTION NOTIFICATIONS
// =====================================================

app.get(
  "/api/boards/:boardId/notifications",
  authenticate,
  async (req, res) => {
    try {
      if (!checkBoardAccess(req, res)) return;

      const recipient = req.query.recipient;

      if (
        typeof recipient !== "string" ||
        recipient.trim().replace(/^@+/, "").length === 0 ||
        recipient.trim().replace(/^@+/, "").length > 100
      ) {
        return res.status(400).json({
          error: "Provide a valid recipient handle",
        });
      }

      const requestedLimit = Number(req.query.limit ?? 50);

      const limit = Number.isFinite(requestedLimit)
        ? Math.min(Math.max(Math.trunc(requestedLimit), 1), 100)
        : 50;

      const result = await getBoardNotifications(
        String(req.params.boardId),
        recipient,
        limit
      );

      res.json(result);
    } catch (error) {
      console.error("Notification retrieval error:", error);

      res.status(500).json({
        error: "Could not retrieve notifications",
      });
    }
  }
);

app.patch(
  "/api/boards/:boardId/notifications/:notificationId/read",
  authenticate,
  async (req, res) => {
    try {
      if (!checkBoardAccess(req, res)) return;

      const recipient = req.body.recipient;

      if (
        typeof recipient !== "string" ||
        recipient.trim().replace(/^@+/, "").length === 0 ||
        recipient.trim().replace(/^@+/, "").length > 100
      ) {
        return res.status(400).json({
          error: "Provide a valid recipient handle",
        });
      }

      const notification = await markBoardNotificationRead(
        String(req.params.boardId),
        String(req.params.notificationId),
        recipient
      );

      if (!notification) {
        return res.status(404).json({
          error: "Notification not found for this recipient",
        });
      }

      res.json({ notification });
    } catch (error) {
      console.error("Notification update error:", error);

      res.status(500).json({
        error: "Could not update notification",
      });
    }
  }
);

// =====================================================
// COMMENTS
// =====================================================

app.get(
  "/api/boards/:boardId/comments",
  authenticate,
  async (req, res) => {
    try {
      if (!checkBoardAccess(req, res)) return;

      const comments = await getBoardComments(
        String(req.params.boardId)
      );

      res.json({ comments });
    } catch (error) {
      console.error(error);

      res.status(500).json({
        error: "Could not retrieve comments",
      });
    }
  }
);

app.post(
  "/api/boards/:boardId/comments",
  authenticate,
  requireRole("owner", "editor", "commenter"),
  async (req, res) => {
    try {
      if (!checkBoardAccess(req, res)) return;

      const boardId = String(req.params.boardId);

      const { content, parentId, mentions } = req.body;

      if (
        typeof content !== "string" ||
        content.trim().length === 0 ||
        content.length > 5000
      ) {
        return res.status(400).json({
          error: "Invalid comment content",
        });
      }

      if (
        parentId !== undefined &&
        parentId !== null &&
        typeof parentId !== "string"
      ) {
        return res.status(400).json({
          error: "Invalid parent comment ID",
        });
      }

      if (
        mentions !== undefined &&
        (!Array.isArray(mentions) ||
          mentions.length > 20 ||
          !mentions.every(
            (mention: unknown) =>
              typeof mention === "string" &&
              mention.trim().length > 0 &&
              mention.trim().replace(/^@+/, "").length <= 100
          ))
      ) {
        return res.status(400).json({
          error: "Provide up to 20 valid mention handles",
        });
      }

      if (parentId) {
        const parent = await pool.query(
          `SELECT id FROM board_comments
           WHERE id = $1 AND board_id = $2`,
          [parentId, boardId]
        );

        if (parent.rows.length === 0) {
          return res.status(404).json({
            error: "Parent comment not found",
          });
        }
      }

      const user = getUser(req);

      const comment = await createComment(
        boardId,
        user.role,
        {
          content: content.trim(),
          parentId: parentId ?? null,
          mentions: mentions ?? [],
        }
      );

      res.status(201).json({ comment });
    } catch (error) {
      console.error(error);

      res.status(500).json({
        error: "Could not create comment",
      });
    }
  }
);

app.patch(
  "/api/boards/:boardId/comments/:commentId",
  authenticate,
  requireRole("owner", "editor"),
  async (req, res) => {
    try {
      if (!checkBoardAccess(req, res)) return;

      const { resolved } = req.body;

      if (typeof resolved !== "boolean") {
        return res.status(400).json({
          error: "Resolved must be a boolean",
        });
      }

      const comment = await resolveComment(
        String(req.params.boardId),
        String(req.params.commentId),
        resolved
      );

      if (!comment) {
        return res.status(404).json({
          error: "Comment not found",
        });
      }

      res.json({ comment });
    } catch (error) {
      console.error(error);

      res.status(500).json({
        error: "Could not update comment",
      });
    }
  }
);

// =====================================================
// START SERVER
// =====================================================

const server = createServer(app);

setupYjsServer(server);

async function startServer() {
  try {
    // Create the application's tables/indexes before accepting API or Yjs traffic.
    await initializeDatabase();

    server.listen(Number(PORT), "0.0.0.0", () => {
      console.log(`Mirro server running on port ${PORT}`);
    });
  } catch (error) {
    console.error("Mirro database initialization failed:", error);
    process.exit(1);
  }
}

void startServer();