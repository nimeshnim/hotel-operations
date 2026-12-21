const express = require("express");
const session = require("express-session");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const app = express();

// 1. Cloud port & persistent disk path for db.json
const PORT = process.env.PORT || 3000;
const DB_PATH = process.env.DB_PATH || path.join(__dirname, "data", "db.json");

// Ensure the folder for DB_PATH exists (important for /var/data/db.json on Render)
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

// 2. Trust Render/cloud HTTPS reverse proxy so session cookies work
if (process.env.NODE_ENV === "production") {
  app.set("trust proxy", 1);
}

app.use(express.json());

// 3. Session middleware
app.use(
  session({
    secret: process.env.SESSION_SECRET || "change-this-in-production",
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production"
    }
  })
);

// 4. Default seed data (only written if DB_PATH does not exist yet)
const DEFAULT_DB = {
  settings: {
    staff: [],
    departments: [
      { id: "dept-fo", name: "Front Office" },
      { id: "dept-hk", name: "Housekeeping" },
      { id: "dept-mt", name: "Maintenance" }
    ],
    maintenanceWorks: [
      { id: "mw-plumbing", name: "Plumbing" },
      { id: "mw-electrical", name: "Electrical" },
      { id: "mw-ac", name: "AC / HVAC" }
    ],
    general: {
      propertyName: "The Paddy Field Inn",
      autoRefreshSeconds: 0
    }
  },
  tasks: [],
  issues: []
};

function readDb() {
  if (!fs.existsSync(DB_PATH)) {
    fs.writeFileSync(DB_PATH, JSON.stringify(DEFAULT_DB, null, 2), "utf8");
  }
  return JSON.parse(fs.readFileSync(DB_PATH, "utf8"));
}

function writeDb(data) {
  fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2), "utf8");
}

function requireAuth(req, res, next) {
  if (req.session && req.session.authenticated) return next();
  return res.status(401).json({ error: "Unauthorized" });
}

// Serve static frontend files (index.html, app.js, styles.css)
app.use(express.static(path.join(__dirname, "public")));

// Auth routes
app.post("/api/login", (req, res) => {
  const { username, password } = req.body || {};
  const validUser = process.env.ADMIN_USER || "admin";
  const validPass = process.env.ADMIN_PASS || "paddy@@@6238";
  if (username === validUser && password === validPass) {
    req.session.authenticated = true;
    req.session.user = username;
    return res.json({ ok: true });
  }
  return res.status(401).json({ error: "Invalid credentials" });
});

app.post("/api/logout", (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

app.get("/api/me", (req, res) => {
  res.json({ authenticated: Boolean(req.session && req.session.authenticated) });
});

// State route
app.get("/api/state", requireAuth, (req, res) => {
  res.json(readDb());
});

// Settings CRUD + cascading rename
app.post("/api/settings/:collection", requireAuth, (req, res) => {
  const { collection } = req.params;
  if (!["staff", "departments", "maintenanceWorks"].includes(collection)) {
    return res.status(400).json({ error: "Invalid collection" });
  }
  const db = readDb();
  const item = {
    id: crypto.randomUUID(),
    name: String(req.body.name || "").trim(),
    ...(collection === "staff" ? { department: String(req.body.department || "").trim() } : {})
  };
  db.settings[collection].push(item);
  writeDb(db);
  res.json(item);
});

app.put("/api/settings/:collection/:id", requireAuth, (req, res) => {
  const { collection, id } = req.params;
  if (!["staff", "departments", "maintenanceWorks"].includes(collection)) {
    return res.status(400).json({ error: "Invalid collection" });
  }
  const db = readDb();
  const list = db.settings[collection] || [];
  const target = list.find((x) => x.id === id);
  if (!target) return res.status(404).json({ error: "Not found" });

  const oldName = target.name;
  const newName = String(req.body.name || oldName).trim();
  target.name = newName;
  if (collection === "staff" && req.body.department !== undefined) {
    target.department = String(req.body.department).trim();
  }

  if (collection === "departments" && oldName !== newName) {
    db.settings.staff.forEach((s) => { if (s.department === oldName) s.department = newName; });
    db.tasks.forEach((t) => { if (t.department === oldName) t.department = newName; });
    db.issues.forEach((i) => { if (i.department === oldName) i.department = newName; });
  }
  if (collection === "staff" && oldName !== newName) {
    db.tasks.forEach((t) => { if (t.staff === oldName) t.staff = newName; });
    db.issues.forEach((i) => { if (i.staff === oldName) i.staff = newName; });
  }
  if (collection === "maintenanceWorks" && oldName !== newName) {
    db.issues.forEach((i) => { if (i.maintenanceWork === oldName) i.maintenanceWork = newName; });
  }

  writeDb(db);
  res.json(target);
});

app.delete("/api/settings/:collection/:id", requireAuth, (req, res) => {
  const { collection, id } = req.params;
  if (!["staff", "departments", "maintenanceWorks"].includes(collection)) {
    return res.status(400).json({ error: "Invalid collection" });
  }
  const db = readDb();
  db.settings[collection] = (db.settings[collection] || []).filter((x) => x.id !== id);
  writeDb(db);
  res.json({ ok: true });
});

app.put("/api/settings/general", requireAuth, (req, res) => {
  const db = readDb();
  db.settings.general = {
    propertyName: String(req.body.propertyName || "The Paddy Field Inn").trim(),
    autoRefreshSeconds: Number(req.body.autoRefreshSeconds || 0)
  };
  writeDb(db);
  res.json(db.settings.general);
});

// Tasks CRUD
app.post("/api/tasks", requireAuth, (req, res) => {
  const db = readDb();
  const task = { id: crypto.randomUUID(), ...req.body };
  db.tasks.unshift(task);
  writeDb(db);
  res.json(task);
});

app.patch("/api/tasks/:id", requireAuth, (req, res) => {
  const db = readDb();
  const t = db.tasks.find((x) => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: "Not found" });
  Object.assign(t, req.body);
  writeDb(db);
  res.json(t);
});

app.delete("/api/tasks/:id", requireAuth, (req, res) => {
  const db = readDb();
  db.tasks = db.tasks.filter((x) => x.id !== req.params.id);
  writeDb(db);
  res.json({ ok: true });
});

// Issues CRUD
app.post("/api/issues", requireAuth, (req, res) => {
  const db = readDb();
  const issue = { id: crypto.randomUUID(), ...req.body };
  db.issues.unshift(issue);
  writeDb(db);
  res.json(issue);
});

app.patch("/api/issues/:id", requireAuth, (req, res) => {
  const db = readDb();
  const i = db.issues.find((x) => x.id === req.params.id);
  if (!i) return res.status(404).json({ error: "Not found" });
  Object.assign(i, req.body);
  writeDb(db);
  res.json(i);
});

app.delete("/api/issues/:id", requireAuth, (req, res) => {
  const db = readDb();
  db.issues = db.issues.filter((x) => x.id !== req.params.id);
  writeDb(db);
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`Hotel Operations running on port ${PORT} using ${DB_PATH}`);
});