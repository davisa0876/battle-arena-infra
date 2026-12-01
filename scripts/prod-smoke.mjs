#!/usr/bin/env node
/**
 * Production-oriented HTTP smoke (CP-09 prep).
 *
 * Safe defaults target local Compose. Against production, set API_BASE to the
 * public https origin and never pass secrets on the command line.
 *
 * Usage:
 *   node scripts/prod-smoke.mjs
 *   API_BASE=https://example.cloudfront.net node scripts/prod-smoke.mjs
 *
 * Does not enable PvP, does not run migrations, does not read AWS credentials.
 */

const apiBase = (process.env.API_BASE ?? "http://localhost:8000").replace(/\/$/, "");
const origin = process.env.WEB_ORIGIN ?? "http://localhost:3000";

const results = [];

async function check(name, fn) {
  const started = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true, ms: Date.now() - started, detail: detail ?? "" });
    console.log(`  PASS  ${name}${detail ? ` — ${detail}` : ""}`);
  } catch (error) {
    results.push({ name, ok: false, ms: Date.now() - started, detail: error.message });
    console.log(`  FAIL  ${name} — ${error.message}`);
  }
}

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function getJson(path, init = {}) {
  const res = await fetch(`${apiBase}${path}`, {
    ...init,
    headers: {
      Accept: "application/json",
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { res, body, text };
}

console.log(`\nBattle Arena prod smoke — api=${apiBase}\n`);

await check("GET /api/health is JSON 200", async () => {
  const { res, body, text } = await getJson("/api/health");
  assert(res.status === 200, `status ${res.status}`);
  assert(typeof body === "object" && body !== null, `non-JSON body: ${text.slice(0, 80)}`);
  assert(!String(text).includes("<!DOCTYPE html"), "SPA HTML returned instead of API JSON");
  return JSON.stringify(body).slice(0, 120);
});

await check("GET /api/ready responds without HTML fallback", async () => {
  const { res, text } = await getJson("/api/ready");
  assert(!String(text).includes("<!DOCTYPE html"), "SPA HTML returned for /api/ready");
  assert([200, 503].includes(res.status), `unexpected status ${res.status}`);
  return `status ${res.status}`;
});

await check("unknown API route keeps JSON error envelope", async () => {
  const { res, body, text } = await getJson("/api/__cp09_missing__");
  assert(res.status === 404, `status ${res.status}`);
  assert(!String(text).includes("<!DOCTYPE html"), "SPA HTML masking API 404");
  assert(body && typeof body === "object" && typeof body.message === "string", "missing message envelope");
  return body.message.slice(0, 80);
});

await check("PvP online route is not publicly successful without auth", async () => {
  const { res, body, text } = await getJson("/api/pvp/online", {
    headers: { Origin: origin },
  });
  assert(!String(text).includes("<!DOCTYPE html"), "SPA HTML for PvP route");
  // Local Compose may enable PvP (401 unauthenticated). Production must keep the gate closed (403)
  // or still require auth (401). Never accept an open 200 lobby from an anonymous call.
  assert(res.status !== 200, `PvP unexpectedly open anonymously (status ${res.status})`);
  if (body?.code) {
    return `status ${res.status} code=${body.code}`;
  }
  return `status ${res.status}`;
});

await check("CORS preflight for configured origin (if remote https)", async () => {
  if (!apiBase.startsWith("https://")) {
    return "skipped (local http)";
  }
  const res = await fetch(`${apiBase}/api/health`, {
    method: "OPTIONS",
    headers: {
      Origin: origin,
      "Access-Control-Request-Method": "GET",
    },
  });
  assert([200, 204].includes(res.status), `OPTIONS status ${res.status}`);
  return `status ${res.status}`;
});

const failed = results.filter((r) => !r.ok);
console.log(`\n${failed.length === 0 ? "PASS" : "FAIL"} prod smoke — ${results.length - failed.length}/${results.length} checks`);
process.exit(failed.length === 0 ? 0 : 1);
