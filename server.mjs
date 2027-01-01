import { createServer } from "node:http";
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const DATA_FILE = join(ROOT, "data.json");
const TEMP_FILE = join(ROOT, "data.json.tmp");
const ENV_FILE = join(ROOT, ".env");

function loadDotEnv() {
  if (!existsSync(ENV_FILE)) return;
  const content = readFileSync(ENV_FILE, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

if (process.argv.includes("--hash-password")) {
  const flagIndex = process.argv.indexOf("--hash-password");
  const password = process.argv[flagIndex + 1];
  if (!password) {
    console.error('Usage: node server.mjs --hash-password "your-strong-password"');
    process.exit(1);
  }
  console.log(`DAILYSTATUS_PASSWORD_HASH=${hashPassword(password)}`);
  process.exit(0);
}

loadDotEnv();

const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT || 4173);
const TRUST_PROXY = process.env.TRUST_PROXY === "1" || process.env.TRUST_PROXY === "true";
const MAX_BODY_BYTES = 18 * 1024 * 1024;
const MAX_LOGIN_BODY_BYTES = 16 * 1024;
const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
const MOOD_COUNT = 8;

const SESSION_COOKIE = "dailystatus_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const RATE_LIMIT_MAX_ATTEMPTS = 5;

const PASSWORD_HASH = process.env.DAILYSTATUS_PASSWORD_HASH?.trim() || "";
const PLAIN_PASSWORD = process.env.DAILYSTATUS_PASSWORD || "";

if (!PASSWORD_HASH && !PLAIN_PASSWORD) {
  console.error(
    [
      "Refusing to start without a password configured.",
      "Set DAILYSTATUS_PASSWORD_HASH (recommended) or DAILYSTATUS_PASSWORD in your environment or .env file.",
      'Generate a hash with: node server.mjs --hash-password "your-strong-password"',
    ].join("\n"),
  );
  process.exit(1);
}

if (PASSWORD_HASH && !/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/.test(PASSWORD_HASH)) {
  console.error(
    'Invalid DAILYSTATUS_PASSWORD_HASH format. Generate one with: node server.mjs --hash-password "your-strong-password"',
  );
  process.exit(1);
}

const SESSION_KEY = createHmac(
  "sha256",
  process.env.SESSION_SECRET || "dailystatus-session-key-v1",
)
  .update(PASSWORD_HASH || PLAIN_PASSWORD)
  .digest();

const MIME_TYPES = {
  "/": "text/html; charset=utf-8",
  "/index.html": "text/html; charset=utf-8",
  "/styles.css": "text/css; charset=utf-8",
  "/app.js": "text/javascript; charset=utf-8",
};

const SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
};

const loginAttempts = new Map();
let writeQueue = Promise.resolve();

function verifyPassword(candidate) {
  if (typeof candidate !== "string" || !candidate) return false;
  if (PASSWORD_HASH) {
    const [, salt, expectedHex] = PASSWORD_HASH.split("$");
    const expected = Buffer.from(expectedHex, "hex");
    const actual = scryptSync(candidate, salt, 64);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }
  const expected = createHash("sha256").update(PLAIN_PASSWORD).digest();
  const actual = createHash("sha256").update(candidate).digest();
  return timingSafeEqual(expected, actual);
}

function createSessionToken() {
  const expiresAt = Date.now() + SESSION_TTL_MS;
  const nonce = randomBytes(16).toString("hex");
  const payload = `${expiresAt}.${nonce}`;
  const signature = createHmac("sha256", SESSION_KEY).update(payload).digest("hex");
  return `${payload}.${signature}`;
}

function verifySessionToken(token) {
  if (typeof token !== "string") return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [expiresStr, nonce, signatureHex] = parts;
  if (!/^\d+$/.test(expiresStr) || !/^[0-9a-f]{32}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(signatureHex)) {
    return false;
  }
  const expiresAt = Number(expiresStr);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return false;
  const expected = createHmac("sha256", SESSION_KEY).update(`${expiresStr}.${nonce}`).digest();
  const actual = Buffer.from(signatureHex, "hex");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(";")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) continue;
    const name = part.slice(0, eqIndex).trim();
    const value = part.slice(eqIndex + 1).trim();
    if (name) cookies[name] = value;
  }
  return cookies;
}

function isAuthenticated(request) {
  const cookies = parseCookies(request.headers.cookie);
  return verifySessionToken(cookies[SESSION_COOKIE]);
}

function isHttpsRequest(request) {
  if (request.socket.encrypted) return true;
  if (TRUST_PROXY) {
    const proto = String(request.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
    return proto === "https";
  }
  return false;
}

function getClientIp(request) {
  if (TRUST_PROXY && request.headers["x-forwarded-for"]) {
    const forwarded = String(request.headers["x-forwarded-for"]).split(",")[0].trim();
    if (forwarded) return forwarded;
  }
  return request.socket.remoteAddress || "unknown";
}

function isRateLimited(ip) {
  const now = Date.now();
  const record = loginAttempts.get(ip);
  if (!record) return false;
  if (now - record.windowStart > RATE_LIMIT_WINDOW_MS) {
    loginAttempts.delete(ip);
    return false;
  }
  return record.count >= RATE_LIMIT_MAX_ATTEMPTS;
}

function recordFailedLogin(ip) {
  const now = Date.now();
  const record = loginAttempts.get(ip);
  if (!record || now - record.windowStart > RATE_LIMIT_WINDOW_MS) {
    loginAttempts.set(ip, { count: 1, windowStart: now });
  } else {
    record.count += 1;
  }
}

function clearFailedLogins(ip) {
  loginAttempts.delete(ip);
}

function buildSessionCookie(value, maxAgeSeconds, isHttps) {
  const parts = [
    `${SESSION_COOKIE}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttps) parts.push("Secure");
  return parts.join("; ");
}

function sendJson(response, status, payload) {
  response.writeHead(status, {
    ...SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify(payload));
}

function sendRedirect(response, status, location, extraHeaders = {}) {
  response.writeHead(status, {
    ...SECURITY_HEADERS,
    Location: location,
    ...extraHeaders,
  });
  response.end();
}

function isValidDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === date;
}

function validateEntry(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return "Entry must be an object.";
  if (!Number.isInteger(entry.mood) || entry.mood < 0 || entry.mood >= MOOD_COUNT) return "Choose a valid mood color.";
  if (typeof entry.note !== "string" || !entry.note.trim() || entry.note.length > 1200) return "A note of up to 1,200 characters is required.";
  if (!Array.isArray(entry.photos) || entry.photos.length > 5) return "An entry can contain up to five photos.";
  for (const photo of entry.photos) {
    if (typeof photo !== "string") return "Photos must be encoded image data.";
    const match = /^data:image\/(?:jpeg|png|webp|gif);base64,([a-zA-Z0-9+/]+={0,2})$/.exec(photo);
    if (!match || Buffer.from(match[1], "base64").length > MAX_PHOTO_BYTES) return "A photo is invalid or too large.";
  }
  return null;
}

async function readData() {
  const contents = await readFile(DATA_FILE, "utf8");
  const data = JSON.parse(contents);
  if (!data || typeof data !== "object" || !data.entries || typeof data.entries !== "object" || Array.isArray(data.entries)) {
    throw new Error("data.json must contain an entries object.");
  }
  return data;
}

async function readRawBody(request, maxBytes) {
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    if (total > maxBytes) {
      const error = new Error("Request is too large.");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function readRequestBody(request) {
  const raw = await readRawBody(request, MAX_BODY_BYTES);
  try {
    return JSON.parse(raw);
  } catch {
    const error = new Error("Request body must be valid JSON.");
    error.statusCode = 400;
    throw error;
  }
}

async function saveEntry(date, entry) {
  const operation = writeQueue.then(async () => {
    const data = await readData();
    data.entries[date] = entry;
    await writeFile(TEMP_FILE, `${JSON.stringify(data, null, 2)}\n`, "utf8");
    await rename(TEMP_FILE, DATA_FILE);
  });
  writeQueue = operation.catch(() => {});
  await operation;
}

async function handleLogin(request, response) {
  if (request.method === "GET" || request.method === "HEAD") {
    if (isAuthenticated(request)) {
      sendRedirect(response, 302, "/");
      return;
    }
    try {
      const contents = await readFile(join(ROOT, "login.html"));
      response.writeHead(200, {
        ...SECURITY_HEADERS,
        "Content-Type": "text/html; charset=utf-8",
      });
      response.end(request.method === "HEAD" ? undefined : contents);
    } catch (error) {
      console.error("Could not serve login.html:", error);
      response.writeHead(500, { ...SECURITY_HEADERS, "Content-Type": "text/plain; charset=utf-8" });
      response.end("Could not load login page.");
    }
    return;
  }

  if (request.method !== "POST") {
    response.writeHead(405, { ...SECURITY_HEADERS, Allow: "GET, HEAD, POST" });
    response.end("Method not allowed.");
    return;
  }

  const ip = getClientIp(request);
  const contentType = String(request.headers["content-type"] || "").toLowerCase();
  const expectsJson = contentType.includes("application/json");

  if (isRateLimited(ip)) {
    if (expectsJson) {
      sendJson(response, 429, { error: "Too many failed attempts. Please wait 15 minutes." });
    } else {
      sendRedirect(response, 303, "/login?error=rate_limit");
    }
    return;
  }

  let password = "";
  try {
    const raw = await readRawBody(request, MAX_LOGIN_BODY_BYTES);
    if (expectsJson) {
      const parsed = JSON.parse(raw);
      password = typeof parsed?.password === "string" ? parsed.password : "";
    } else {
      const params = new URLSearchParams(raw);
      password = params.get("password") || "";
    }
  } catch (error) {
    if (expectsJson) {
      sendJson(response, error.statusCode || 400, { error: "Invalid login request." });
    } else {
      sendRedirect(response, 303, "/login?error=invalid");
    }
    return;
  }

  if (!verifyPassword(password)) {
    recordFailedLogin(ip);
    if (expectsJson) {
      sendJson(response, 401, { error: "Incorrect password." });
    } else {
      sendRedirect(response, 303, "/login?error=invalid");
    }
    return;
  }

  clearFailedLogins(ip);
  const cookie = buildSessionCookie(
    createSessionToken(),
    Math.floor(SESSION_TTL_MS / 1000),
    isHttpsRequest(request),
  );
  if (expectsJson) {
    response.writeHead(200, {
      ...SECURITY_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Set-Cookie": cookie,
    });
    response.end(JSON.stringify({ authenticated: true }));
  } else {
    sendRedirect(response, 303, "/", { "Set-Cookie": cookie });
  }
}

function handleLogout(request, response) {
  if (request.method !== "POST") {
    response.writeHead(405, { ...SECURITY_HEADERS, Allow: "POST" });
    response.end("Method not allowed.");
    return;
  }
  const expiredCookie = buildSessionCookie("", 0, isHttpsRequest(request));
  sendRedirect(response, 303, "/login", { "Set-Cookie": expiredCookie });
}

async function handleApi(request, response, pathname) {
  if (pathname === "/api/entries" && request.method === "GET") {
    try {
      await writeQueue;
      sendJson(response, 200, await readData());
    } catch (error) {
      console.error("Could not read data.json:", error);
      sendJson(response, 500, { error: "Could not read data.json." });
    }
    return true;
  }

  const match = /^\/api\/entries\/(\d{4}-\d{2}-\d{2})$/.exec(pathname);
  if (!match) return false;
  if (request.method !== "PUT") {
    sendJson(response, 405, { error: "Method not allowed." });
    return true;
  }

  const date = match[1];
  if (!isValidDate(date)) {
    sendJson(response, 400, { error: "Date must be a valid YYYY-MM-DD date." });
    return true;
  }

  try {
    const entry = await readRequestBody(request);
    const validationError = validateEntry(entry);
    if (validationError) {
      sendJson(response, 400, { error: validationError });
      return true;
    }
    await saveEntry(date, {
      mood: entry.mood,
      note: entry.note.trim(),
      photos: entry.photos,
    });
    sendJson(response, 200, { saved: true, date });
  } catch (error) {
    console.error("Could not save check-in:", error);
    sendJson(response, error.statusCode || 500, {
      error: error.statusCode ? error.message : "Could not save data.json.",
    });
  }
  return true;
}

const server = createServer(async (request, response) => {
  const pathname = new URL(request.url, `http://${HOST}`).pathname;

  if (pathname === "/login") {
    await handleLogin(request, response);
    return;
  }

  if (pathname === "/logout") {
    handleLogout(request, response);
    return;
  }

  if (!isAuthenticated(request)) {
    if (pathname.startsWith("/api/")) {
      sendJson(response, 401, { error: "Authentication required." });
      return;
    }
    if (pathname === "/" || pathname === "/index.html") {
      sendRedirect(response, 302, "/login");
      return;
    }
    response.writeHead(401, { ...SECURITY_HEADERS, "Content-Type": "text/plain; charset=utf-8" });
    response.end("Authentication required.");
    return;
  }

  if (pathname.startsWith("/api/")) {
    if (await handleApi(request, response, pathname)) return;
    sendJson(response, 404, { error: "API route not found." });
    return;
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { ...SECURITY_HEADERS, Allow: "GET, HEAD" });
    response.end("Method not allowed.");
    return;
  }

  const contentType = MIME_TYPES[pathname];
  if (!contentType) {
    response.writeHead(404, { ...SECURITY_HEADERS, "Content-Type": "text/plain; charset=utf-8" });
    response.end("Not found.");
    return;
  }

  try {
    const contents = await readFile(join(ROOT, pathname === "/" ? "index.html" : pathname.slice(1)));
    response.writeHead(200, {
      ...SECURITY_HEADERS,
      "Content-Type": contentType,
    });
    response.end(request.method === "HEAD" ? undefined : contents);
  } catch (error) {
    console.error("Could not serve app file:", error);
    response.writeHead(500, { ...SECURITY_HEADERS, "Content-Type": "text/plain; charset=utf-8" });
    response.end("Could not read app file.");
  }
});

server.listen(PORT, HOST, () => {
  console.log(`DailyStatus is running at http://${HOST}:${PORT} (password protection enabled)`);
});
