import { OAuth2Client } from 'google-auth-library';

/**
 * Google Identity Services: verifying an ID token.
 *
 * The browser obtains an ID token from Google and hands it to this server, which
 * verifies it and then issues VozInsight's own session cookie. Google's token is
 * never stored and never becomes the session — it is proof of identity for one
 * request, exactly like a password is.
 *
 * Why this uses Google's own library rather than decoding the JWT here
 * -------------------------------------------------------------------
 * A JWT is only trustworthy if its signature is checked against the issuer's
 * current public keys. Google rotates those keys, so verification means fetching
 * `https://www.googleapis.com/oauth2/v3/certs`, picking the key named by the
 * token's `kid`, and checking an RS256 signature over the header and payload.
 * Getting any of that wrong is not a degraded feature, it is an authentication
 * bypass: an attacker who can make the server accept an unsigned token can sign
 * in as anyone.
 *
 * `verifyIdToken` does all of it, and additionally checks the audience against our
 * client id and the issuer against Google's, and rejects an expired token. Those
 * three checks are the ones a hand-rolled implementation most often forgets.
 */

let oauthClient;

/**
 * The configured Google OAuth client id, or '' when sign-in is not set up.
 *
 * Read per call rather than captured at import, so a test can set the variable and
 * so a deployment can add the configuration without a code change.
 */
export function getGoogleClientId() {
  return process.env.GOOGLE_CLIENT_ID?.trim() || '';
}

/** True when Google sign-in has been configured and can be offered. */
export function isGoogleSignInConfigured() {
  return getGoogleClientId().length > 0;
}

function notConfiguredError() {
  const error = new Error(
    'Google sign-in is not configured. Set GOOGLE_CLIENT_ID in the server environment.',
  );
  error.statusCode = 503;
  return error;
}

function unverifiedError() {
  const error = new Error('That Google credential could not be verified.');
  error.statusCode = 401;
  return error;
}

/**
 * Verifies a Google ID token and returns the claims VozInsight relies on.
 *
 * Only four claims are read. Anything else in the token — profile data, granted
 * scopes, the `hd` hosted-domain claim — is deliberately ignored, so a change to
 * what Google includes cannot silently change who is allowed in.
 *
 * @param {string} idToken the credential posted by the browser
 * @param {string} [clientId] the audience to require; defaults to the configured one
 * @returns {Promise<{ sub: string, email: string, emailVerified: boolean, name: string }>}
 */
export async function verifyGoogleIdToken(idToken, clientId = getGoogleClientId()) {
  if (!clientId) throw notConfiguredError();
  if (typeof idToken !== 'string' || idToken.trim() === '') throw unverifiedError();

  if (!oauthClient) oauthClient = new OAuth2Client(clientId);

  let ticket;
  try {
    ticket = await oauthClient.verifyIdToken({ idToken: idToken.trim(), audience: clientId });
  } catch {
    // Google's error text describes *why* verification failed. That is useful to a
    // developer and useful to an attacker probing the endpoint, so it is dropped
    // and a single generic answer is returned instead.
    throw unverifiedError();
  }

  const payload = ticket.getPayload();
  if (!payload?.sub) throw unverifiedError();

  return {
    // `sub` is Google's stable, unique identifier for this account at this client.
    // It is the primary key for linking: unlike an email address it cannot be
    // reassigned, and it does not change when the user renames their mailbox.
    sub: String(payload.sub),
    email: typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '',
    // The single most security-relevant claim here. Linking a Google identity to
    // an existing password account is only safe when Google has actually verified
    // that the person controls this address; see `linkOrRefuse` in auth.service.
    emailVerified: payload.email_verified === true,
    name: typeof payload.name === 'string' ? payload.name.trim() : '',
  };
}

/**
 * Resets the memoised client. Tests use this between cases that change the
 * configured client id.
 */
export function resetGoogleClient() {
  oauthClient = undefined;
}
