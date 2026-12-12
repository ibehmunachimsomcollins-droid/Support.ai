# MausCloud — Private Cloud Control Plane

MausCloud is **your** private cloud control plane for AI agents (including OpenMausBot-style agents).

It runs on **Render** (API) + **Supabase** (Auth + Postgres). You own the data, the pairing flow, and the credentials. Compute nodes (VPS, home server, or a cheap always-on box) register themselves and get pairing codes that work with the phone “Connect a computer” UI.

> This is **not** a full hypervisor farm. It is the authenticated brain that tracks servers, issues one-time pairing codes (`XXXX-XXXX-XXXX`), and mints agent API keys. You attach real machines (or OpenMausBot `serve`) as the workers.

## What you get

| Capability | Endpoint / feature |
|---|---|
| Health | `GET /health` |
| Identity | `GET /v1/me` |
| Resources | `GET/POST /v1/resources` |
| Servers | `GET/POST /v1/servers`, `PATCH /v1/servers/:id`, heartbeat |
| Pairing codes | `POST /v1/pairing-codes` → `XXXX-XXXX-XXXX` + optional link |
| Redeem pairing | `POST /v1/pairing-codes/redeem` |
| Agent credentials | `POST /v1/credentials` (secret shown once), list, revoke |

All `/v1/*` routes (except health/root) require:

```http
Authorization: Bearer <Supabase access token>
```

Row Level Security is enforced: every row is scoped to `auth.uid()`.

## 1. Supabase setup

1. Create a Supabase project (free tier is fine).
2. Open **SQL → New query** and run the full contents of [`supabase/schema.sql`](supabase/schema.sql).
3. In **Project Settings → API**, copy:
   - Project URL → `SUPABASE_URL`
   - `anon` / publishable key → `SUPABASE_ANON_KEY`

Enable Email auth (or the provider you prefer) under **Authentication → Providers**.

## 2. Local run

```bash
npm install
cp .env.example .env
# edit .env with SUPABASE_URL and SUPABASE_ANON_KEY
npm start
```

Optional:

- `PUBLIC_BASE_URL` — used when generating pairing links
- `CORS_ORIGIN` — comma-separated browser origins

## 3. Deploy on Render (free web service)

The repo includes [`render.yaml`](render.yaml).

1. New → Blueprint → connect this GitHub repo (or create a Web Service manually).
2. Build: `npm install` · Start: `npm start` · Health: `/health`
3. Set env vars:
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `PUBLIC_BASE_URL` = your Render URL (e.g. `https://mauscloud-api.onrender.com`)

Render free tier spins down after idle; first request may be slow. For always-on agent work, point agents at a real VPS and use this API only as control plane.

## 4. Pair a computer (matches the mobile UI)

**On the control plane (API):**

```bash
# 1. Create a server record
curl -X POST "$API/v1/servers" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"home-vps","public_url":"https://cloud.example.com","capabilities":["agent","desktop"]}'

# 2. Mint a pairing code (10 min, one-time)
curl -X POST "$API/v1/pairing-codes" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"server_id":"<server-uuid>","ttl_minutes":10}'
```

Response includes:

- `code` → `AB12-CD34-EF56` (paste into the phone field `XXXX-XXXX-XXXX`)
- `pairing_link` → open or scan

**On the phone app screen “Connect a computer”:**

- Paste the link, **or**
- Type host (`cloud.example.com`) + the 12-character code, then **Connect**.

**Redeem (after user confirms):**

```bash
curl -X POST "$API/v1/pairing-codes/redeem" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"code":"AB12-CD34-EF56","device_label":"Pixel 8"}'
```

## 5. Generate credentials for agents (OpenMausBot etc.)

```bash
curl -X POST "$API/v1/credentials" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"openmaus-worker","server_id":"<server-uuid>","scopes":["agent.run"]}'
```

You receive `secret` **once** (e.g. `mc_live_...`). Store it on the worker; the API only keeps a hash.

Revoke:

```bash
curl -X POST "$API/v1/credentials/<id>/revoke" -H "Authorization: Bearer $TOKEN"
```

## 6. Running actual agent compute (recommended path)

MausCloud does **not** replace OpenMausBot’s harness. Practical setup:

1. **Cheap VPS or home box** (Hetzner, Oracle free tier, old PC).
2. Install Node 20+ and run OpenMausBot (or your agent runtime):

   ```bash
   npx openmausbot setup
   npx openmausbot serve --public-url https://your-domain.example
   # or --tunnel / --tailscale / --lan
   ```

3. Register that machine in MausCloud (`POST /v1/servers`) and issue pairing codes from MausCloud so your phone UI stays consistent.
4. Put agent keys from `POST /v1/credentials` into the worker environment.

This way you **own** the control plane and the compute, without paying for proprietary cloud agent seats.

## Security notes

- No service-role key is used by the API; the caller’s JWT is forwarded so RLS applies.
- Pairing codes are single-use and short-lived.
- Agent secrets are hashed (SHA-256); plaintext is returned only at creation.
- Prefer HTTPS in front of everything (Render provides it; for VPS use Caddy/nginx or Cloudflare Tunnel).

## Roadmap ideas (next agent sessions)

- [ ] Public redeem endpoint that does not require the same user JWT (device claim flow)
- [ ] WebSocket / SSE live status for servers
- [ ] Optional Docker Compose that runs API + a minimal agent worker side-by-side
- [ ] QR payload endpoint returning PNG for the phone “Tap to scan” tile

---

Built for people who refuse to keep renting someone else’s brain for their agents.
