
import { Router, Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import dotenv from "dotenv";

import {
  registerUser,
  loginUser,
  getUserWorkspaces,
  createWorkspace,
  createWorkspaceInvitation,
  acceptWorkspaceInvitation,
  getWorkspaceMembers,
  getWorkspaceInvitations,
  revokeWorkspaceInvitation,
  type InvitationRole,
} from "../services/authService.js";

import {
  createWorkspaceBoard,
  getWorkspaceBoards,
} from "../services/boardService.js";

import { pool } from "../config/db.js";
import { JWT_SECRET } from "../config/env.js";

dotenv.config();

const router = Router();

interface UserTokenPayload {
  userId: string;
  tokenType: "user";
}

type AuthenticatedRequest = Request & {
  user?: UserTokenPayload;
};

type BoardRole = "owner" | "editor" | "commenter" | "viewer";

function createUserToken(userId: string) {
  return jwt.sign(
    {
      userId,
      tokenType: "user",
    },
    JWT_SECRET,
    { expiresIn: "7d" }
  );
}

function createBoardToken(
  boardId: string,
  userId: string,
  role: BoardRole
) {
  return jwt.sign(
    {
      boardId,
      userId,
      role,
    },
    JWT_SECRET,
    { expiresIn: "7d" }
  );
}

function getBoardRole(workspaceRole: string): BoardRole {
  if (workspaceRole === "owner") return "owner";
  if (workspaceRole === "commenter") return "commenter";
  if (workspaceRole === "viewer") return "viewer";

  return "editor";
}

function getAuthenticatedUser(req: Request): UserTokenPayload {
  return (req as AuthenticatedRequest).user!;
}

// =====================================================
// USER AUTHENTICATION
// =====================================================

function requireUser(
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

  try {
    const token = authorization.split(" ")[1];

    const decoded = jwt.verify(
      token,
      JWT_SECRET
    ) as UserTokenPayload;

    if (!decoded.userId || decoded.tokenType !== "user") {
      return res.status(401).json({
        error: "Invalid user token",
      });
    }

    (req as AuthenticatedRequest).user = decoded;

    next();
  } catch {
    return res.status(401).json({
      error: "Invalid or expired token",
    });
  }
}

// =====================================================
// INVITATION ERROR HANDLER
// =====================================================

function handleInvitationError(error: unknown, res: Response) {
  const message =
    error instanceof Error ? error.message : "";

  const responses: Record<
    string,
    { status: number; error: string }
  > = {
    WORKSPACE_ACCESS_DENIED: {
      status: 403,
      error: "You are not a member of this workspace",
    },
    INVITATION_PERMISSION_DENIED: {
      status: 403,
      error: "Only workspace owners and admins can manage invitations",
    },
    USER_ALREADY_MEMBER: {
      status: 409,
      error: "This user is already a workspace member",
    },
    INVITATION_ALREADY_PENDING: {
      status: 409,
      error: "An active invitation already exists for this email",
    },
    INVALID_INVITATION: {
      status: 404,
      error: "Invitation not found or invalid",
    },
    INVITATION_ALREADY_ACCEPTED: {
      status: 409,
      error: "This invitation has already been accepted",
    },
    INVITATION_EXPIRED: {
      status: 410,
      error: "This invitation has expired",
    },
    INVITATION_EMAIL_MISMATCH: {
      status: 403,
      error: "Log in using the email address that received this invitation",
    },
    USER_NOT_FOUND: {
      status: 404,
      error: "User account not found",
    },
    INVITATION_NOT_FOUND: {
      status: 404,
      error: "Invitation not found or already revoked",
    },
  };

  const response = responses[message];

  if (response) {
    return res.status(response.status).json({
      error: response.error,
    });
  }

  console.error("Invitation API error:", error);

  return res.status(500).json({
    error: "Could not process invitation request",
  });
}

// =====================================================
// USER REGISTRATION
// =====================================================

router.post(
  "/auth/register",
  async (req: Request, res: Response) => {
    try {
      const { email, username, displayName, password } = req.body;

      if (
        typeof email !== "string" ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
      ) {
        return res.status(400).json({
          error: "Enter a valid email address",
        });
      }

      if (
        typeof username !== "string" ||
        !/^[a-zA-Z0-9_]{3,30}$/.test(username)
      ) {
        return res.status(400).json({
          error: "Username must be 3-30 characters using letters, numbers or underscores",
        });
      }

      if (
        typeof displayName !== "string" ||
        displayName.trim().length < 2 ||
        displayName.trim().length > 150
      ) {
        return res.status(400).json({
          error: "Display name must be between 2 and 150 characters",
        });
      }

      if (
        typeof password !== "string" ||
        password.length < 8 ||
        password.length > 72
      ) {
        return res.status(400).json({
          error: "Password must be between 8 and 72 characters",
        });
      }

      const result = await registerUser({
        email,
        username,
        displayName,
        password,
      });

      const token = createUserToken(result.user.id);

      return res.status(201).json({
        message: "Account created successfully",
        user: result.user,
        workspace: result.workspace,
        token,
      });
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === "EMAIL_OR_USERNAME_EXISTS"
      ) {
        return res.status(409).json({
          error: "Email or username is already registered",
        });
      }

      console.error("Registration error:", error);

      return res.status(500).json({
        error: "Could not create account",
      });
    }
  }
);

// =====================================================
// USER LOGIN
// =====================================================

router.post(
  "/auth/login",
  async (req: Request, res: Response) => {
    try {
      const { identifier, password } = req.body;

      if (
        typeof identifier !== "string" ||
        typeof password !== "string" ||
        !identifier.trim() ||
        !password
      ) {
        return res.status(400).json({
          error: "Username/email and password are required",
        });
      }

      const user = await loginUser(identifier, password);

      if (!user) {
        return res.status(401).json({
          error: "Invalid username/email or password",
        });
      }

      const token = createUserToken(user.id);
      const workspaces = await getUserWorkspaces(user.id);

      return res.json({
        message: "Login successful",
        user,
        token,
        workspaces,
      });
    } catch (error) {
      console.error("Login error:", error);

      return res.status(500).json({
        error: "Could not log in",
      });
    }
  }
);

// =====================================================
// LIST USER WORKSPACES
// =====================================================

router.get(
  "/workspaces",
  requireUser,
  async (req: Request, res: Response) => {
    try {
      const user = getAuthenticatedUser(req);

      const workspaces = await getUserWorkspaces(user.userId);

      res.json({ workspaces });
    } catch (error) {
      console.error("Workspace listing error:", error);

      res.status(500).json({
        error: "Could not retrieve workspaces",
      });
    }
  }
);

// =====================================================
// CREATE WORKSPACE
// =====================================================

router.post(
  "/workspaces",
  requireUser,
  async (req: Request, res: Response) => {
    try {
      const user = getAuthenticatedUser(req);
      const { name } = req.body;

      if (
        typeof name !== "string" ||
        name.trim().length < 2 ||
        name.trim().length > 255
      ) {
        return res.status(400).json({
          error: "Workspace name must be between 2 and 255 characters",
        });
      }

      const workspace = await createWorkspace(
        user.userId,
        name
      );

      res.status(201).json({
        message: "Workspace created successfully",
        workspace,
      });
    } catch (error) {
      console.error("Workspace creation error:", error);

      res.status(500).json({
        error: "Could not create workspace",
      });
    }
  }
);

// =====================================================
// LIST WORKSPACE MEMBERS
// =====================================================

router.get(
  "/workspaces/:workspaceId/members",
  requireUser,
  async (req: Request, res: Response) => {
    try {
      const user = getAuthenticatedUser(req);

      const members = await getWorkspaceMembers(
        String(req.params.workspaceId),
        user.userId
      );

      res.json({ members });
    } catch (error) {
      return handleInvitationError(error, res);
    }
  }
);

// =====================================================
// CREATE WORKSPACE INVITATION
// =====================================================

router.post(
  "/workspaces/:workspaceId/invitations",
  requireUser,
  async (req: Request, res: Response) => {
    try {
      const user = getAuthenticatedUser(req);

      const { email, role } = req.body;

      if (
        typeof email !== "string" ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
      ) {
        return res.status(400).json({
          error: "Enter a valid invitation email address",
        });
      }

      const validRoles: InvitationRole[] = [
        "editor",
        "commenter",
        "viewer",
      ];

      if (!validRoles.includes(role)) {
        return res.status(400).json({
          error: "Role must be editor, commenter or viewer",
        });
      }

      const invitation = await createWorkspaceInvitation(
        String(req.params.workspaceId),
        user.userId,
        email,
        role
      );

      const clientBaseUrl =
        process.env.CLIENT_URL || "http://localhost:5173";

      const invitationUrl = new URL("/", clientBaseUrl);

      invitationUrl.searchParams.set(
        "invite",
        invitation.invitation_token
      );

      return res.status(201).json({
        message: "Workspace invitation created successfully",
        invitation: {
          id: invitation.id,
          workspace_id: invitation.workspace_id,
          invited_email: invitation.invited_email,
          role: invitation.role,
          expires_at: invitation.expires_at,
          created_at: invitation.created_at,
          invitation_url: invitationUrl.toString(),
          invitation_token: invitation.invitation_token,
        },
      });
    } catch (error) {
      return handleInvitationError(error, res);
    }
  }
);

// =====================================================
// LIST WORKSPACE INVITATIONS
// =====================================================

router.get(
  "/workspaces/:workspaceId/invitations",
  requireUser,
  async (req: Request, res: Response) => {
    try {
      const user = getAuthenticatedUser(req);

      const invitations = await getWorkspaceInvitations(
        String(req.params.workspaceId),
        user.userId
      );

      res.json({ invitations });
    } catch (error) {
      return handleInvitationError(error, res);
    }
  }
);

// =====================================================
// REVOKE WORKSPACE INVITATION
// =====================================================

router.delete(
  "/workspaces/:workspaceId/invitations/:invitationId",
  requireUser,
  async (req: Request, res: Response) => {
    try {
      const user = getAuthenticatedUser(req);

      const result = await revokeWorkspaceInvitation(
        String(req.params.workspaceId),
        String(req.params.invitationId),
        user.userId
      );

      res.json({
        message: "Invitation revoked successfully",
        ...result,
      });
    } catch (error) {
      return handleInvitationError(error, res);
    }
  }
);

// =====================================================
// ACCEPT WORKSPACE INVITATION
// =====================================================

router.post(
  "/invitations/accept",
  requireUser,
  async (req: Request, res: Response) => {
    try {
      const user = getAuthenticatedUser(req);

      const { invitationToken } = req.body;

      if (
        typeof invitationToken !== "string" ||
        !/^[a-f0-9]{64}$/i.test(invitationToken)
      ) {
        return res.status(400).json({
          error: "Provide a valid invitation token",
        });
      }

      const result = await acceptWorkspaceInvitation(
        user.userId,
        invitationToken
      );

      const workspaces = await getUserWorkspaces(user.userId);

      return res.json({
        message: "Invitation accepted successfully",
        workspace: result.workspace,
        role: result.role,
        workspaces,
      });
    } catch (error) {
      return handleInvitationError(error, res);
    }
  }
);

// =====================================================
// GET BOARDS FOR A WORKSPACE
// =====================================================

router.get(
  "/workspaces/:workspaceId/boards",
  requireUser,
  async (req: Request, res: Response) => {
    try {
      const user = getAuthenticatedUser(req);
      const workspaceId = String(req.params.workspaceId);

      const boards = await getWorkspaceBoards(
        workspaceId,
        user.userId
      );

      if (boards === null) {
        return res.status(403).json({
          error: "You are not a member of this workspace",
        });
      }

      return res.json({ boards });
    } catch (error) {
      console.error("Workspace boards retrieval error:", error);

      return res.status(500).json({
        error: "Could not retrieve workspace boards",
      });
    }
  }
);

// =====================================================
// CREATE BOARD INSIDE A WORKSPACE
// =====================================================

router.post(
  "/workspaces/:workspaceId/boards",
  requireUser,
  async (req: Request, res: Response) => {
    try {
      const user = getAuthenticatedUser(req);
      const workspaceId = String(req.params.workspaceId);
      const { name } = req.body;

      if (
        typeof name !== "string" ||
        name.trim().length < 2 ||
        name.trim().length > 255
      ) {
        return res.status(400).json({
          error: "Board name must be between 2 and 255 characters",
        });
      }

      const membership = await pool.query(
        `SELECT role
         FROM workspace_members
         WHERE workspace_id = $1
           AND user_id = $2`,
        [workspaceId, user.userId]
      );

      if (membership.rows.length === 0) {
        return res.status(403).json({
          error: "You are not a member of this workspace",
        });
      }

      const workspaceRole = membership.rows[0].role;

      if (!["owner", "admin", "editor"].includes(workspaceRole)) {
        return res.status(403).json({
          error: "Your workspace role cannot create boards",
        });
      }

      const board = await createWorkspaceBoard(
        workspaceId,
        user.userId,
        name
      );

      if (!board) {
        return res.status(403).json({
          error: "You are not a member of this workspace",
        });
      }

      const boardRole = getBoardRole(workspaceRole);

      const session = {
        board_id: board.id,
        token: createBoardToken(
          board.id,
          user.userId,
          boardRole
        ),
        role: boardRole,
      };

      return res.status(201).json({
        message: "Board created successfully",
        board,
        session,
      });
    } catch (error) {
      console.error("Workspace board creation error:", error);

      return res.status(500).json({
        error: "Could not create board",
      });
    }
  }
);

// =====================================================
// OPEN EXISTING BOARD
// =====================================================

router.post(
  "/workspaces/:workspaceId/boards/:boardId/session",
  requireUser,
  async (req: Request, res: Response) => {
    try {
      const user = getAuthenticatedUser(req);

      const workspaceId = String(req.params.workspaceId);
      const boardId = String(req.params.boardId);

      const result = await pool.query(
        `SELECT wm.role AS workspace_role
         FROM boards b
         INNER JOIN workspace_members wm
           ON wm.workspace_id = b.workspace_id
         WHERE b.id = $1
           AND b.workspace_id = $2
           AND wm.user_id = $3`,
        [boardId, workspaceId, user.userId]
      );

      if (result.rows.length === 0) {
        return res.status(403).json({
          error: "You are not authorized to open this board",
        });
      }

      const boardRole = getBoardRole(
        result.rows[0].workspace_role
      );

      const token = createBoardToken(
        boardId,
        user.userId,
        boardRole
      );

      return res.json({
        message: "Board session created successfully",
        session: {
          board_id: boardId,
          token,
          role: boardRole,
        },
      });
    } catch (error) {
      console.error("Board session error:", error);

      return res.status(500).json({
        error: "Could not open board",
      });
    }
  }
);

export default router;
