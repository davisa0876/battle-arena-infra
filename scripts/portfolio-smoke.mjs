#!/usr/bin/env node
// Integration check of the 76techs-portfolio container against the running local stack:
// public pages, /admin routing, the /api/admin proxy, and administrator sign-in with MFA.
//
// Usage (from battle-arena-infra, stack running and migrated):  node scripts/portfolio-smoke.mjs
// Creates a throwaway "support" administrator and player (handles/e-mails start with "e2e") and
// disables the administrator at the end. Needs Node >= 20. Local environment only.

import { spawnSync } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const infraDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const site = process.env.PORTFOLIO_BASE ?? "http://localhost:3002";
const api = process.env.API_BASE ?? "http://localhost:8000";
for (const url of [site, api]) {
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname)) throw new Error(`Local targets only, got ${url}`);
}

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`  FAIL  ${name} — ${error.message}`);
  }
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const get = (path, headers = {}) => fetch(`${site}${path}`, { headers, redirect: "manual" });

// Administrator browser: one cookie jar and the CSRF token from the JSON bodies.
let cookie = null;
let csrf = null;
async function admin(method, path, { json, expect = 200, withCsrf = true, headers = {} } = {}) {
  const h = { Accept: "application/json", "Accept-Language": "en", ...headers };
  if (cookie) h.Cookie = [h.Cookie, `ba_admin_session=${cookie}`].filter(Boolean).join("; ");
  if (json !== undefined) h["Content-Type"] = "application/json";
  if (method !== "GET" && withCsrf && csrf) h["X-CSRF-TOKEN"] = csrf;
  const res = await fetch(`${site}/api/admin${path}`, { method, headers: h, body: json === undefined ? undefined : JSON.stringify(json) });
  const setCookies = res.headers.getSetCookie();
  for (const line of setCookies) {
    const match = /^ba_admin_session=([^;]*)/.exec(line);
    if (match) cookie = match[1];
  }
  const text = await res.text();
  assert(res.status === expect, `${method} ${path} -> ${res.status}, expected ${expect}: ${text.slice(0, 160)}`);
  assert((res.headers.get("content-type") ?? "").includes("json"), `${method} ${path} did not answer JSON`);
  const body = JSON.parse(text);
  csrf = body.data?.csrf_token ?? body.meta?.csrf_token ?? csrf;
  return { body, res, setCookies };
}

function totp(secret) {
  let bits = "";
  for (const c of secret.replace(/=+$/, "")) bits += "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const mac = createHmac("sha1", key).update(counter).digest();
  const offset = mac[mac.length - 1] & 0xf;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

function inApi(args, env = {}) {
  const flags = Object.keys(env).flatMap((k) => ["-e", k]);
  const result = spawnSync("docker", ["compose", "exec", "-T", ...flags, "api", "php", ...args], { cwd: infraDir, encoding: "utf8", env: { ...process.env, ...env } });
  if (result.status !== 0) throw new Error(`php ${args[0]} failed: ${result.stdout}${result.stderr}`);
  return result.stdout;
}

const suffix = randomBytes(5).toString("hex");
const email = `e2e-admin-${suffix}@e2e.battlearena.local`;
const password = randomBytes(18).toString("base64url");

console.log("Public site");
await check("health endpoint", async () => assert((await get("/healthz")).status === 200, "unhealthy"));
await check("prerendered pages keep their own title and content", async () => {
  for (const [path, title] of [["/", "76techs | Data Analyst"], ["/about", "About | 76techs"], ["/services", "Services | 76techs"], ["/blog", "Blog | 76techs"], ["/blog/tdd", "| 76techs"], ["/blog/tdd/", "| 76techs"], ["/blog/tdd/page/2", "| 76techs"], ["/privacy", "Privacy Policy | 76techs"], ["/privacy-animalkidsquiz", "AnimalKidsQuiz Privacy Policy"]]) {
    const res = await get(path);
    const html = await res.text();
    assert(res.status === 200 && html.includes(title) && !html.includes('<div id="app"></div>'), `${path}: ${res.status}`);
    assert(!res.headers.has("x-robots-tag"), `${path} must stay indexable`);
  }
});
await check("SEO files are served; a missing file is 404", async () => {
  assert((await (await get("/robots.txt")).text()).includes("Disallow: /admin"), "robots.txt");
  assert((await get("/sitemap.xml")).status === 200, "sitemap.xml");
  assert((await get("/assets/missing.js")).status === 404, "missing asset");
  assert((await get("/missing.png")).status === 404, "missing file");
});
await check("an unknown URL is an error, not the home page", async () => {
  for (const path of ["/nope", "/blog/nope"]) assert((await get(path)).status === 404, path);
});
await check("administrative routes receive the empty noindex shell", async () => {
  for (const path of ["/admin", "/admin/login", "/admin/game-rules/1"]) {
    const res = await get(path);
    const html = await res.text();
    assert(res.status === 200 && html.includes('<div id="app"></div>') && html.includes("noindex"), `${path}: ${res.status}`);
    assert(res.headers.get("x-robots-tag")?.includes("noindex"), `${path}: header`);
  }
});

console.log("Admin API through the portfolio origin");
await check("CSRF cookie is isolated and not cacheable", async () => {
  const { res, setCookies } = await admin("GET", "/csrf-cookie");
  const line = setCookies.find((c) => c.startsWith("ba_admin_session=")) ?? "";
  assert(/path=\/api\/admin/i.test(line) && /httponly/i.test(line) && /samesite=strict/i.test(line), `cookie attributes: ${line.replace(/=[^;]*/, "=…")}`);
  assert(res.headers.get("cache-control")?.includes("no-store"), "cache-control");
});
await check("API errors keep their status and stay JSON", async () => {
  await admin("GET", "/me", { expect: 401 });
  await admin("POST", "/login", { expect: 419, withCsrf: false, json: { email, password } });
  await admin("GET", "/does-not-exist", { expect: 404 });
  assert((await get("/api/health")).status === 404, "non-admin API paths are not routed here");
});

let created = false;
try {
  await check("create a throwaway support administrator", async () => {
    const script = `require "vendor/autoload.php"; $app = require "bootstrap/app.php"; $app->make(Illuminate\\Contracts\\Console\\Kernel::class)->bootstrap(); app(App\\Application\\Admin\\Auth\\AdminAccountService::class)->create("E2E", getenv("E2E_EMAIL"), getenv("E2E_PASSWORD"), App\\Domain\\Admin\\Enums\\AdminRole::Support);`;
    inApi(["-r", script], { E2E_EMAIL: email, E2E_PASSWORD: password });
    created = true;
  });
  await check("password step requires MFA enrolment and does not sign in", async () => {
    const { body } = await admin("POST", "/login", { json: { email, password } });
    assert(body.data.status === "mfa_enrollment_required", body.data.status);
    await admin("GET", "/me", { expect: 401 });
    const verified = await admin("POST", "/mfa/verify", { json: { code: totp(body.data.enrollment.secret) } });
    assert(verified.body.data.email === email, "signed-in identity");
  });
  await check("signed in with RBAC enforced by the API (403 stays 403)", async () => {
    await admin("GET", "/me");
    await admin("GET", "/dashboard");
    await admin("GET", "/game-rules", { expect: 403 });
  });
  await check("player and administrator sessions are independent", async () => {
    const handle = `e2eadm${suffix}`;
    const secret = `Aa1!${randomBytes(12).toString("base64url")}`;
    const res = await fetch(`${api}/api/register`, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ handle, display_name: handle, email: `${handle}@e2e.battlearena.local`, password: secret, password_confirmation: secret, device_name: "e2e" }),
    });
    assert(res.status === 201, `player registration ${res.status}`);
    const token = (await res.json()).meta.token;
    const asPlayer = await get("/api/admin/me", { Accept: "application/json", Authorization: `Bearer ${token}` });
    assert(asPlayer.status === 401, `player token on admin API: ${asPlayer.status}`);
    const asAdmin = await fetch(`${api}/api/me`, { headers: { Accept: "application/json", Cookie: `ba_admin_session=${cookie}`, Origin: site } });
    assert(asAdmin.status === 401, `admin cookie on player API: ${asAdmin.status}`);
    // Player cookies on the same host must neither break nor reach the admin session.
    await admin("GET", "/me", { headers: { Cookie: "battle_arena_session=player; XSRF-TOKEN=player" } });
  });
  await check("logout ends the session", async () => {
    const old = cookie;
    await admin("POST", "/logout");
    cookie = old;
    await admin("GET", "/me", { expect: 401 });
  });
} finally {
  if (created) await check("disable the throwaway administrator", async () => void inApi(["artisan", "admin:disable", email]));
}

console.log(failed === 0 ? "All portfolio checks passed." : `${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
