
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";

import App from "./App";
import WorkspaceMembers from "./WorkspaceMembers";
import { api, setAuthToken } from "./services/api";

const AUTH_STORAGE_KEY = "mirro_account_session";
const BOARD_STORAGE_KEY = "mirro_board_session";

type AuthMode = "login" | "register";

interface AuthUser {
  id: string;
  email: string;
  username: string;
  display_name: string;
}

interface AuthSession {
  token: string;
  user: AuthUser;
}

interface Workspace {
  id: string;
  name: string;
  role: string;
  created_at?: string;
}

interface Board {
  id: string;
  name: string;
  workspace_id: string;
  created_at: string;
  updated_at: string;
}

interface BoardSession {
  board_id: string;
  token: string;
  role: "owner" | "editor" | "commenter" | "viewer";
}

function getInitialAuthSession(): AuthSession | null {
  try {
    const saved = localStorage.getItem(AUTH_STORAGE_KEY);

    if (!saved) return null;

    const parsed = JSON.parse(saved) as AuthSession;

    if (!parsed.token || !parsed.user?.id) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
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

export default function AccountGate() {
  const boardParams = new URLSearchParams(window.location.search);

  const isBoardInvitation = Boolean(
    boardParams.get("board") && boardParams.get("token")
  );

  const [workspaceInviteToken, setWorkspaceInviteToken] = useState<
    string | null
  >(() => boardParams.get("invite"));

  const attemptedInviteRef = useRef<string | null>(null);

  const [authSession, setAuthSession] = useState<AuthSession | null>(
    getInitialAuthSession
  );

  const [mode, setMode] = useState<AuthMode>("login");

  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");

  const [busy, setBusy] = useState(false);
  const [acceptingWorkspaceInvite, setAcceptingWorkspaceInvite] =
    useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [boards, setBoards] = useState<Record<string, Board[]>>({});

  const [loadingWorkspaces, setLoadingWorkspaces] = useState(false);
  const [newWorkspaceName, setNewWorkspaceName] = useState("");
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);

  const [boardNames, setBoardNames] = useState<Record<string, string>>({});
  const [creatingBoardFor, setCreatingBoardFor] = useState<string | null>(
    null
  );
  const [openingBoardId, setOpeningBoardId] = useState<string | null>(null);

  // =====================================================
  // LOAD WORKSPACES AND THEIR BOARDS
  // =====================================================

  const loadWorkspaces = useCallback(async (token: string) => {
    try {
      setLoadingWorkspaces(true);
      setAuthToken(token);

      const response = await api.get("/workspaces");

      const workspaceList: Workspace[] =
        response.data.workspaces ?? [];

      setWorkspaces(workspaceList);

      const boardResults = await Promise.all(
        workspaceList.map(async (workspace) => {
          try {
            const boardResponse = await api.get(
              `/workspaces/${workspace.id}/boards`
            );

            return [
              workspace.id,
              boardResponse.data.boards ?? [],
            ] as const;
          } catch (err) {
            console.error(
              `Unable to load boards for ${workspace.name}:`,
              err
            );

            return [workspace.id, []] as const;
          }
        })
      );

      setBoards(Object.fromEntries(boardResults));
      setError("");
    } catch (err) {
      console.error("Unable to load workspaces:", err);

      setError(
        getApiError(err, "Unable to load your workspaces.")
      );
    } finally {
      setLoadingWorkspaces(false);
    }
  }, []);

  useEffect(() => {
    if (authSession && !isBoardInvitation) {
      void loadWorkspaces(authSession.token);
    }
  }, [authSession, isBoardInvitation, loadWorkspaces]);

  // =====================================================
  // ACCEPT A WORKSPACE INVITATION LINK
  // =====================================================

  useEffect(() => {
    if (
      !authSession ||
      !workspaceInviteToken ||
      isBoardInvitation
    ) {
      return;
    }

    // Prevent the same invitation from being submitted twice.
    const attemptKey = `${authSession.user.id}:${workspaceInviteToken}`;

    if (attemptedInviteRef.current === attemptKey) {
      return;
    }

    attemptedInviteRef.current = attemptKey;

    const acceptInvitation = async () => {
      try {
        setAcceptingWorkspaceInvite(true);
        setError("");
        setNotice("Accepting your workspace invitation...");

        setAuthToken(authSession.token);

        const response = await api.post("/invitations/accept", {
          invitationToken: workspaceInviteToken,
        });

        // Ignore a response if the user logged out during the request.
        if (attemptedInviteRef.current !== attemptKey) {
          return;
        }

        const workspaceName: string | undefined =
          response.data.workspace?.name;

        const invitedRole: string | undefined =
          response.data.role;

        setNotice(
          workspaceName
            ? `Invitation accepted! You joined ${workspaceName} as ${
                invitedRole ?? "a member"
              }.`
            : "Workspace invitation accepted successfully."
        );

        // Remove the invitation token from the URL after acceptance.
        const cleanUrl = new URL(window.location.href);

        cleanUrl.searchParams.delete("invite");

        window.history.replaceState(
          {},
          "",
          cleanUrl.toString()
        );

        setWorkspaceInviteToken(null);
        setAcceptingWorkspaceInvite(false);

        // Refresh the dashboard to show the newly joined workspace.
        await loadWorkspaces(authSession.token);
      } catch (err) {
        if (attemptedInviteRef.current !== attemptKey) {
          return;
        }

        console.error(
          "Unable to accept workspace invitation:",
          err
        );

        setNotice("");

        setError(
          getApiError(
            err,
            "Unable to accept this invitation. Sign in using the email address the invitation was sent to."
          )
        );

        setAcceptingWorkspaceInvite(false);
      }
    };

    void acceptInvitation();
  }, [
    authSession,
    workspaceInviteToken,
    isBoardInvitation,
    loadWorkspaces,
  ]);

  // =====================================================
  // LOGIN AND REGISTRATION
  // =====================================================

  const handleAuthentication = async (
    event: FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();

    if (busy) return;

    try {
      setBusy(true);
      setError("");
      setNotice("");

      let session: AuthSession;

      if (mode === "register") {
        const response = await api.post("/auth/register", {
          email: email.trim(),
          username: username.trim(),
          displayName: displayName.trim(),
          password,
        });

        session = {
          token: response.data.token,
          user: response.data.user,
        };

        setNotice("Your Mirro account was created successfully.");
      } else {
        const response = await api.post("/auth/login", {
          identifier: email.trim(),
          password,
        });

        session = {
          token: response.data.token,
          user: response.data.user,
        };

        setNotice("Welcome back to Mirro.");
      }

      localStorage.setItem(
        AUTH_STORAGE_KEY,
        JSON.stringify(session)
      );

      setAuthToken(session.token);
      setAuthSession(session);
      setPassword("");
    } catch (err) {
      console.error("Authentication failed:", err);

      setError(
        getApiError(
          err,
          mode === "register"
            ? "Unable to create your account."
            : "Unable to log in."
        )
      );
    } finally {
      setBusy(false);
    }
  };

  // =====================================================
  // CREATE WORKSPACE
  // =====================================================

  const handleCreateWorkspace = async (
    event: FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();

    if (!authSession || creatingWorkspace) return;

    if (newWorkspaceName.trim().length < 2) {
      setError(
        "Workspace name must contain at least 2 characters."
      );
      return;
    }

    try {
      setCreatingWorkspace(true);
      setError("");

      setAuthToken(authSession.token);

      await api.post("/workspaces", {
        name: newWorkspaceName.trim(),
      });

      setNewWorkspaceName("");
      setNotice("Workspace created successfully.");

      await loadWorkspaces(authSession.token);
    } catch (err) {
      console.error("Workspace creation failed:", err);

      setError(
        getApiError(err, "Unable to create workspace.")
      );
    } finally {
      setCreatingWorkspace(false);
    }
  };

  // =====================================================
  // CREATE BOARD INSIDE WORKSPACE
  // =====================================================

  const handleCreateBoard = async (
    event: FormEvent<HTMLFormElement>,
    workspaceId: string
  ) => {
    event.preventDefault();

    if (!authSession || creatingBoardFor) return;

    const name = boardNames[workspaceId]?.trim();

    if (!name || name.length < 2) {
      setError(
        "Board name must contain at least 2 characters."
      );
      return;
    }

    try {
      setCreatingBoardFor(workspaceId);
      setError("");

      setAuthToken(authSession.token);

      await api.post(
        `/workspaces/${workspaceId}/boards`,
        { name }
      );

      setBoardNames((previous) => ({
        ...previous,
        [workspaceId]: "",
      }));

      setNotice(`Board "${name}" created successfully.`);

      await loadWorkspaces(authSession.token);
    } catch (err) {
      console.error("Board creation failed:", err);

      setError(
        getApiError(err, "Unable to create board.")
      );
    } finally {
      setCreatingBoardFor(null);
    }
  };

  // =====================================================
  // OPEN EXISTING BOARD
  // =====================================================

  const handleOpenBoard = async (
    workspaceId: string,
    board: Board
  ) => {
    if (!authSession || openingBoardId) return;

    try {
      setOpeningBoardId(board.id);
      setError("");

      setAuthToken(authSession.token);

      const response = await api.post(
        `/workspaces/${workspaceId}/boards/${board.id}/session`
      );

      const session: BoardSession = response.data.session;

      const legacySession = {
        board_id: session.board_id,
        owner_token: session.token,
        editor_token: session.token,
        commenter_token: session.token,
        viewer_token: session.token,
      };

      localStorage.setItem(
        BOARD_STORAGE_KEY,
        JSON.stringify(legacySession)
      );

      const targetUrl = new URL(window.location.href);

      targetUrl.search = "";

      targetUrl.searchParams.set(
        "board",
        session.board_id
      );

      targetUrl.searchParams.set(
        "token",
        session.token
      );

      targetUrl.searchParams.set(
        "role",
        session.role
      );

      window.location.assign(targetUrl.toString());
    } catch (err) {
      console.error("Unable to open board:", err);

      setError(
        getApiError(err, "Unable to open this board.")
      );

      setOpeningBoardId(null);
    }
  };

  // =====================================================
  // LOGOUT
  // =====================================================

  const logout = () => {
    localStorage.removeItem(AUTH_STORAGE_KEY);

    attemptedInviteRef.current = null;

    setAuthToken("");

    setAuthSession(null);
    setWorkspaces([]);
    setBoards({});

    setPassword("");
    setEmail("");
    setUsername("");
    setDisplayName("");

    setError("");
    setNotice("");
    setMode("login");
  };

  // Existing shared board invitation links continue working.
  if (isBoardInvitation) {
    return <App />;
  }

  // =====================================================
  // LOGIN AND REGISTRATION SCREEN
  // =====================================================

  if (!authSession) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#09090f] px-4 py-10 text-white">
        <div className="w-full max-w-md">
          <div className="mb-8 text-center">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-violet-600 text-3xl font-bold shadow-lg shadow-violet-600/20">
              M
            </div>

            <h1 className="text-4xl font-bold tracking-tight">
              Mirro
            </h1>

            <p className="mt-3 text-sm text-gray-400">
              Think together. Build together.
            </p>
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#151522] p-6 shadow-2xl sm:p-8">
            {workspaceInviteToken && (
              <div className="mb-5 rounded-xl border border-violet-500/20 bg-violet-500/10 p-3 text-sm leading-6 text-violet-200">
                You have been invited to join a Mirro workspace.
                Sign in or create an account using the same email
                address the invitation was sent to.
              </div>
            )}

            <div className="mb-6 grid grid-cols-2 rounded-xl bg-[#0d0d17] p-1">
              <button
                type="button"
                onClick={() => {
                  setMode("login");
                  setError("");
                  setNotice("");
                }}
                className={`rounded-lg py-2.5 text-sm font-medium transition ${
                  mode === "login"
                    ? "bg-violet-600 text-white"
                    : "text-gray-400 hover:text-white"
                }`}
              >
                Login
              </button>

              <button
                type="button"
                onClick={() => {
                  setMode("register");
                  setError("");
                  setNotice("");
                }}
                className={`rounded-lg py-2.5 text-sm font-medium transition ${
                  mode === "register"
                    ? "bg-violet-600 text-white"
                    : "text-gray-400 hover:text-white"
                }`}
              >
                Create account
              </button>
            </div>

            <h2 className="text-xl font-semibold">
              {mode === "login"
                ? "Welcome back"
                : "Create your account"}
            </h2>

            <p className="mt-2 text-sm text-gray-400">
              {mode === "login"
                ? "Sign in to access your Mirro workspaces."
                : "Start collaborating with your team on Mirro."}
            </p>

            <form
              onSubmit={handleAuthentication}
              className="mt-6 space-y-4"
            >
              {mode === "register" && (
                <>
                  <div>
                    <label className="mb-2 block text-sm text-gray-300">
                      Display name
                    </label>

                    <input
                      type="text"
                      value={displayName}
                      onChange={(event) =>
                        setDisplayName(event.target.value)
                      }
                      placeholder="Your name"
                      required
                      minLength={2}
                      maxLength={150}
                      className="w-full rounded-xl border border-white/10 bg-[#0d0d17] px-4 py-3 text-sm text-white outline-none transition placeholder:text-gray-600 focus:border-violet-500"
                    />
                  </div>

                  <div>
                    <label className="mb-2 block text-sm text-gray-300">
                      Username
                    </label>

                    <input
                      type="text"
                      value={username}
                      onChange={(event) =>
                        setUsername(event.target.value)
                      }
                      placeholder="your_username"
                      pattern="[a-zA-Z0-9_]{3,30}"
                      title="3-30 characters using letters, numbers or underscores"
                      required
                      maxLength={30}
                      className="w-full rounded-xl border border-white/10 bg-[#0d0d17] px-4 py-3 text-sm text-white outline-none transition placeholder:text-gray-600 focus:border-violet-500"
                    />
                  </div>
                </>
              )}

              <div>
                <label className="mb-2 block text-sm text-gray-300">
                  {mode === "login"
                    ? "Email or username"
                    : "Email address"}
                </label>

                <input
                  type={mode === "login" ? "text" : "email"}
                  value={email}
                  onChange={(event) =>
                    setEmail(event.target.value)
                  }
                  placeholder={
                    mode === "login"
                      ? "Enter your email or username"
                      : "you@example.com"
                  }
                  required
                  className="w-full rounded-xl border border-white/10 bg-[#0d0d17] px-4 py-3 text-sm text-white outline-none transition placeholder:text-gray-600 focus:border-violet-500"
                />
              </div>

              <div>
                <label className="mb-2 block text-sm text-gray-300">
                  Password
                </label>

                <input
                  type="password"
                  value={password}
                  onChange={(event) =>
                    setPassword(event.target.value)
                  }
                  placeholder="Enter your password"
                  required
                  minLength={mode === "register" ? 8 : undefined}
                  maxLength={72}
                  className="w-full rounded-xl border border-white/10 bg-[#0d0d17] px-4 py-3 text-sm text-white outline-none transition placeholder:text-gray-600 focus:border-violet-500"
                />

                {mode === "register" && (
                  <p className="mt-2 text-xs text-gray-500">
                    Use at least 8 characters.
                  </p>
                )}
              </div>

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

              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-xl bg-violet-600 px-4 py-3 font-medium text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy
                  ? "Please wait..."
                  : mode === "login"
                    ? "Login to Mirro"
                    : "Create my account"}
              </button>
            </form>
          </div>

          <p className="mt-6 text-center text-xs text-gray-600">
            Mirro — Real-time collaborative whiteboarding.
          </p>
        </div>
      </div>
    );
  }

  // =====================================================
  // WORKSPACE DASHBOARD
  // =====================================================

  return (
    <div className="min-h-screen bg-[#09090f] px-5 py-8 text-white sm:px-8">
      <header className="mx-auto flex max-w-6xl items-center justify-between gap-4 border-b border-white/10 pb-6">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-violet-600 text-xl font-bold">
            M
          </div>

          <div>
            <h1 className="text-2xl font-bold">Mirro</h1>

            <p className="text-xs text-gray-500">
              Your collaboration workspace
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="hidden text-right sm:block">
            <p className="text-sm font-medium">
              {authSession.user.display_name}
            </p>

            <p className="text-xs text-gray-500">
              @{authSession.user.username}
            </p>
          </div>

          <button
            onClick={logout}
            className="rounded-lg border border-white/10 px-4 py-2 text-sm text-gray-300 transition hover:bg-white/10 hover:text-white"
          >
            Logout
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl py-10">
        <div className="mb-8">
          <p className="text-sm font-medium text-violet-400">
            YOUR DASHBOARD
          </p>

          <h2 className="mt-2 text-3xl font-bold">
            Welcome, {authSession.user.display_name}
          </h2>

          <p className="mt-3 max-w-2xl text-sm leading-6 text-gray-400">
            Organize your ideas, create workspaces and collaborate
            with your team.
          </p>
        </div>

        {acceptingWorkspaceInvite && (
          <div className="mb-5 rounded-xl border border-violet-500/20 bg-violet-500/10 p-3 text-sm text-violet-200">
            Accepting your workspace invitation...
          </div>
        )}

        {notice && (
          <div className="mb-5 rounded-xl border border-green-500/20 bg-green-500/10 p-3 text-sm text-green-300">
            {notice}
          </div>
        )}

        {error && (
          <div className="mb-5 rounded-xl border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-300">
            {error}
          </div>
        )}

        <div className="mb-5">
          <h3 className="text-xl font-semibold">
            Your workspaces
          </h3>

          <p className="mt-1 text-sm text-gray-500">
            {workspaces.length} workspace(s)
          </p>
        </div>

        <form
          onSubmit={handleCreateWorkspace}
          className="mb-8 flex flex-col gap-3 rounded-2xl border border-white/10 bg-[#151522] p-5 sm:flex-row"
        >
          <input
            value={newWorkspaceName}
            onChange={(event) =>
              setNewWorkspaceName(event.target.value)
            }
            placeholder="Enter a new workspace name"
            maxLength={255}
            minLength={2}
            required
            className="min-w-0 flex-1 rounded-xl border border-white/10 bg-[#0d0d17] px-4 py-3 text-sm text-white outline-none placeholder:text-gray-600 focus:border-violet-500"
          />

          <button
            type="submit"
            disabled={
              creatingWorkspace ||
              newWorkspaceName.trim().length < 2
            }
            className="rounded-xl bg-violet-600 px-5 py-3 text-sm font-medium text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {creatingWorkspace
              ? "Creating..."
              : "+ Create workspace"}
          </button>
        </form>

        {loadingWorkspaces && (
          <p className="py-10 text-center text-sm text-gray-400">
            Loading your workspaces...
          </p>
        )}

        {!loadingWorkspaces && workspaces.length === 0 && (
          <div className="rounded-2xl border border-dashed border-white/15 bg-[#151522] px-5 py-14 text-center">
            <div className="mb-4 text-4xl">🏢</div>

            <h3 className="text-lg font-semibold">
              No workspaces found
            </h3>

            <p className="mt-2 text-sm text-gray-400">
              Create your first workspace to get started.
            </p>
          </div>
        )}

        {!loadingWorkspaces && workspaces.length > 0 && (
          <div className="space-y-7">
            {workspaces.map((workspace) => (
              <section
                key={workspace.id}
                className="rounded-2xl border border-white/10 bg-[#151522] p-5 sm:p-6"
              >
                <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-xl font-semibold">
                      {workspace.name}
                    </h3>

                    <p className="mt-1 text-xs capitalize text-violet-300">
                      {workspace.role} workspace
                    </p>
                  </div>

                  <span className="rounded-full bg-white/5 px-3 py-1 text-xs text-gray-400">
                    {(boards[workspace.id] ?? []).length} board(s)
                  </span>
                    </div>
                    <WorkspaceMembers
  workspaceId={workspace.id}
  workspaceRole={workspace.role}
  token={authSession.token}
/>

                <form
                  onSubmit={(event) =>
                    void handleCreateBoard(event, workspace.id)
                  }
                  className="mb-5 flex flex-col gap-3 sm:flex-row"
                >
                  <input
                    value={boardNames[workspace.id] ?? ""}
                    onChange={(event) =>
                      setBoardNames((previous) => ({
                        ...previous,
                        [workspace.id]: event.target.value,
                      }))
                    }
                    placeholder="Enter a board name"
                    maxLength={255}
                    minLength={2}
                    required
                    className="min-w-0 flex-1 rounded-xl border border-white/10 bg-[#0d0d17] px-4 py-3 text-sm text-white outline-none placeholder:text-gray-600 focus:border-violet-500"
                  />

                  <button
                    type="submit"
                    disabled={
                      creatingBoardFor === workspace.id ||
                      (boardNames[workspace.id] ?? "").trim().length < 2
                    }
                    className="rounded-xl bg-violet-600 px-5 py-3 text-sm font-medium text-white hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {creatingBoardFor === workspace.id
                      ? "Creating..."
                      : "+ Create board"}
                  </button>
                </form>

                {(boards[workspace.id] ?? []).length === 0 ? (
                  <div className="rounded-xl border border-dashed border-white/10 px-4 py-9 text-center">
                    <div className="mb-2 text-3xl">📝</div>

                    <p className="text-sm text-gray-300">
                      No boards in this workspace yet
                    </p>

                    <p className="mt-1 text-xs text-gray-500">
                      Create your first board above.
                    </p>
                  </div>
                ) : (
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {(boards[workspace.id] ?? []).map((board) => (
                      <article
                        key={board.id}
                        className="rounded-xl border border-white/10 bg-[#0e0e19] p-4 transition hover:border-violet-500/50"
                      >
                        <div className="mb-4 flex h-24 items-center justify-center rounded-lg bg-violet-500/10 text-4xl">
                          ✨
                        </div>

                        <h4 className="break-words font-semibold">
                          {board.name}
                        </h4>

                        <p className="mt-2 text-xs text-gray-500">
                          Created{" "}
                          {new Date(
                            board.created_at
                          ).toLocaleDateString()}
                        </p>

                        <button
                          onClick={() =>
                            void handleOpenBoard(workspace.id, board)
                          }
                          disabled={openingBoardId !== null}
                          className="mt-4 w-full rounded-lg bg-violet-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {openingBoardId === board.id
                            ? "Opening..."
                            : "Open board →"}
                        </button>
                      </article>
                    ))}
                  </div>
                )}
              </section>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}