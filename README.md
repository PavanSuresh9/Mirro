# Mirro — Real-Time Collaborative Whiteboard with an AI Facilitator

**Live application:** https://mirro-web.onrender.com  
**Backend service:** https://mirro-api.onrender.com  
**Source repository:** https://github.com/PavanSuresh9/Mirro

Mirro is a browser-based collaborative whiteboard. Multiple users can work on a shared board, see collaborators' cursors, add and discuss board content, and use an AI facilitator to summarize and organize ideas.

## Core capabilities

- **Accounts and workspaces:** user registration, login, workspaces and board access.
- **Shared whiteboards:** add and edit board objects such as sticky notes, text and shapes.
- **Real-time collaboration:** shared board updates and collaborator awareness/cursors using Yjs over WebSockets.
- **Board sharing:** invitation links with Editor, Commenter and Viewer permissions.
- **Comments and notifications:** comments, mentions and notifications.
- **History:** undo/redo and board version history/snapshots.
- **AI facilitator:** board summaries, note clustering and text-to-diagram generation.
- **Persistence:** PostgreSQL-backed application data and board persistence.

## Technology

| Area | Technology |
|---|---|
| Frontend | React, TypeScript, Vite |
| Canvas / drawing | Konva, React-Konva |
| UI state and routing | Zustand, React Router |
| Backend | Node.js, Express, TypeScript |
| Real-time collaboration | Yjs, y-websocket, WebSockets |
| Database | PostgreSQL |
| Authentication | JSON Web Tokens (JWT), bcryptjs |
| AI features | Gemini API |
| Hosting | Render (Static Site, Web Service and PostgreSQL) |

## Repository structure

```text
Mirro/
├── client/                 # React + TypeScript frontend
│   ├── src/
│   │   ├── components/     # Whiteboard and UI components
│   │   ├── services/       # API and AI service clients
│   │   ├── App.tsx
│   │   └── index.css
│   └── package.json
├── server/                 # Express + TypeScript backend
│   ├── src/
│   │   ├── config/         # Environment and database setup
│   │   ├── db/             # PostgreSQL schema
│   │   ├── realtime/       # Yjs WebSocket and persistence
│   │   ├── routes/
│   │   └── services/
│   └── package.json
├── ARCHITECTURE.md
└── README.md
```

## Run locally

Prerequisites: Node.js (the project uses Node.js 22) and a PostgreSQL database.

1. Clone the repository:

   ```bash
   git clone https://github.com/PavanSuresh9/Mirro.git
   cd Mirro
   ```

2. Install frontend dependencies:

   ```bash
   cd client
   npm install
   ```

3. Configure the frontend environment using `client/.env.example` as a guide. Set `VITE_API_URL` to your local backend API base URL (commonly `http://localhost:5000/api` for the local setup).

4. Start the frontend:

   ```bash
   npm run dev
   ```

5. In a second terminal, install backend dependencies:

   ```bash
   cd server
   npm install
   ```

6. Configure `server/.env` using `server/.env.example` as a guide. Supply your own PostgreSQL connection string, JWT secret, Gemini API key and other required local settings. Never commit `.env` files or share secret values.

7. Start the backend in development mode:

   ```bash
   npm run dev
   ```

The backend initializes the PostgreSQL schema when it starts. Ensure the database is reachable and the frontend's API URL points to the backend you started.

## Production deployment (Render)

The deployed project uses three Render resources:

| Resource | Name | Configuration |
|---|---|---|
| Static Site | `mirro-web` | Root: `client`; Build: `npm ci && npm run build`; Publish: `dist` |
| Web Service | `mirro-api` | Root: `server`; Build: `npm ci --include=dev && npm run build`; Start: `npm start` |
| PostgreSQL | `mirro-db` | PostgreSQL database in the same region as the backend |

Frontend environment variable:

- `VITE_API_URL` — `https://mirro-api.onrender.com/api`

Backend environment variables (set values privately in Render):

- `NODE_ENV` — `production`
- `DATABASE_URL` — Render PostgreSQL Internal Database URL
- `JWT_SECRET` — a strong, unique random secret
- `GEMINI_API_KEY` — your Gemini API key
- `CLIENT_URL` — `https://mirro-web.onrender.com`

Do not put real credentials in this README, source code, screenshots, or Git commits. The repository `.gitignore` excludes `.env` files; keep that protection in place.

## Live verification

The deployed application has been manually exercised with the following flows:

- account registration and login
- workspace and board opening/creation
- sticky-note creation and persistence after refresh
- invitation-based access for a second account
- real-time board updates and collaborator cursors
- comments, mentions and notifications
- AI board summary, note clustering and text-to-diagram generation
- drawing, undo/redo and version history
- mobile layout and interaction checks

These are manual test results, not a claim of formal load testing or a security audit.

## Security and operational notes

- Use strong production secrets and keep them only in the hosting provider's environment-variable settings.
- Do not commit `.env` files, database URLs, API keys, access tokens or passwords.
- Review access-control behavior before sharing sensitive boards.
- The current Render free-tier setup is intended for a hackathon/demo. Free services may sleep when idle and free database availability/retention is subject to Render's current plan terms.

## Documentation

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the main components, data flow and deployment layout.
