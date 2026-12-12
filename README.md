# MausCloud API

MausCloud is an authenticated API service hosted on Render and backed by Supabase Postgres and Auth.

## Routes
- `GET /health` — public service health check.
- `GET /v1/me` — authenticated user identity.
- `GET /v1/resources` — list the signed-in user's cloud resources.
- `POST /v1/resources` — create a resource. JSON body: `{ "name": "my resource", "resource_type": "worker", "config": {} }`.

Protected routes require `Authorization: Bearer <Supabase access token>`.

## Local setup
1. Use Node.js 20 or newer.
2. Run `npm install`.
3. Copy `.env.example` to `.env` and set `SUPABASE_URL` and `SUPABASE_ANON_KEY` from the MausCloud Supabase project's API settings.
4. Run `npm start`.

The server forwards the caller's Supabase access token for database requests, so Row Level Security is enforced. No service-role key is used or exposed.

## Render
Build command: `npm install`; start command: `npm start`; health check: `/health`. Set `SUPABASE_URL` and `SUPABASE_ANON_KEY` as service environment variables.
