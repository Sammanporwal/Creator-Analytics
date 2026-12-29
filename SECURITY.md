# CreatorPulse Security & Production Hardening Guide

This document describes the production architecture, Cloudflare WAF readiness, MongoDB Atlas configuration, secret management, OAuth security controls, and deployment checklist for **CreatorPulse** (privacy-first public YouTube & Instagram analytics with **No Mandatory Login + Optional OAuth**).

> No application is completely invulnerable. Security requires layered controls across edge, origin, database, secrets, and ongoing monitoring.

---

## 1. Architecture Summary

- **Frontend:** React 19 + Vite SPA (zero secrets bundled; strict `no-store` on API responses)
- **Backend:** Express 4 Node.js server (`server.ts`, port `3000`)
- **Database:** MongoDB Atlas via Mongoose (`strictQuery`, `sanitizeFilter`, TLS enforced for SRV/production)
- **Access Model:**
  - **Guest Public Tracking:** Cryptographically random opaque tracking keys (`cp_<32-byte-base64url>`). Only the SHA-256 hash (`trackingOwnerHash`) is stored server-side. Tracking keys are sent via `X-Tracking-Id` request header (or `#track=` hash fragment on restore links, never query strings).
  - **Optional OAuth:** Separate `/api/private/*` router requiring an active, non-expired encrypted OAuth grant. Read-only scopes only. Zero social media passwords collected.

---

## 2. Cloudflare WAF & Reverse-Proxy Readiness

### Required Cloudflare Settings
1. **DNS & Proxy Mode:**
   - Proxy public web records (`@`, `www`) through Cloudflare (**Orange Cloud**).
   - Never expose the raw origin IP in public DNS records (`A`/`AAAA`/`TXT`).
   - Add **CAA** records restricting certificate issuance to your chosen CA (e.g., Let's Encrypt / Google Trust Services).
   - Enable **DNSSEC**.
2. **SSL/TLS & HTTPS:**
   - Set SSL/TLS encryption mode to **Full (strict)**.
   - Install a **Cloudflare Origin CA certificate** on the origin / load balancer (do not use Flexible mode).
   - Enable **Always Use HTTPS** and **Automatic HTTPS Rewrites**.
   - Minimum TLS version: **TLS 1.2** (prefer **TLS 1.3** enabled).
   - Enable **HSTS** in Cloudflare once HTTPS is confirmed across all subdomains (`max-age=31536000; includeSubDomains; preload`).
3. **WAF Managed Rules & Bot Protection:**
   - Enable **Cloudflare Managed Ruleset** and **OWASP Core Ruleset**.
   - Enable **Bot Fight Mode** (or **Super Bot Fight Mode** on Pro/Business plans).
   - Configure custom WAF rule blocking requests with suspicious traversal/operator payloads (`$gt`, `$where`, `__proto__`, `../`) hitting `/api/*`.
4. **Edge Rate Limiting Rules (in addition to origin rate limits):**
   - `/api/public/tracking/session` (`POST`): max **10 req / min / IP**
   - `/api/public/channels/track` (`POST`): max **15 req / min / IP**
   - `/api/contact` (`POST`): max **5 req / min / IP**
   - `/api/private/*`: max **30 req / min / IP**
5. **Origin Firewall & Trusted Headers:**
   - Restrict origin inbound firewall rules on port `80`/`443` exclusively to published Cloudflare IPv4/IPv6 ranges (or Cloudflare Tunnel `cloudflared`).
   - Set `TRUST_CLOUDFLARE_HEADERS=true` **only** after origin traffic is locked strictly behind Cloudflare. Otherwise keep `TRUST_CLOUDFLARE_HEADERS=false`.
   - Set `TRUST_PROXY=1` (or exact hop count) **when** running behind a trusted single-hop reverse proxy (defaults to `false` / fail-closed when unset so direct callers cannot spoof `X-Forwarded-For`), and set `ALLOWED_HOSTS` / `ALLOWED_ORIGINS` to your production domain(s).

---

## 3. Security Headers (Origin-Level)

Configured in `server.ts`:
- `Content-Security-Policy` with **per-request cryptographic nonce** on scripts (`script-src 'self' 'nonce-<nonce>'` in production — zero `unsafe-eval`, zero script `unsafe-inline`). Note: `style-src` includes `'unsafe-inline'` and `https://fonts.googleapis.com` solely for Tailwind/Recharts runtime style attributes and Google Fonts.
- `Strict-Transport-Security: max-age=31536000; includeSubDomains; preload` (production HTTPS only).
- `X-Content-Type-Options: nosniff`.
- `Referrer-Policy: strict-origin-when-cross-origin`.
- `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()`.
- `Cross-Origin-Opener-Policy: same-origin-allow-popups`.
- `Cross-Origin-Resource-Policy: same-origin`.
- `frame-ancestors 'self'` in production (configurable via `CSP_FRAME_ANCESTORS`).
- `X-Robots-Tag: noindex, nofollow` on `/app`, `/app/*`, `/login`, `/register`, and `/api/*`.
- `Cache-Control: no-store` on all `/api/*` responses.
- `X-Powered-By` disabled.

---

## 4. Guest Tracking & Data Retention

- Tracking IDs use 256 bits of CSPRNG entropy (`crypto.randomBytes(32)`).
- Only the SHA-256 digest (`trackingOwnerHash`) is persisted in MongoDB.
- Guest tracking IDs are never accepted in URL query parameters.
- Per-owner cap: **25 tracked channels** maximum (`MAX_TRACKED_CHANNELS_PER_OWNER`).
- Removing a tracked channel cascades deletion of associated `channelSnapshots`, `contentSnapshots`, `contentItems`, and `syncJobs`.
- Automatic MongoDB TTL retention indexes:
  - `trackedChannels`: rolling **180 days** (`expiresAt`)
  - `auditLogs`: **90 days** (`createdAt`)
  - `syncJobs`: **30 days** (`createdAt`)
- Public channel handles are **not** secrets and never unlock private OAuth metrics.

---

## 5. MongoDB Atlas Security & Recovery

1. **Network Access:** Use IP Allowlist containing only your app server static egress IPs, or PrivateLink / VPC Peering. **Never** leave `0.0.0.0/0` enabled in production.
2. **Database User (Least Privilege):**
   - Create a dedicated app user with `readWrite` strictly on the CreatorPulse database only (no `atlasAdmin`, no `dbAdminAnyDatabase`).
   - Use a long random password stored exclusively in your secrets manager (`MONGODB_URI`).
3. **Encryption & TLS:**
   - MongoDB Atlas enforces TLS 1.2+ and encryption at rest by default; `src/server/db/mongoose.ts` also enforces `tls: true` for `mongodb+srv://` and production.
4. **Automated Backups & Recovery Procedure:**
   - Enable **Atlas Cloud Backups** with daily snapshots and continuous point-in-time recovery (PITR) for production clusters.
   - Retain daily snapshots for at least 30 days and weekly snapshots for 12 weeks.
   - **Recovery Drill (run quarterly):**
     1. Restore the latest snapshot into an isolated staging cluster.
     2. Run integrity checks verifying indexes (`trackedChannels`, `connectedAccounts`, `channelSnapshots`, `contentItems`, `contentSnapshots`, `syncJobs`, `auditLogs`).
     3. Verify application startup against the staging URI and confirm `/api/health` returns `200`.
     4. Document Recovery Time Objective (RTO) and Recovery Point Objective (RPO) results.

---

## 6. OAuth Security Readiness (Google & Meta)

Shared primitives live in `src/server/security/oauth.ts`:
- Official authorization endpoints only (no password collection).
- **PKCE (`S256`)** code verifier and challenge generation.
- **HMAC-SHA256 signed `state`** parameter bound to platform and `trackingOwnerHash` with 10-minute expiration.
- Exact **redirect URI** allowlist matching `APP_URL` + exact callback path (`/auth/callback/youtube` or `/auth/callback/instagram`) with HTTPS required in production.
- **Minimum read-only scopes** enforced by `ALLOWED_READONLY_SCOPES`.
- **AES-256-GCM authenticated encryption** with optional AAD binding (`encryptSecret(token, `${ownerHash}:${platform}`)`) for tokens at rest.
- **Revocation / Disconnect** clears `refreshTokenEncrypted` and marks the connection `revoked`.
- Tokens, secrets, and `X-Tracking-Id` values are automatically redacted from structured security logs.

---

## 7. Secret Management & Rotation Procedure

- Keep secrets strictly in your hosting platform's secret manager (never commit `.env` files or prefix private secrets with `VITE_`).
- Use `.env.example` with placeholders only.
- **Generate a strong `TOKEN_ENCRYPTION_KEY`:**
  ```bash
  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
  ```
- **Rotation Procedure:**
  1. **`MONGODB_URI`:** Create a second Atlas DB user with identical `readWrite` permissions, update `MONGODB_URI`, redeploy/restart, confirm connectivity, then delete the old Atlas DB user.
  2. **`YOUTUBE_API_KEY`:** Create a new restricted API key (YouTube Data API v3 only, egress IP restricted), update env var, redeploy, verify, then revoke old key.
  3. **OAuth Client Secrets:** Generate a new secret in Google Cloud / Meta App Dashboard, update env var, redeploy, verify, then remove the old secret.
  4. **`TOKEN_ENCRYPTION_KEY`:** Introduce a new key version (`env-v2`), re-encrypt stored `connectedAccounts` payloads (verifying AAD), update active key version, then retire `env-v1`.

---

## 8. Monitoring & Structured Logging

- `src/server/security/logger.ts` emits single-line JSON security events with automatic redaction of tokens, secrets, cookies, API keys, tracking keys, emails, and message bodies.
- Events tracked: `rate_limit_exceeded`, `nosql_injection_blocked`, `csrf_origin_rejected`, `method_not_allowed`, `malformed_json`, `unauthorized_private_access`, `invalid_tracking_id`, `tracking_limit_reached`, `oauth_state_invalid`, `oauth_redirect_rejected`, `oauth_revoked`, `api_error`, and `suspicious_activity_threshold`.
- Route container stdout/stderr to a log aggregator (e.g., Cloud Logging, Datadog, Grafana Loki) with alerts on spikes in `rate_limit_exceeded`, `nosql_injection_blocked`, `csrf_origin_rejected`, and `suspicious_activity_threshold`.

---

## 9. Production Deployment Checklist

- [ ] `NODE_ENV=production` and `APP_URL=https://<your-domain>` configured.
- [ ] `ALLOWED_HOSTS` and `ALLOWED_ORIGINS` set strictly to production domain(s).
- [ ] `TRUST_PROXY` matches exact reverse-proxy hop count.
- [ ] `TRUST_CLOUDFLARE_HEADERS=true` set **only** when origin firewall restricts traffic to Cloudflare IP ranges.
- [ ] `TOKEN_ENCRYPTION_KEY` set to a 32-byte random hex/base64 secret.
- [ ] MongoDB Atlas IP allowlist restricted, least-privilege user active, Cloud Backups + PITR enabled.
- [ ] Redis TLS (`rediss://`) configured and BullMQ rate limiter upgraded to Redis-backed store before scaling horizontally.
- [ ] Cloudflare SSL/TLS set to **Full (strict)**, Origin CA installed, Managed WAF + OWASP + Bot Fight Mode + Edge Rate Limits enabled.
- [ ] `bun audit` / dependency scan clean in CI.
- [ ] Security headers, rate limits, 401 private guards, 405 method guards, and 400 NoSQLi/CSRF guards verified in staging.
