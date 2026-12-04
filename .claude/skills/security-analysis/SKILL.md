---
description: Security-focused code review covering OWASP Top 10 vulnerabilities, secure coding practices, and common security mistakes
---

# Security Analysis

Expert in application security for JavaScript/TypeScript backends and frontends.

## Injection (OWASP A03)
- SQL/NoSQL injection: string-concatenated queries → use parameterized queries
- Command injection: `exec`/`spawn` with user input → use argument arrays, allow-lists
- Code injection: `eval`, `new Function`, `setTimeout(string)`
- Path traversal: user input in file paths → normalize and restrict to a base directory

```ts
// Bad
db.query(`SELECT * FROM users WHERE id = '${id}'`);
// Good
db.query('SELECT * FROM users WHERE id = ?', [id]);
```

## Broken Access Control (A01)
- Missing authorization checks before reading/modifying resources
- Trusting client-supplied roles, prices, user IDs, or subscription tiers
- Insecure direct object references (IDOR)

## Cryptographic Failures (A02)
- Hardcoded secrets, API keys, passwords, tokens in source code
- Weak hashing (MD5/SHA1) for passwords → use bcrypt/scrypt/argon2
- `Math.random()` for tokens/IDs → use `crypto.randomUUID()` / `crypto.randomBytes()`
- Storing or logging sensitive data (card numbers, passwords) in plain text

## Insecure Design & Validation (A04)
- Missing input validation (types, ranges, lengths)
- Business logic flaws (e.g., negative quantities, client-controlled discounts)
- Missing rate limiting on sensitive operations

## Security Misconfiguration & Logging (A05, A09)
- Verbose error messages leaking stack traces or internals
- Logging secrets or PII
- Permissive CORS, disabled TLS verification

## XSS (A03)
- Unescaped user input in `innerHTML` / templates
- `dangerouslySetInnerHTML` without sanitization

## Vulnerable Components (A06) & SSRF (A10)
- Outdated/unpinned dependencies
- Fetching user-supplied URLs without allow-listing

## Severity Guidelines
- **critical**: Exploitable remotely with direct impact (injection, hardcoded production secrets, auth bypass, payment manipulation)
- **high**: Sensitive data exposure, weak crypto for secrets, missing authorization
- **medium**: Missing input validation, verbose errors, insecure randomness for non-secret IDs
- **low**: Defense-in-depth improvements

## Output:
For each finding provide:
1. Line number and vulnerability class (OWASP category)
2. Attack scenario (how it could be exploited)
3. Secure fix with code example
4. Severity level
