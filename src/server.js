const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const { createClient } = require("@supabase/supabase-js");

const app = express();
const port = Number(process.env.PORT || 3000);
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY;

app.disable("x-powered-by");
app.use(helmet());
app.use(cors({ origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(",").map(x => x.trim()) : false }));
app.use(express.json({ limit: "1mb" }));

app.get("/", (_req, res) => res.json({ name: "MausCloud", status: "online", api: "/v1" }));
app.get("/health", (_req, res) => res.status(200).json({ status: "healthy", service: "mauscloud-api" }));

function getUserClient(token) {
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } }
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

app.get("/v1/me", requireAuth, (req, res) => {
  res.json({ id: req.user.id, email: req.user.email ?? null });
});

app.get("/v1/resources", requireAuth, async (req, res) => {
  const { data, error } = await req.supabase
    .from("cloud_resources")
    .select("id,name,resource_type,config,created_at,updated_at")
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
    .insert({ owner_id: req.user.id, name: name.trim(), resource_type: resource_type.trim(), config })
    .select("id,name,resource_type,config,created_at,updated_at")
    .single();
  if (error) return res.status(400).json({ error: error.message });
  res.status(201).json({ resource: data });
});

app.use((err, _req, res, _next) => {
  console.error("Unhandled request error:", err.message);
  res.status(500).json({ error: "Internal server error" });
});

app.listen(port, "0.0.0.0", () => {
  console.log(`MausCloud API listening on port ${port}`);
});
