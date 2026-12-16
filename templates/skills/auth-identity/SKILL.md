---json
{
  "schema": 1,
  "name": "auth-identity",
  "description": "Use when designing or reviewing authentication, authorization, sessions, tokens, SSO, MFA or multi-tenancy.",
  "version": "0.1.0",
  "owner": "smsai",
  "references": [],
  "triggers": {
    "keywords": [
      "authentication",
      "authorization",
      "oauth",
      "oidc",
      "jwt",
      "session",
      "sso",
      "mfa"
    ],
    "paths": []
  }
}
---
# auth-identity

## Rules
- Use a vetted library or identity provider; never write your own cryptography, password hashing or token format.
- Passwords: slow salted hashing (Argon2id, scrypt or bcrypt); breach checks and rate limits; never store or log plaintext.
- Sessions: server-side session ids in `HttpOnly`, `Secure`, `SameSite` cookies, rotated at login, with idle and absolute timeouts and server-side revocation.
- JWT: short-lived access tokens, validate signature, issuer, audience, expiry and algorithm (never accept `none` or a client-chosen algorithm); refresh tokens rotate and are revocable; do not put sensitive data in the payload.
- OAuth 2.1 and OIDC: authorisation code with PKCE for public clients and browsers; client credentials for service-to-service; device code for limited-input devices; exact redirect URI matching; no implicit flow.
- Token storage: web apps prefer HttpOnly cookies over script-readable storage; mobile uses the OS secure store.
- Authorization is checked server-side on every request, by resource, not only at the route. Choose RBAC for fixed roles, ABAC for attribute rules, ReBAC for relationships. Deny by default.
- Multi-tenancy: derive the tenant from the verified identity, never from client input; enforce it in every query.
- MFA and passkeys for sensitive accounts; recovery flows are part of the attack surface.
- Log authentication events without logging credentials or tokens.

## Common mistakes
Trusting client-sent roles or ids; missing object-level checks (IDOR); long-lived tokens; open redirects in login flows.

## References

None yet. Per-topic references are added in a later release; use the rules above and the project's own conventions.
