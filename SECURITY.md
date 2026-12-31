# CreatorPulse Security & Production Hardening Guide

This document describes the production architecture, environment configuration, encryption key rotation, Redis distributed rate limiting, MongoDB Atlas security/transactions, Cloudflare WAF readiness, and deployment checklist for **CreatorPulse** (privacy-first public YouTube & Instagram analytics with **No Mandatory Login + Optional OAuth**).

> No application is completely invulnerable. Security requires layered controls across edge, origin, database, secrets, and ongoing monitoring.

---

## 1. Architecture Summary

- **Frontend:** React 19 + Vite 8 SPA (zero secrets bundled; `Cache-Control: no-store` on API responses)
- **Backend:** Node.js + Express 4 server (`server.ts` compiled to `server.js` via `npm run build:server` for `node server.js`)
- **Database:** MongoDB Atlas via Mongoose (`strictQuery`, `sanitizeFilter`, TLS enforced for SRV/production, atomic multi-document transactions for cascade deletes)
- **Distributed Rate Limiting:** Redis (`ioredis`) with atomic Lua fixed-window counters and fail-closed outage handling for sensitive operations
- **Access Model (Phase 1 isolated):**
  - **Guest Public Tracking (`/api/public/*`):** Opaque `cp_...` keys sent via `X-Tracking-Id` (SHA-256 hashed server-side; never valid for private routes).
  - **Private OAuth Sessions (`/api/private/*`):** Independent `cps_...` 256-bit tokens delivered exclusively via `HttpOnly` cookies (`__Host-cp_session` with `Secure; SameSite=None; Partitioned; Path=/` in production/HTTPS), hashed in `privateSessions`, with rotation and revocation. Google YouTube OAuth is implemented and live-ready; Meta Instagram API with Unified Login (`graph.facebook.com/v27.0`, Facebook Login for Business `config_id`) is implemented and activates when `META_APP_ID`, `META_APP_SECRET`, and numeric `META_LOGIN_CONFIG_ID` are configured.

---

## 2. Environment Variable Configuration Guide

Required in `NODE_ENV=production` (startup fails fast if missing or invalid):

| Variable | Requirement | Purpose |
|---|---|---|
| `NODE_ENV` | `production` | Enables strict startup validation, production CSP, HSTS, Secure cookies, and TLS checks. |
| `APP_URL` | Exact `https://` origin (no path, no localhost) | Canonical SEO tags, `sitemap.xml`, `robots.txt`, CSRF checks, and OAuth redirect URI validation. |
| `ALLOWED_HOSTS` | Comma-separated exact hostnames (no `*`) | Prevents `Host` header poisoning. |
| `ALLOWED_ORIGINS` | Comma-separated exact `https://` origins (no `*`) | Strict browser CSRF `Origin` allowlist for state-changing API requests. |
| `TOKEN_ENCRYPTION_KEY` | 32-byte hex (64 chars) or base64 | Required unless `TOKEN_ENCRYPTION_KEYS` is set. No ephemeral fallback in production. |

Recommended / Optional:

| Variable | Purpose |
|---|---|
| `TOKEN_ENCRYPTION_KEYS` | Multi-version key ring (`v2:<key>,v1:<key>` or JSON `{"v2":"<key>","v1":"<key>"}`) for zero-downtime key rotation. |
| `TOKEN_ENCRYPTION_ACTIVE_VERSION` | Active key version label used for all new encryptions. |
| `SIGNING_SECRET_KEY` | Separate 32-byte key for HMAC-SHA256 signing (must differ from encryption keys). |
| `MONGODB_URI` | MongoDB Atlas SRV URI (`mongodb+srv://...`) using a least-privilege database user. |
| `REDIS_URL` | Redis TLS URI (`rediss://...`) for distributed rate limiting (and future BullMQ). |
| `TRUST_PROXY` | Set to exact hop count (`1`) behind a reverse proxy. Defaults to `false` (fail-closed). |
| `TRUST_CLOUDFLARE_HEADERS` | Set `true` **only** when origin inbound ports are strictly locked to Cloudflare IP ranges. |
| `CSP_FRAME_ANCESTORS` | Optional override for CSP `frame-ancestors` (defaults to `'self'` in production). |
| `REQUEST_TIMEOUT_MS` | HTTP request timeout (`3000`–`60000`, default `15000`). |
| `YOUTUBE_API_KEY` | Server-side YouTube Data API v3 key (optional). |
| `YOUTUBE_CLIENT_ID` / `YOUTUBE_CLIENT_SECRET` | Optional Google OAuth credentials for YouTube Connected Analytics (`youtube.readonly`, `yt-analytics.readonly`). |
| `META_APP_ID` / `META_APP_SECRET` | Optional Meta App credentials from *App settings → Basic* for Instagram API with Unified Login (`graph.facebook.com`, read-only `instagram_basic` & `instagram_manage_insights`). Requires a Meta Business Portfolio (no Facebook Page required). |
| `META_LOGIN_CONFIG_ID` | Numeric Configuration ID from *API setup with Unified login* (General, System-user access token / SUAT, Instagram account asset). Token type is verified conditionally via Meta's response and `/debug_token`. Legacy `ig_long_lived` tokens are rejected with `reauth_required`. |
| `META_REDIRECT_URI` | Optional explicit Meta Unified Login callback URL override; defaults to `${APP_URL}/auth/callback/instagram`. |
| `INSTAGRAM_API_VERSION` | Optional Meta Graph API version override (`vXX.0`, default `v27.0`). |

---

## 3. Encryption Key Rotation Guide

`src/server/security/crypto.ts` supports versioned AES-256-GCM key rings with optional AAD binding (`${sessionOwnerId}:${platform}`). Encryption and signing keys are always distinct (dedicated `SIGNING_SECRET_KEY` or HKDF-derived signing key).

### Generate a 32-byte key
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### Zero-Downtime Rotation Steps
1. Generate a new 32-byte key (`v2`).
2. Update server secrets keeping the old key (`v1`) for decryption:
   - `TOKEN_ENCRYPTION_KEYS="v2:<NEW_KEY>,v1:<OLD_KEY>"`
   - `TOKEN_ENCRYPTION_ACTIVE_VERSION="v2"`
3. Deploy/restart. All **new** encryptions use `v2`; existing `v1` tokens continue decrypting seamlessly.
4. Run a background maintenance job calling `reencryptSecret(payload, aad)` on each stored `connectedAccounts` token document and persisting the returned `v2` payload.
5. Verify zero remaining documents reference `keyVersion: "v1"`.
6. Remove `v1` from `TOKEN_ENCRYPTION_KEYS` and redeploy.

**Signing key rotation:** Update `SIGNING_SECRET_KEY` during a low-traffic window; short-lived OAuth `state` parameters expire within 10 minutes. Never reuse an encryption key as `SIGNING_SECRET_KEY`.

---

## 4. Redis Security Configuration Guide

- Use **TLS (`rediss://`)** in production (plain `redis://` triggers a startup warning in production).
- Enable Redis **AUTH / ACL** with a dedicated least-privilege app user restricted to key prefixes `cp:rl:*` (rate limiting), `cp:yt:v1:*` (hashed owner-scoped YouTube cache), and `cp:ig:v1:*` (hashed owner-scoped Instagram cache).
- Place Redis inside a private VPC / subnet — never expose port `6379`/`6380` to the public internet.
- **Rate-Limit Policies & Outage Handling:**
  - `api_global`: 120/min (`failClosed: false` — degrades to bounded non-evicting local limiter)
  - `public_read`: 60/min (`failClosed: false`)
  - `public_write`: 15/min (`failClosed: true` -> `503` on Redis outage)
  - `public_session_create`: 10/min (`failClosed: true` -> `503`)
  - `contact_form`: 5/min (`failClosed: true` -> `503`)
  - `private_api`: 30/min (`failClosed: true` -> `503`)
  - `private_auth_sensitive` (authorize/logout): 10/min (`failClosed: true` -> `503`)
  - `destructive_ops` / `private_destructive_ops`: 10/min (`failClosed: true` -> `503`)
- Raw Redis errors, hosts, and credentials are never logged or returned to clients.

---

## 5. MongoDB Atlas Security & Integrity Guide

1. **Network Access:** Restrict IP Allowlist strictly to server egress IPs or VPC Peering / PrivateLink. Never allow `0.0.0.0/0` in production.
2. **Least-Privilege User:** Grant `readWrite` strictly on the CreatorPulse database only.
3. **TLS & Query Safety:** `src/server/db/mongoose.ts` enforces `strictQuery: true`, `sanitizeFilter: true`, URI scheme checks, and `tls: true` for `mongodb+srv://` and production.
4. **Transactions:** `src/server/db/transactions.ts` executes tracked-channel removal and cascading deletes of `channelSnapshots`, `contentSnapshots`, `contentItems`, `syncJobs`, and `auditLogs` inside a multi-document MongoDB transaction (requires replica set / Atlas).
5. **Ownership Isolation:** `trackedChannels` use `trackingOwnerHash`; `connectedAccounts` and `privateSessions` use independent `sessionOwnerId`.
6. **TTL Retention Indexes:**
   - `privateSessions.expiresAt` (`expireAfterSeconds: 0`)
   - `trackedChannels.expiresAt` (`expireAfterSeconds: 0`, 180-day rolling)
   - `contactInquiries.createdAt` (180 days)
   - `auditLogs.createdAt` (90 days)
   - `syncJobs.createdAt` (30 days)
7. **Automated Backups & Recovery Drill:** Enable Atlas Cloud Backups + continuous point-in-time recovery (PITR). Run quarterly restore drills into an isolated staging cluster and verify indexes + `/api/health`.

---

## 6. Cloudflare WAF & Reverse-Proxy Readiness

1. Proxy `@` and `www` through Cloudflare (Orange Cloud); hide raw origin IP; add **CAA** records; enable **DNSSEC**.
2. SSL/TLS mode: **Full (strict)** with a Cloudflare Origin CA certificate, TLS 1.2+, Always Use HTTPS, and HSTS.
3. Enable **Cloudflare Managed Ruleset**, **OWASP Core Ruleset**, and **Bot Fight Mode**.
4. Mirror edge rate-limit rules for `/api/public/tracking/session`, `/api/public/channels/track`, `/api/contact`, and `/api/private/*`.
5. Lock origin firewall ports `80`/`443` strictly to published Cloudflare IP ranges (or Cloudflare Tunnel) **before** enabling `TRUST_CLOUDFLARE_HEADERS=true`.

---

## 7. Production Build & Startup

```bash
npm run build:all   # Builds Vite frontend (dist/) + bundles server.ts -> server.js
npm run start       # Runs: node server.js (strict env check + graceful shutdown)
```

`server.ts` attaches `SIGTERM`, `SIGINT`, `unhandledRejection`, and `uncaughtException` handlers to close HTTP, MongoDB, and Redis connections cleanly.

---

## 8. Production Deployment Checklist

- [ ] `NODE_ENV=production`, `APP_URL=https://<domain>`, `ALLOWED_HOSTS`, and `ALLOWED_ORIGINS` configured.
- [ ] `TOKEN_ENCRYPTION_KEYS` / `TOKEN_ENCRYPTION_KEY` (32-byte) and separate `SIGNING_SECRET_KEY` set in secrets manager.
- [ ] `TRUST_PROXY` matches exact reverse-proxy hop count (`1` for single proxy/Cloud Run).
- [ ] `TRUST_CLOUDFLARE_HEADERS=true` set **only** after origin firewall restricts traffic to Cloudflare IP ranges.
- [ ] `MONGODB_URI` points to Atlas replica set with IP allowlist, least-privilege user, TLS, and PITR backups enabled.
- [ ] `REDIS_URL` uses TLS (`rediss://`) with ACL auth inside private networking.
- [ ] Cloudflare SSL/TLS **Full (strict)**, Managed WAF, OWASP ruleset, Bot Fight Mode, and edge rate limits active.
- [ ] CI runs `npm run lint`, `npm run build:all`, dependency audit (once lockfile is committed), and all 12 test suites under `src/server/security/__tests__/*.test.ts`.
- [ ] External log aggregation & alerting configured for `rate_limit_exceeded`, `redis_outage_fail_closed`, `cross_account_access_denied`, `nosql_injection_blocked`, and `suspicious_activity_threshold`.
