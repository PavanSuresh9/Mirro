import { useCallback, useState, type FormEvent } from "react";
import { api, setAuthToken } from "./services/api";

interface WorkspaceMembersProps {
  workspaceId: string;
  workspaceRole: string;
  token: string;
}

interface Member {
  id: string;
  email: string;
  username: string;
  display_name: string;
  role: string;
  joined_at: string;
}

interface Invitation {
  id: string;
  invited_email: string;
  role: string;
  expires_at: string;
  created_at: string;
  invitation_url?: string;
}

function getApiError(error: unknown, fallback: string): string {
  const apiError = error as {
    response?: {
      data?: {
        error?: string;
      };
    };
  };

  return apiError.response?.data?.error ?? fallback;
}

export default function WorkspaceMembers({
  workspaceId,
  workspaceRole,
  token,
}: WorkspaceMembersProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [members, setMembers] = useState<Member[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);

  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<
    "editor" | "commenter" | "viewer"
  >("editor");

  const [inviteLink, setInviteLink] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const canManage =
    workspaceRole === "owner" || workspaceRole === "admin";

  const loadWorkspaceData = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      setAuthToken(token);

      const memberResponse = await api.get(
        `/workspaces/${workspaceId}/members`
      );

      setMembers(memberResponse.data.members ?? []);

      if (canManage) {
        const invitationResponse = await api.get(
          `/workspaces/${workspaceId}/invitations`
        );

        setInvitations(
          invitationResponse.data.invitations ??
            invitationResponse.data.pendingInvitations ??
            []
        );
      }
    } catch (err) {
      console.error("Unable to load workspace members:", err);
      setError(
        getApiError(err, "Unable to load workspace members.")
      );
    } finally {
      setLoading(false);
    }
  }, [workspaceId, token, canManage]);

  const togglePanel = async () => {
    const nextOpen = !isOpen;
    setIsOpen(nextOpen);

    if (nextOpen) {
      await loadWorkspaceData();
    }
  };

  const handleSendInvitation = async (
    event: FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();

    if (!canManage || sending) return;

    const cleanEmail = inviteEmail.trim();

    if (!cleanEmail) {
      setError("Enter an email address.");
      return;
    }

    try {
      setSending(true);
      setError("");
      setNotice("");
      setInviteLink("");

      setAuthToken(token);

      const response = await api.post(
        `/workspaces/${workspaceId}/invitations`,
        {
          email: cleanEmail,
          role: inviteRole,
        }
      );

      const invitation = response.data.invitation;

      const generatedLink =
        invitation?.invitation_url ??
        invitation?.invitationUrl ??
        "";

      setInviteLink(generatedLink);
      setInviteEmail("");

      setNotice(
        `Invitation created for ${cleanEmail}. Copy the invitation link below and share it with them.`
      );

      await loadWorkspaceData();
    } catch (err) {
      console.error("Unable to create invitation:", err);
      setError(
        getApiError(err, "Unable to create workspace invitation.")
      );
    } finally {
      setSending(false);
    }
  };

  const handleCopyLink = async () => {
    if (!inviteLink) return;

    try {
      await navigator.clipboard.writeText(inviteLink);
      setNotice("Invitation link copied successfully.");
    } catch (err) {
      console.error("Unable to copy invitation link:", err);
      setError(
        "Unable to copy the link. Please select and copy it manually."
      );
    }
  };

  const handleRevokeInvitation = async (
    invitation: Invitation
  ) => {
    if (!canManage || revokingId) return;

    const confirmed = window.confirm(
      `Revoke the pending invitation for ${invitation.invited_email}?`
    );

    if (!confirmed) return;

    try {
      setRevokingId(invitation.id);
      setError("");
      setNotice("");

      setAuthToken(token);

      await api.delete(
        `/workspaces/${workspaceId}/invitations/${invitation.id}`
      );

      setNotice(
        `Invitation for ${invitation.invited_email} was revoked.`
      );

      await loadWorkspaceData();
    } catch (err) {
      console.error("Unable to revoke invitation:", err);
      setError(
        getApiError(err, "Unable to revoke this invitation.")
      );
    } finally {
      setRevokingId(null);
    }
  };

  return (
    <div className="mb-5">
      <button
        type="button"
        onClick={() => void togglePanel()}
        className="flex w-full items-center justify-between rounded-xl border border-white/10 bg-[#0e0e19] px-4 py-3 text-sm font-medium text-gray-200 transition hover:border-violet-500/50 hover:bg-white/5"
      >
        <span>
          👥 Members & Invitations
        </span>

        <span className="text-xs text-violet-300">
          {isOpen ? "Hide −" : "Manage +"}
        </span>
      </button>

      {isOpen && (
        <div className="mt-3 space-y-6 rounded-xl border border-white/10 bg-[#0e0e19] p-4 sm:p-5">
          {error && (
            <div className="rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-300">
              {error}
            </div>
          )}

          {notice && (
            <div className="rounded-lg border border-green-500/20 bg-green-500/10 p-3 text-sm text-green-300">
              {notice}
            </div>
          )}

          {loading && (
            <p className="text-sm text-gray-400">
              Loading workspace information...
            </p>
          )}

          {!loading && (
            <>
              <section>
                <div className="mb-3 flex items-center justify-between">
                  <h4 className="font-semibold text-white">
                    Workspace members
                  </h4>

                  <span className="rounded-full bg-white/5 px-3 py-1 text-xs text-gray-400">
                    {members.length} member(s)
                  </span>
                </div>

                {members.length === 0 ? (
                  <p className="text-sm text-gray-500">
                    No workspace members found.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {members.map((member) => (
                      <div
                        key={member.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/5 bg-[#151522] p-3"
                      >
                        <div className="min-w-0">
                          <p className="break-words text-sm font-medium text-white">
                            {member.display_name || member.username}
                          </p>

                          <p className="break-all text-xs text-gray-500">
                            {member.email}
                          </p>
                        </div>

                        <span className="shrink-0 rounded-full bg-violet-500/10 px-3 py-1 text-xs capitalize text-violet-300">
                          {member.role}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {canManage && (
                <>
                  <div className="border-t border-white/10" />

                  <section>
                    <h4 className="mb-3 font-semibold text-white">
                      Invite a member
                    </h4>

                    <form
                      onSubmit={(event) =>
                        void handleSendInvitation(event)
                      }
                      className="space-y-3"
                    >
                      <input
                        type="email"
                        value={inviteEmail}
                        onChange={(event) =>
                          setInviteEmail(event.target.value)
                        }
                        placeholder="Enter email address"
                        required
                        className="w-full rounded-lg border border-white/10 bg-[#09090f] px-4 py-3 text-sm text-white outline-none placeholder:text-gray-600 focus:border-violet-500"
                      />

                      <div className="flex flex-col gap-3 sm:flex-row">
                        <select
                          value={inviteRole}
                          onChange={(event) =>
                            setInviteRole(
                              event.target.value as
                                | "editor"
                                | "commenter"
                                | "viewer"
                            )
                          }
                          className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#09090f] px-4 py-3 text-sm text-white outline-none focus:border-violet-500"
                        >
                          <option value="editor">Editor</option>
                          <option value="commenter">Commenter</option>
                          <option value="viewer">Viewer</option>
                        </select>

                        <button
                          type="submit"
                          disabled={sending || !inviteEmail.trim()}
                          className="rounded-lg bg-violet-600 px-5 py-3 text-sm font-medium text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {sending
                            ? "Sending..."
                            : "Create invitation"}
                        </button>
                      </div>
                    </form>

                    {inviteLink && (
                      <div className="mt-4 rounded-lg border border-violet-500/20 bg-violet-500/10 p-3">
                        <p className="mb-2 text-xs text-violet-200">
                          Share this invitation link:
                        </p>

                        <input
                          readOnly
                          value={inviteLink}
                          onFocus={(event) => event.target.select()}
                          className="w-full rounded-lg border border-white/10 bg-[#09090f] px-3 py-2 text-xs text-gray-200 outline-none"
                        />

                        <button
                          type="button"
                          onClick={() => void handleCopyLink()}
                          className="mt-3 rounded-lg bg-violet-600 px-4 py-2 text-xs font-medium text-white hover:bg-violet-500"
                        >
                          Copy invitation link
                        </button>
                      </div>
                    )}
                  </section>

                  <div className="border-t border-white/10" />

                  <section>
                    <div className="mb-3 flex items-center justify-between">
                      <h4 className="font-semibold text-white">
                        Pending invitations
                      </h4>

                      <span className="rounded-full bg-white/5 px-3 py-1 text-xs text-gray-400">
                        {invitations.length} pending
                      </span>
                    </div>

                    {invitations.length === 0 ? (
                      <p className="text-sm text-gray-500">
                        No pending invitations.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {invitations.map((invitation) => (
                          <div
                            key={invitation.id}
                            className="flex flex-col gap-3 rounded-lg border border-white/5 bg-[#151522] p-3 sm:flex-row sm:items-center sm:justify-between"
                          >
                            <div className="min-w-0">
                              <p className="break-all text-sm font-medium text-white">
                                {invitation.invited_email}
                              </p>

                              <p className="mt-1 text-xs capitalize text-violet-300">
                                {invitation.role}
                              </p>

                              <p className="mt-1 text-xs text-gray-500">
                                Expires:{" "}
                                {new Date(
                                  invitation.expires_at
                                ).toLocaleString()}
                              </p>
                            </div>

                            <button
                              type="button"
                              onClick={() =>
                                void handleRevokeInvitation(invitation)
                              }
                              disabled={revokingId !== null}
                              className="shrink-0 rounded-lg border border-red-500/30 px-3 py-2 text-xs font-medium text-red-300 transition hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {revokingId === invitation.id
                                ? "Revoking..."
                                : "Revoke"}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </>
              )}
            </>
          )}

          {!canManage && (
            <p className="border-t border-white/10 pt-4 text-xs text-gray-500">
              Only workspace owners and admins can create or revoke invitations.
            </p>
          )}
        </div>
      )}
    </div>
  );
}