# Security Model

Security is a core pillar of Cognitive Chat. We implement multiple layers of
defense to protect user data and ensure system integrity.

## Authentication & Authorization

- **OAuth2 Integration:** Supports Google, Microsoft, and GitHub login.
- **Session Security:** Signed cookies with HttpOnly and Secure flags.
- **Admin Roles:** Restricted access to system management APIs.

## Data Protection

- **Encryption at Rest:** Ensure your PostgreSQL instance is configured with
  disk encryption.
- **Secret Management:** Secrets are managed via `.env` files (never committed)
  or environment variables in production.
- **SQL Injection Prevention:** Use of parameterized queries and ORM (Entra ID /
  Deno KV / PG drivers).

## AI Safety & Sandboxing

- **DGM Sandbox:** Code generated or executed by Darwin Gödel Machine runs in
  isolated Deno/Docker containers with limited permissions.
- **Prompt Injection:** Input sanitization and system message hardening.

## Network Security

- **CORS:** Strict Cross-Origin Resource Sharing policies enabled in the Deno
  backend.
- **Rate Limiting:** (Planned) Protections against brute force and DDoS attacks.
- **TLS/SSL:** All production traffic should be served over HTTPS.

## Reporting Vulnerabilities

Please see our [Security Policy](../../SECURITY.md) for instructions on how to
report a security concern privately.
