# Google sign-in

Users can sign in with Google in addition to a password. A password account keeps
working when Google is linked, and the two methods share one account — they are
not alternatives that replace each other.

## Configuration

Two variables, one on each side. Neither is a secret.

| Variable | Where | Meaning |
| --- | --- | --- |
| `GOOGLE_CLIENT_ID` | server | The OAuth client id the ID tokens are verified against |
| `VITE_GOOGLE_CLIENT_ID` | client build | The same client id, used to render Google's button |

Both default to empty. **When neither is set, Google sign-in is simply absent:**
the button is not rendered, the script is not loaded, and the endpoint answers
`503`. A deployment that has not configured it behaves exactly as it did before.

To set it up:

1. Create an OAuth client id of type **Web application** in Google Cloud Console.
2. Add the origins that will host the app to *Authorised JavaScript origins*
   (for example `http://localhost:5173` and the production URL).
3. Set the same id in both variables and rebuild the client.

The client id is public by design — it is embedded in the page and identifies the
application to Google. It is not a credential and must not be treated as one.

### Redirect URIs: none are required

This is worth stating explicitly because the OAuth client id is created in the same
console that asks for them, and leaving the field blank can look like an omission.

Google Identity Services — the rendered button this application uses — is the
**implicit** flow. Google's script produces an ID token in the browser and hands it
to the page's callback; there is no redirect to Google and no redirect back. So:

- **Authorised redirect URIs:** leave empty. Nothing on this application uses them.
- **Authorised JavaScript origins:** required, and this is the one that matters.
  Every origin that renders the button must be listed, or Google refuses to
  initialise on it.

If a future change moves to the authorisation-code flow (server-side exchange of a
`code`), a redirect URI becomes mandatory and this section must be updated then.

### Vercel

The two variables live on different projects, because one is read at build time in
the browser and the other at runtime on the server.

| Project | Variable | Why |
| --- | --- | --- |
| `vozinsight-frontend` | `VITE_GOOGLE_CLIENT_ID` | Inlined into the client bundle at build time |
| `vozinsight-backend` | `GOOGLE_CLIENT_ID` | Read per request by `verifyGoogleIdToken` |

Two consequences that are easy to get wrong:

- **`VITE_` variables are baked in at build time.** Changing one in the dashboard
  does nothing until the frontend is redeployed. A stale bundle keeps the old id —
  or no button at all.
- **The two ids must match.** If they differ, every token fails audience
  verification and the endpoint answers `401` for a correctly configured Google
  account. The symptom is indistinguishable from a bad token, so check the pair
  first when sign-in fails in a deployed environment.

Set them in the Vercel project settings, then redeploy both projects. Neither is a
secret and neither needs the "sensitive" flag.

## How it works

```
browser                         VozInsight server                 Google
───────                         ──────────────────                 ──────
Google's script ── renders button ──►
user completes sign-in ─────────────────────────────────────────►  Google
                                                    ◄── ID token ──┘
onCredential(token) ── POST /auth/google { idToken } ──►
                        verify signature, audience,
                        issuer, expiry  ─────────────►  Google keys
                        find or create the account
                        issue VozInsight session cookie
                        ◄──────────────────────────────
```

The ID token is used once, for that one request. It is never stored, never written
to `localStorage`, and never becomes the session — the session is the same
`vozinsight_token` cookie a password login sets, with the same lifetime, and it
ends when the user logs out.

Verification is delegated to `google-auth-library`'s `verifyIdToken`, which checks
the signature against Google's rotating keys, the audience against our client id,
the issuer, and the expiry. Decoding the JWT locally would skip those checks, so
the library is the only component allowed to decide whether a token is genuine.

## Account linking

This is the part that matters for security, so the rules are stated explicitly.

`sub` — Google's stable identifier for a user — is the primary key for linking,
not the email address. An address can be renamed or reassigned; `sub` cannot.

Given a **verified** token:

1. **Already linked.** Look up by `sub`. If the identity is linked, use that
   account. The email is not consulted, so a renamed Gmail address cannot create
   a second account.
2. **No account.** Create one with `authProviders: ['google']` and no password
   hash. There is nothing to take over.
3. **Email exists, Google has not verified it.** Refuse (`403`). An unverified
   address is not proof of ownership.
4. **Email exists, Google has verified it.** Link the identity, and keep the
   password. Nothing is cleared or replaced.
5. **Email already linked to a different `sub`.** Refuse (`409`). Two identities
   must not be able to open one account.

The refusal in step 3 is the one that prevents account takeover: without it, anyone
who could make Google vouch for an address could sign in to the account that
address already owns.

`authProviders` is stored as a list (`['password', 'google']` when both exist)
because a user may hold more than one method. `passwordHash` is conditionally
required — mandatory unless the account has a Google identity — so neither method
can create an account that cannot be authenticated.

The unique index on `googleId` is a **partial** index
(`partialFilterExpression: { googleId: { $type: 'string' } }`), not a sparse one.
A sparse index still indexes a field that is present but null, so two password-only
users written with an explicit `googleId: null` would collide. Password-only
accounts are simply outside the constraint.

## Rate limiting

`POST /api/auth/google` uses the same limiter as `POST /api/auth/login`:
10 requests per 15 minutes per IP. It is the same kind of endpoint — one that
grants a session — and it accepts a token an attacker can submit repeatedly.

## What is not claimed

- No **passwordless** account can be created by a password reset: the reset flow
  requires an existing hash, so a Google-only account has nothing to reset.
- No **organisational** restrictions: `hd` (hosted domain) is not read, so this is
  sign-in, not SSO.
- No **profile synchronisation**: a name or photo changed at Google is not pulled
  into VozInsight afterwards.
