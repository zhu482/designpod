# Security Policy

## Reporting a Vulnerability

Please **do not** open public GitHub issues for security vulnerabilities.

Instead, report vulnerabilities privately through GitHub Security Advisories for the repository (or contact the maintainers privately via [designpod.cc](https://designpod.cc)) with:

- A clear description of the vulnerability and its potential impact
- Step-by-step reproduction instructions or a minimal proof of concept
- Any affected endpoints, versions, or configuration conditions

We will acknowledge receipt and work with you on verification and a fix before any public disclosure.

## Built-In Security Architecture

- **Database Role Separation & RLS**: Migrations run under the owner role (`DATABASE_MIGRATION_URL`), while `api` and `worker` connect via the restricted `odb_app` runtime login enforced by PostgreSQL row-level security.
- **Encrypted Credentials at Rest**: Model provider keys, connector secrets, and sensitive tokens are encrypted using `ENCRYPTION_KEY` (and optional KMS/Infisical master-key wrapping).
- **Least-Privilege Container Runtime**: The Docker runtime runs as non-root user `node` with `tini` init and separates database, API, worker, and web proxy responsibilities.
- **Web Proxy & CSP Controls**: The standalone web server enforces host allowlisting (`DESIGNPOD_HOST`, `DESIGNPOD_ALLOWED_HOSTS`), strict Content Security Policy headers, and SSRF checks on outbound fetches.
