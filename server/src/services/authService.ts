
import { pool } from "../config/db.js";
import {
  randomUUID,
  randomBytes,
  createHash,
} from "crypto";
import bcrypt from "bcryptjs";

export interface AuthUser {
  id: string;
  email: string;
  username: string;
  display_name: string;
}

export interface RegistrationResult {
  user: AuthUser;
  workspace: {
    id: string;
    name: string;
  };
}

export type WorkspaceMemberRole =
  | "owner"
  | "admin"
  | "editor"
  | "commenter"
  | "viewer";

export type InvitationRole = "editor" | "commenter" | "viewer";

function hashInvitationToken(token: string): string {
  return createHash("sha256")
    .update(token)
    .digest("hex");
}

// =====================================================
// USER REGISTRATION
// =====================================================

export async function registerUser(data: {
  email: string;
  username: string;
  displayName: string;
  password: string;
}): Promise<RegistrationResult> {
  const email = data.email.trim().toLowerCase();
  const username = data.username.trim().toLowerCase();
  const displayName = data.displayName.trim();

  const passwordHash = await bcrypt.hash(data.password, 12);

  const userId = randomUUID();
  const workspaceId = randomUUID();
  const workspaceName = `${displayName}'s Workspace`;

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const userResult = await client.query(
      `INSERT INTO users
        (id, email, username, display_name, password_hash)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, email, username, display_name`,
      [userId, email, username, displayName, passwordHash]
    );

    const workspaceResult = await client.query(
      `INSERT INTO workspaces
        (id, name, created_by)
       VALUES ($1, $2, $3)
       RETURNING id, name`,
      [workspaceId, workspaceName, userId]
    );

    await client.query(
      `INSERT INTO workspace_members
        (workspace_id, user_id, role)
       VALUES ($1, $2, 'owner')`,
      [workspaceId, userId]
    );

    await client.query("COMMIT");

    return {
      user: userResult.rows[0] as AuthUser,
      workspace: workspaceResult.rows[0],
    };
  } catch (error) {
    await client.query("ROLLBACK");

    const dbError = error as { code?: string };

    if (dbError.code === "23505") {
      throw new Error("EMAIL_OR_USERNAME_EXISTS");
    }

    throw error;
  } finally {
    client.release();
  }
}

// =====================================================
// USER LOGIN
// =====================================================

export async function loginUser(
  identifier: string,
  password: string
): Promise<AuthUser | null> {
  const normalizedIdentifier = identifier.trim().toLowerCase();

  const result = await pool.query(
    `SELECT id, email, username, display_name, password_hash
     FROM users
     WHERE email = $1 OR username = $1
     LIMIT 1`,
    [normalizedIdentifier]
  );

  if (result.rows.length === 0) {
    return null;
  }

  const user = result.rows[0];

  const passwordMatches = await bcrypt.compare(
    password,
    user.password_hash
  );

  if (!passwordMatches) {
    return null;
  }

  return {
    id: user.id,
    email: user.email,
    username: user.username,
    display_name: user.display_name,
  };
}

// =====================================================
// GET USER WORKSPACES
// =====================================================

export async function getUserWorkspaces(userId: string) {
  const result = await pool.query(
    `SELECT
       w.id,
       w.name,
       w.created_at,
       wm.role,
       wm.joined_at
     FROM workspaces w
     INNER JOIN workspace_members wm
       ON wm.workspace_id = w.id
     WHERE wm.user_id = $1
     ORDER BY w.created_at DESC`,
    [userId]
  );

  return result.rows;
}

// =====================================================
// CREATE WORKSPACE
// =====================================================

export async function createWorkspace(
  userId: string,
  name: string
) {
  const workspaceId = randomUUID();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const result = await client.query(
      `INSERT INTO workspaces (id, name, created_by)
       VALUES ($1, $2, $3)
       RETURNING id, name, created_at`,
      [workspaceId, name.trim(), userId]
    );

    await client.query(
      `INSERT INTO workspace_members
       (workspace_id, user_id, role)
       VALUES ($1, $2, 'owner')`,
      [workspaceId, userId]
    );

    await client.query("COMMIT");

    return {
      ...result.rows[0],
      role: "owner",
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

// =====================================================
// CREATE WORKSPACE INVITATION
// =====================================================

export async function createWorkspaceInvitation(
  workspaceId: string,
  invitedBy: string,
  invitedEmail: string,
  role: InvitationRole
) {
  const email = invitedEmail.trim().toLowerCase();

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // Only workspace owners and admins can invite members.
    const inviterResult = await client.query(
      `SELECT role
       FROM workspace_members
       WHERE workspace_id = $1
         AND user_id = $2
       FOR UPDATE`,
      [workspaceId, invitedBy]
    );

    if (inviterResult.rows.length === 0) {
      throw new Error("WORKSPACE_ACCESS_DENIED");
    }

    const inviterRole = inviterResult.rows[0].role;

    if (!["owner", "admin"].includes(inviterRole)) {
      throw new Error("INVITATION_PERMISSION_DENIED");
    }

    // Prevent inviting an existing workspace member.
    const existingMember = await client.query(
      `SELECT wm.user_id
       FROM users u
       INNER JOIN workspace_members wm
         ON wm.user_id = u.id
       WHERE wm.workspace_id = $1
         AND LOWER(u.email) = $2`,
      [workspaceId, email]
    );

    if (existingMember.rows.length > 0) {
      throw new Error("USER_ALREADY_MEMBER");
    }

    // Prevent duplicate active invitations.
    const existingInvitation = await client.query(
      `SELECT id
       FROM workspace_invitations
       WHERE workspace_id = $1
         AND invited_email = $2
         AND accepted_at IS NULL
         AND expires_at > CURRENT_TIMESTAMP
       LIMIT 1`,
      [workspaceId, email]
    );

    if (existingInvitation.rows.length > 0) {
      throw new Error("INVITATION_ALREADY_PENDING");
    }

    const invitationId = randomUUID();

    // The raw token is returned only once.
    // Only its SHA-256 hash is stored in PostgreSQL.
    const invitationToken = randomBytes(32).toString("hex");
    const tokenHash = hashInvitationToken(invitationToken);

    const expiresAt = new Date(
      Date.now() + 7 * 24 * 60 * 60 * 1000
    );

    const result = await client.query(
      `INSERT INTO workspace_invitations
        (
          id,
          workspace_id,
          invited_email,
          role,
          token_hash,
          invited_by,
          expires_at
        )
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, workspace_id, invited_email,
                 role, expires_at, created_at`,
      [
        invitationId,
        workspaceId,
        email,
        role,
        tokenHash,
        invitedBy,
        expiresAt,
      ]
    );

    await client.query("COMMIT");

    return {
      ...result.rows[0],
      invitation_token: invitationToken,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

// =====================================================
// ACCEPT WORKSPACE INVITATION
// =====================================================

export async function acceptWorkspaceInvitation(
  userId: string,
  invitationToken: string
) {
  const tokenHash = hashInvitationToken(invitationToken);

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // Lock the invitation to prevent simultaneous acceptance.
    const invitationResult = await client.query(
      `SELECT
         id,
         workspace_id,
         invited_email,
         role,
         expires_at,
         accepted_at
       FROM workspace_invitations
       WHERE token_hash = $1
       FOR UPDATE`,
      [tokenHash]
    );

    if (invitationResult.rows.length === 0) {
      throw new Error("INVALID_INVITATION");
    }

    const invitation = invitationResult.rows[0];

    if (invitation.accepted_at) {
      throw new Error("INVITATION_ALREADY_ACCEPTED");
    }

    if (new Date(invitation.expires_at).getTime() <= Date.now()) {
      throw new Error("INVITATION_EXPIRED");
    }

    // Verify the authenticated user's email.
    const userResult = await client.query(
      `SELECT id, email
       FROM users
       WHERE id = $1`,
      [userId]
    );

    if (userResult.rows.length === 0) {
      throw new Error("USER_NOT_FOUND");
    }

    const userEmail = userResult.rows[0].email.toLowerCase();

    if (userEmail !== invitation.invited_email.toLowerCase()) {
      throw new Error("INVITATION_EMAIL_MISMATCH");
    }

    // Add the invited user with the assigned role.
    await client.query(
      `INSERT INTO workspace_members
        (workspace_id, user_id, role)
       VALUES ($1, $2, $3)
       ON CONFLICT (workspace_id, user_id) DO NOTHING`,
      [
        invitation.workspace_id,
        userId,
        invitation.role,
      ]
    );

    await client.query(
      `UPDATE workspace_invitations
       SET accepted_at = CURRENT_TIMESTAMP
       WHERE id = $1`,
      [invitation.id]
    );

    const workspaceResult = await client.query(
      `SELECT id, name
       FROM workspaces
       WHERE id = $1`,
      [invitation.workspace_id]
    );

    await client.query("COMMIT");

    return {
      workspace: workspaceResult.rows[0],
      role: invitation.role,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

// =====================================================
// LIST WORKSPACE MEMBERS
// =====================================================

export async function getWorkspaceMembers(
  workspaceId: string,
  requestedBy: string
) {
  const access = await pool.query(
    `SELECT role
     FROM workspace_members
     WHERE workspace_id = $1
       AND user_id = $2`,
    [workspaceId, requestedBy]
  );

  if (access.rows.length === 0) {
    throw new Error("WORKSPACE_ACCESS_DENIED");
  }

  const result = await pool.query(
    `SELECT
       u.id,
       u.email,
       u.username,
       u.display_name,
       wm.role,
       wm.joined_at
     FROM workspace_members wm
     INNER JOIN users u
       ON u.id = wm.user_id
     WHERE wm.workspace_id = $1
     ORDER BY
       CASE wm.role
         WHEN 'owner' THEN 1
         WHEN 'admin' THEN 2
         WHEN 'editor' THEN 3
         WHEN 'commenter' THEN 4
         WHEN 'viewer' THEN 5
       END,
       wm.joined_at ASC`,
    [workspaceId]
  );

  return result.rows;
}

// =====================================================
// LIST PENDING WORKSPACE INVITATIONS
// =====================================================

export async function getWorkspaceInvitations(
  workspaceId: string,
  requestedBy: string
) {
  const access = await pool.query(
    `SELECT role
     FROM workspace_members
     WHERE workspace_id = $1
       AND user_id = $2`,
    [workspaceId, requestedBy]
  );

  if (access.rows.length === 0) {
    throw new Error("WORKSPACE_ACCESS_DENIED");
  }

  if (!["owner", "admin"].includes(access.rows[0].role)) {
    throw new Error("INVITATION_PERMISSION_DENIED");
  }

  const result = await pool.query(
    `SELECT
       id,
       workspace_id,
       invited_email,
       role,
       invited_by,
       expires_at,
       created_at
     FROM workspace_invitations
     WHERE workspace_id = $1
       AND accepted_at IS NULL
     ORDER BY created_at DESC`,
    [workspaceId]
  );

  return result.rows;
}

// =====================================================
// REVOKE WORKSPACE INVITATION
// =====================================================

export async function revokeWorkspaceInvitation(
  workspaceId: string,
  invitationId: string,
  revokedBy: string
) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const access = await client.query(
      `SELECT role
       FROM workspace_members
       WHERE workspace_id = $1
         AND user_id = $2`,
      [workspaceId, revokedBy]
    );

    if (access.rows.length === 0) {
      throw new Error("WORKSPACE_ACCESS_DENIED");
    }

    if (!["owner", "admin"].includes(access.rows[0].role)) {
      throw new Error("INVITATION_PERMISSION_DENIED");
    }

    const result = await client.query(
      `DELETE FROM workspace_invitations
       WHERE id = $1
         AND workspace_id = $2
         AND accepted_at IS NULL
       RETURNING id`,
      [invitationId, workspaceId]
    );

    if (result.rows.length === 0) {
      throw new Error("INVITATION_NOT_FOUND");
    }

    await client.query("COMMIT");

    return {
      revoked: true,
      invitationId,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
