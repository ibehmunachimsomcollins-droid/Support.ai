const crypto = require("crypto");
const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const { createClient } = require("@supabase/supabase-js");

const app = express();
const port = Number(process.env.PORT || 3000);
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY;
const publicBaseUrl = (process.env.PUBLIC_BASE_URL || "").replace(/\/$/, "");

app.disable("x-powered-by");
app.use(helmet());
app.use(
  cors({
    origin: process.env.CORS_ORIGIN
      ? process.env.CORS_ORIGIN.split(",").map((x) => x.trim())
      : false,
  })
);
app.use(express.json({ limit: "1mb" }));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function getUserClient(token) {
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
}

async function requireAuth(req, res, next) {
  if (!supabaseUrl || !supabaseAnonKey) {
    return res.status(503).json({ error: "Cloud database configuration is missing" });
  }
  const match = req.headers.authorization?.match(/^Bearer\s+(.+)$/i);
  if (!match) return res.status(401).json({ error: "A Bearer access token is required" });
  const client = getUserClient(match[1]);
  const { data, error } = await client.auth.getUser(match[1]);
  if (error || !data.user) return res.status(401).json({ error: "Invalid or expired access token" });
  req.user = data.user;
  req.supabase = client;
  next();
}

/** Generate a 12-char code formatted as XXXX-XXXX-XXXX (alphanumeric, no ambiguous chars). */
function generatePairingCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I
  let raw = "";
  const bytes = crypto.randomBytes(12);
  for (let i = 0; i < 12; i++) raw += alphabet[bytes[i] % alphabet.length];
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

/** Generate a long-lived agent API key. Returns { plaintext, prefix, hash }. */
function generateAgentKey() {
  const secret = crypto.randomBytes(32).toString("base64url");
  const plaintext = `mc_live_${secret}`;
  const prefix = plaintext.slice(0, 16);
  const hash = crypto.createHash("sha256").update(plaintext).digest("hex");
  return { plaintext, prefix, hash };
}

function minutesFromNow(mins) {
  return new Date(Date.now() + mins * 60 * 1000).toISOString();
}

// ---------------------------------------------------------------------------
// Public routes
// ---------------------------------------------------------------------------

app.get("/", (_req, res) =>
  res.json({
    name: "MausCloud",
    status: "online",
    api: "/v1",
    docs: "See README.md for pairing, servers, and credentials",
  })
);

app.get("/health", (_req, res) =>
  res.status(200).json({ status: "healthy", service: "mauscloud-api" })
);

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

app.get("/v1/me", requireAuth, (req, res) => {
  res.json({ id: req.user.id, email: req.user.email ?? null });
});

// ---------------------------------------------------------------------------
// Resources (existing)
// ---------------------------------------------------------------------------

app.get("/v1/resources", requireAuth, async (req, res) => {
  const { data, error } = await req.supabase
    .from("cloud_resources")
    .select("id,name,resource_type,config,status,created_at,updated_at")
    .order("created_at", { ascending: false });
  if (error) return res.status(400).json({ error: error.message });
  res.json({ resources: data });
});

app.post("/v1/resources", requireAuth, async (req, res) => {
  const { name, resource_type, config = {} } = req.body || {};
  if (typeof name !== "string" || !name.trim() || typeof resource_type !== "string" || !resource_type.trim()) {
    return res.status(400).json({ error: "name and resource_type are required strings" });
  }
  if (typeof config !== "object" || config === null || Array.isArray(config)) {
    return res.status(400).json({ error: "config must be a JSON object" });
  }
  const { data, error } = await req.supabase
    .from("cloud_resources")
    .insert({
      owner_id: req.user.id,
      name: name.trim(),
      resource_type: resource_type.trim(),
      config,
    })
    .select("id,name,resource_type,config,status,created_at,updated_at")
    .single();
  if (error) return res.status(400).json({ error: error.message });
  res.status(201).json({ resource: data });
});

// ---------------------------------------------------------------------------
// Servers — register / list your private compute nodes
// ---------------------------------------------------------------------------

app.get("/v1/servers", requireAuth, async (req, res) => {
  const { data, error } = await req.supabase
    .from("cloud_servers")
    .select("id,name,host,public_url,region,status,capabilities,last_seen_at,metadata,created_at,updated_at")
    .order("created_at", { ascending: false });
  if (error) return res.status(400).json({ error: error.message });
  res.json({ servers: data });
});

app.post("/v1/servers", requireAuth, async (req, res) => {
  const { name, host, public_url, region, capabilities = [], metadata = {} } = req.body || {};
  if (typeof name !== "string" || !name.trim()) {
    return res.status(400).json({ error: "name is required" });
  }
  const { data, error } = await req.supabase
    .from("cloud_servers")
    .insert({
      owner_id: req.user.id,
      name: name.trim(),
      host: host || null,
      public_url: public_url || null,
      region: region || null,
      capabilities: Array.isArray(capabilities) ? capabilities : [],
      metadata: typeof metadata === "object" && metadata ? metadata : {},
      status: "pairing",
    })
    .select("id,name,host,public_url,region,status,capabilities,last_seen_at,metadata,created_at,updated_at")
    .single();
  if (error) return res.status(400).json({ error: error.message });
  res.status(201).json({ server: data });
});

app.patch("/v1/servers/:id", requireAuth, async (req, res) => {
  const allowed = ["name", "host", "public_url", "region", "status", "capabilities", "metadata"];
  const patch = {};
  for (const key of allowed) {
    if (req.body && req.body[key] !== undefined) patch[key] = req.body[key];
  }
  if (Object.keys(patch).length === 0) {
    return res.status(400).json({ error: "No updatable fields provided" });
  }
  if (patch.status === "online") patch.last_seen_at = new Date().toISOString();

  const { data, error } = await req.supabase
    .from("cloud_servers")
    .update(patch)
    .eq("id", req.params.id)
    .select("id,name,host,public_url,region,status,capabilities,last_seen_at,metadata,created_at,updated_at")
    .single();
  if (error) return res.status(400).json({ error: error.message });
  res.json({ server: data });
});

// Heartbeat so the control plane knows a node is alive
app.post("/v1/servers/:id/heartbeat", requireAuth, async (req, res) => {
  const { data, error } = await req.supabase
    .from("cloud_servers")
    .update({ status: "online", last_seen_at: new Date().toISOString() })
    .eq("id", req.params.id)
    .select("id,status,last_seen_at")
    .single();
  if (error) return res.status(400).json({ error: error.message });
  res.json({ server: data });
});

// ---------------------------------------------------------------------------
// Pairing codes — power the phone "Connect a computer" screen
// ---------------------------------------------------------------------------

app.post("/v1/pairing-codes", requireAuth, async (req, res) => {
  const { server_id, purpose = "connect_computer", ttl_minutes = 10 } = req.body || {};
  const code = generatePairingCode();
  const expires_at = minutesFromNow(Math.min(Math.max(Number(ttl_minutes) || 10, 1), 60));

  let pairing_link = null;
  if (publicBaseUrl) {
    pairing_link = `${publicBaseUrl}/pair#code=${code}`;
  } else if (req.body?.base_url) {
    pairing_link = `${String(req.body.base_url).replace(/\/$/, "")}/pair#code=${code}`;
  }

  const { data, error } = await req.supabase
    .from("pairing_codes")
    .insert({
      owner_id: req.user.id,
      server_id: server_id || null,
      code,
      pairing_link,
      purpose,
      expires_at,
    })
    .select("id,code,pairing_link,purpose,expires_at,server_id,created_at")
    .single();
  if (error) return res.status(400).json({ error: error.message });

  res.status(201).json({
    pairing: data,
    // UI-friendly fields matching the mobile screenshot
    server_hint: "cloud.example.com",
    code_display: data.code,
    instructions:
      "Copy the link on your computer and paste it here, or type the server host and the 12-character code.",
  });
});

app.get("/v1/pairing-codes", requireAuth, async (req, res) => {
  const { data, error } = await req.supabase
    .from("pairing_codes")
    .select("id,code,pairing_link,purpose,expires_at,used_at,used_by_device,server_id,created_at")
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) return res.status(400).json({ error: error.message });
  res.json({ pairing_codes: data });
});

// Redeem a pairing code (called by the phone / desktop after user enters code)
app.post("/v1/pairing-codes/redeem", requireAuth, async (req, res) => {
  const { code, device_label } = req.body || {};
  if (typeof code !== "string" || !code.trim()) {
    return res.status(400).json({ error: "code is required" });
  }
  const normalized = code.trim().toUpperCase();

  const { data: rows, error: findErr } = await req.supabase
    .from("pairing_codes")
    .select("id,code,pairing_link,purpose,expires_at,used_at,server_id,owner_id")
    .eq("code", normalized)
    .limit(1);
  if (findErr) return res.status(400).json({ error: findErr.message });
  const row = rows?.[0];
  if (!row) return res.status(404).json({ error: "Invalid pairing code" });
  if (row.used_at) return res.status(410).json({ error: "Pairing code already used" });
  if (new Date(row.expires_at) < new Date()) {
    return res.status(410).json({ error: "Pairing code expired" });
  }
  // Only the owner (or a future multi-user flow) may redeem for now
  if (row.owner_id !== req.user.id) {
    return res.status(403).json({ error: "This code belongs to another account" });
  }

  const { data: updated, error: updErr } = await req.supabase
    .from("pairing_codes")
    .update({
      used_at: new Date().toISOString(),
      used_by_device: typeof device_label === "string" ? device_label.slice(0, 128) : null,
    })
    .eq("id", row.id)
    .select("id,code,server_id,purpose,used_at")
    .single();
  if (updErr) return res.status(400).json({ error: updErr.message });

  // Mark linked server online if present
  if (row.server_id) {
    await req.supabase
      .from("cloud_servers")
      .update({ status: "online", last_seen_at: new Date().toISOString() })
      .eq("id", row.server_id);
  }

  res.json({
    ok: true,
    pairing: updated,
    message: "Device paired successfully. You can now use this computer from the app.",
  });
});

// ---------------------------------------------------------------------------
// Agent credentials — generate keys agents (OpenMausBot etc.) need
// ---------------------------------------------------------------------------

app.get("/v1/credentials", requireAuth, async (req, res) => {
  const { data, error } = await req.supabase
    .from("agent_credentials")
    .select("id,name,key_prefix,scopes,expires_at,revoked_at,last_used_at,server_id,created_at")
    .order("created_at", { ascending: false });
  if (error) return res.status(400).json({ error: error.message });
  res.json({ credentials: data });
});

app.post("/v1/credentials", requireAuth, async (req, res) => {
  const { name, server_id, scopes = ["agent.run"], ttl_days } = req.body || {};
  if (typeof name !== "string" || !name.trim()) {
    return res.status(400).json({ error: "name is required" });
  }
  const { plaintext, prefix, hash } = generateAgentKey();
  let expires_at = null;
  if (ttl_days != null) {
    const days = Math.min(Math.max(Number(ttl_days) || 0, 1), 3650);
    expires_at = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
  }

  const { data, error } = await req.supabase
    .from("agent_credentials")
    .insert({
      owner_id: req.user.id,
      server_id: server_id || null,
      name: name.trim(),
      key_prefix: prefix,
      key_hash: hash,
      scopes: Array.isArray(scopes) ? scopes : ["agent.run"],
      expires_at,
    })
    .select("id,name,key_prefix,scopes,expires_at,server_id,created_at")
    .single();
  if (error) return res.status(400).json({ error: error.message });

  // Plaintext returned ONLY once
  res.status(201).json({
    credential: data,
    secret: plaintext,
    warning: "Store this secret now. It will not be shown again.",
  });
});

app.post("/v1/credentials/:id/revoke", requireAuth, async (req, res) => {
  const { data, error } = await req.supabase
    .from("agent_credentials")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", req.params.id)
    .select("id,name,key_prefix,revoked_at")
    .single();
  if (error) return res.status(400).json({ error: error.message });
  res.json({ credential: data });
});

// ---------------------------------------------------------------------------
// Error handler + start
// ---------------------------------------------------------------------------

app.use((err, _req, res, _next) => {
  console.error("Unhandled request error:", err.message);
  res.status(500).json({ error: "Internal server error" });
});

app.listen(port, "0.0.0.0", () => {
  console.log(`MausCloud API listening on port ${port}`);
});
