# Mirro Architecture

## 1. Overview

Mirro is organized as a frontend, an application backend and a PostgreSQL database. The backend also hosts the Yjs WebSocket endpoint used for live collaborative board state.

```mermaid
flowchart LR
    U1[User 1 Browser] <-->|HTTPS / WSS| FE[React + TypeScript<br/>Vite frontend]
    U2[User 2 Browser] <-->|HTTPS / WSS| FE
    FE -->|HTTP API| API[Express + TypeScript<br/>Backend]
    FE <-->|Yjs WebSocket| WS[Yjs collaboration service]
    API --> DB[(PostgreSQL)]
    WS --> DB
    API --> AI[Gemini API]
```

The frontend is deployed as a Render Static Site. The backend is deployed as a Render Web Service. PostgreSQL is provisioned as a Render database in the same region as the backend.

## 2. Frontend

**Location:** `client/`

The frontend is a React application written in TypeScript and built with Vite.

Main responsibilities:

- render account, workspace and board experiences
- provide the whiteboard canvas and drawing interactions
- display collaboration presence and cursors
- manage comments, notifications, version history and sharing UI
- call backend APIs for application data and AI operations
- connect to the backend's WebSocket endpoint for collaborative board updates

Konva and React-Konva provide canvas rendering and interaction. Zustand is used for client-side state, and React Router handles navigation.

## 3. Backend

**Location:** `server/`

The backend is a Node.js application written in TypeScript and served with Express.

Main responsibilities:

- authenticate users and issue/verify JWTs
- enforce board access and sharing permissions
- provide application APIs for workspaces, boards, comments, notifications and history
- connect to PostgreSQL and initialize the database schema
- expose the Yjs WebSocket service on the same deployed backend
- call the Gemini API for AI facilitator operations

The backend listens on the port provided by the hosting platform in production.

## 4. Database and persistence

PostgreSQL stores durable application data. The schema is maintained in `server/src/db/schema.sql` and initialized by the backend configuration/startup flow.

The database connection is configured through `DATABASE_URL`. In Render, use the database's **Internal Database URL** for the backend when both resources are in the same region.

Board persistence includes saving collaborative board state so it can be loaded again after a browser refresh or a later session.

## 5. Real-time collaboration

The collaborative board uses Yjs shared state and a WebSocket connection.

Typical flow:

1. A user opens a board and the frontend connects to the backend's collaboration WebSocket endpoint.
2. The client joins the Yjs document associated with that board.
3. When a user changes the board, Yjs propagates the document update through the collaboration service to connected clients.
4. Other users on the same board receive the update without manually refreshing.
5. The persistence integration stores board state so it can be restored when users reconnect or revisit the board.

The collaboration layer also exchanges awareness information used for presence and collaborator cursors.

## 6. Authentication and sharing

Users authenticate through the backend. Passwords are handled with bcryptjs, and signed JWTs are used for authenticated requests and collaboration authorization.

Board sharing supports these intended roles:

- **Owner:** manages the board and its sharing.
- **Editor:** can edit board content.
- **Commenter:** can participate through comments without editing the canvas.
- **Viewer:** can view without editing.

Invitation links carry the access information needed for a user to join a shared board. The backend must validate the invitation and enforce the resulting permission; hiding a control in the frontend alone is not a security boundary.

## 7. AI facilitator

The frontend sends AI facilitator requests to the backend. The backend uses the Gemini API and returns results to the frontend.

Supported workflows exercised in the live app:

- board summarization and action-item extraction
- clustering related sticky notes
- generating a diagram from a text description

AI results can be applied to the board. When the result updates shared Yjs state, connected collaborators can receive the resulting changes through the normal collaboration channel.

The Gemini API key is stored as a backend environment variable (`GEMINI_API_KEY`) and must never be exposed in frontend code.

## 8. Deployment layout

```text
Browser
  |
  | HTTPS
  v
Render Static Site: mirro-web
  |
  | HTTPS API requests / secure WebSocket connection
  v
Render Web Service: mirro-api
  |                 |
  |                 +---- Gemini API
  |
  +---- PostgreSQL: mirro-db
```

Production configuration:

| Component | Setting |
|---|---|
| Frontend | `VITE_API_URL=https://mirro-api.onrender.com/api` |
| Backend | `NODE_ENV=production` |
| Backend | `CLIENT_URL=https://mirro-web.onrender.com` |
| Backend | `DATABASE_URL` set to the private Render database URL |
| Backend | `JWT_SECRET` set to a strong random secret |
| Backend | `GEMINI_API_KEY` set privately |

The frontend uses HTTPS and the backend's secure WebSocket endpoint in production.

## 9. Reliability and security considerations

- Keep secrets in environment variables, not in source control.
- Keep the frontend origin allowlist aligned with the deployed site.
- Validate user identity and board permission on the backend for every protected operation.
- Treat invitation tokens as credentials; avoid posting them publicly.
- Configure database backups/retention appropriate to the deployment plan.
- Render free-tier services may sleep when idle, and plan limits/retention can change. Confirm the current provider terms before relying on the demo for long-term availability.
- The manual live checks recorded in the README do not replace automated tests, load testing, a security review or production monitoring.

## 10. Source map

| Concern | Main source locations |
|---|---|
| Frontend app | `client/src/App.tsx` |
| Whiteboard | `client/src/components/BoardCanvas.tsx` |
| Frontend API client | `client/src/services/api.ts` |
| Frontend AI client | `client/src/services/aiService.ts` |
| Backend entry point | `server/src/index.ts` |
| Database configuration | `server/src/config/` |
| SQL schema | `server/src/db/schema.sql` |
| Yjs server | `server/src/realtime/yjsServer.ts` |
| Yjs persistence | `server/src/realtime/yjsPersistence.ts` |
| Backend services | `server/src/services/` |
