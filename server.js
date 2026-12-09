import cds from "@sap/cds";
import { seedDevelopmentData } from "./srv/lib/development-data.js";
import { mergeProjectManagerRole } from "./srv/lib/project-role-migration.js";

const SESSION_COOKIE = "teamapp-local-user";
const APP_PATH = "/teamapp/webapp/index.html";

const escapeHtml = (value) => String(value)
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;");

const redirectPath = (value) => value?.startsWith("/teamapp/") ? value : APP_PATH;

cds.on("bootstrap", (app) => {
  if (cds.env.profiles.includes("production") || process.env.NODE_ENV === "production" || !cds.env.profiles.includes("development") || cds.env.requires.auth?.kind !== "mocked") return;

  const users = cds.env.requires.auth.users || {};

  app.get("/local-auth/status", (_req, res) => {
    res.sendStatus(204);
  });

  app.get("/local-auth/login", (req, res) => {
    const redirect = redirectPath(req.query.redirect);
    const selectedUser = req.query.user;

    if (selectedUser && users[selectedUser]) {
      res.cookie(SESSION_COOKIE, selectedUser, {
        httpOnly: true,
        sameSite: "lax"
      });
      return res.redirect(redirect);
    }

    const userOptions = Object.entries(users)
      .map(([id, user]) => `<option value="${escapeHtml(id)}">${escapeHtml(id)} (${escapeHtml((user.roles || []).join(", "))})</option>`)
      .join("");

    res.type("html").send(`<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Select local user</title></head>
  <body>
    <h1>Select local user</h1>
    <form method="get" action="/local-auth/login">
      <input type="hidden" name="redirect" value="${escapeHtml(redirect)}">
      <label for="user">User</label>
      <select id="user" name="user">${userOptions}</select>
      <button type="submit">Sign in</button>
    </form>
  </body>
</html>`);
  });

  app.get("/local-auth/logout", (req, res) => {
    res.clearCookie(SESSION_COOKIE);
    res.redirect(`/local-auth/login?redirect=${encodeURIComponent(redirectPath(req.query.redirect))}`);
  });
});

cds.on("served", async () => {
  await mergeProjectManagerRole();
  const { auth, db } = cds.env.requires;
  const inMemory = [db?.credentials?.database, db?.credentials?.url].includes(":memory:");
  if (!cds.env.profiles.includes("development") || auth?.kind !== "mocked" || db?.kind !== "sqlite" || !inMemory) return;
  await seedDevelopmentData();
});
