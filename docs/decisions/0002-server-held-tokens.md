# 0002: Tokens on the server, not in the browser

**Status:** accepted

## Context

Single-page apps often keep JWTs in `localStorage`, where any injected script can read them. Shop tills run on shared, often unmanaged computers, and browser extensions are common.

## Decision

The browser talks only to the Next.js server. Next.js keeps the access token and refresh token in httpOnly, SameSite=Lax, Secure cookies and calls the API from the server, in server components and server actions. `proxy.ts` swaps an expired access token for a new pair before a page renders.

## Consequences

- Page scripts never see a token, so XSS cannot steal a session, only act within the open page.
- The API stays a plain bearer-token API that mobile apps or integrations can use directly.
- Server actions can be posted directly by a script, so every action passes the user's own token and the API makes every permission decision. The UI hiding a button is never the control.
