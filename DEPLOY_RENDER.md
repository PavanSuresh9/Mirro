# Deploy Mirro to Render

This repository contains two deployable applications: `server` (Node/Express + Yjs WebSocket) and `client` (React/Vite static site). Create a Render Postgres database, a Node web service, and a static site.

## 1. Push this repository to GitHub

Keep `client` and `server` at the repository root. Do not commit `.env` files, API keys, database passwords, or JWT secrets. The Render services below use separate root directories.

## 2. Create Render Postgres

1. In Render, create **New → PostgreSQL**.
2. Choose a database name such as `mirro-db`.
3. Choose **Singapore** as the region.
4. For a temporary hackathon deployment, choose the free plan if it is available to your account.
5. After it becomes available, copy its **Internal Database URL**. Use this only for the backend service in the same Render region.

The server automatically executes `server/src/db/schema.sql` on startup. It creates the application's tables and indexes if they do not already exist.

## 3. Create the backend web service

Create **New → Web Service**, connect the GitHub repository, and use:

- Name: `mirro-api` (or another available name)
- Runtime: Node
- Root Directory: `server`
- Region: **Singapore** (same region as Postgres)
- Build Command: `npm ci && npm run build`
- Start Command: `npm start`
- Health Check Path: `/api/health`
- Plan: Free for a temporary demo, if available

Set these environment variables in the Render service:

| Key | Value |
|---|---|
| `NODE_ENV` | `production` |
| `NODE_VERSION` | `22.18.0` |
| `DATABASE_URL` | The database's **Internal Database URL** |
| `JWT_SECRET` | Generate a unique, long random secret in Render; never put it in Git |
| `GEMINI_API_KEY` | Your Gemini API key, entered privately in Render |
| `CLIENT_URL` | The exact frontend URL, e.g. `https://mirro-web.onrender.com` |

The backend refuses to start in production if `JWT_SECRET` is missing. The CORS allowlist uses `CLIENT_URL`.

After deployment, check `https://YOUR-BACKEND.onrender.com/api/health`. It should return a success JSON response.

## 4. Create the frontend static site

Create **New → Static Site**, connect the same GitHub repository, and use:

- Name: `mirro-web` (or another available name)
- Root Directory: `client`
- Build Command: `npm ci && npm run build`
- Publish Directory: `dist`

Set this build-time environment variable:

| Key | Value |
|---|---|
| `VITE_API_URL` | `https://YOUR-BACKEND.onrender.com/api` |

Replace the hostname with the real backend URL shown by Render. The `/api` suffix is required.

Once the static site is deployed, copy its exact `https://...onrender.com` URL into the backend's `CLIENT_URL` environment variable and redeploy the backend.

## 5. Verify the live app

1. Open the frontend URL and register a new account.
2. Create a workspace and a board. The existing local demo account and local PostgreSQL data are not copied automatically to the new Render database.
3. Verify board load, sticky note creation, refresh persistence, comments, snapshots, AI summary/cluster/diagram, and two-browser collaboration.
4. Open the browser console and confirm the Yjs connection uses `wss://YOUR-BACKEND.onrender.com/collaboration/...` rather than `ws://localhost`.
5. Test `https://YOUR-BACKEND.onrender.com/api/health` again.

## Important free-plan caveats

Render free web services can spin down after inactivity, so the first request may be slow. Render's free Postgres database is temporary and expires after its current free-plan retention period. Use a paid database/service or another persistent managed PostgreSQL option for a long-lived production deployment. Check Render's current plan limits before creating resources.

## Local development remains unchanged

When `VITE_API_URL` is not set, the client defaults to `http://localhost:5000/api` and `ws://localhost:5000/collaboration`. The server continues to support the existing `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, and `DB_PASSWORD` local configuration.
