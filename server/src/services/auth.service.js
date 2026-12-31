import bcrypt from 'bcryptjs';
import User, { AUTH_PROVIDERS } from '../models/User.js';
import { createAuthToken, getJwtSecret } from '../utils/auth.js';
import { verifyGoogleIdToken } from './googleAuth.js';

const BCRYPT_ROUNDS = 12;
const DUMMY_PASSWORD_HASH = '$2b$12$I2dofNLXLCKQUaPKT3wlI.6m9SzluDJHHl7tZTOY6xq.BAHKBH95q';

/** Adds a provider to a user's method list, without duplicating it. */
function addProvider(user, provider) {
  const providers = new Set(user.authProviders || []);
  providers.add(provider);
  user.authProviders = [...providers].filter((method) => AUTH_PROVIDERS.includes(method));
  return user;
}

/**
 * Finds the VozInsight account for a verified Google identity, or creates one.
 *
 * The order these checks run in is the security boundary, so it is worth stating
 * plainly. Linking a Google identity to an existing password account grants that
 * identity everything the password holder has. That is only acceptable when the
 * address itself has been proven to belong to the person at Google — otherwise a
 * user could take over any account whose email they can make Google vouch for.
 *
 * 1. Look up by `googleId`. If the identity is already linked, use that account.
 *    The email is not consulted: a linked identity is authoritative, so a renamed
 *    Gmail address cannot create a second account.
 * 2. Otherwise look up by email.
 *    - No account: create one. There is nothing to take over.
 *    - An account whose email Google has NOT verified: refuse. This is the case
 *      that matters — an unverified Google address is not proof of ownership.
 *    - An account whose email Google HAS verified: link, but only if no other
 *      Google identity already owns this address.
 * 3. A password account that gains Google keeps its password. Nothing is disabled
 *    or replaced, which is why `authProviders` is a list.
 */
export async function findOrCreateUserFromGoogle(claims) {
  const linkedUser = await User.findOne({ googleId: claims.sub });
  if (linkedUser) return { user: linkedUser, created: false };

  const existingUser = await User.findOne({ email: claims.email });

  if (!existingUser) {
    // A name is required by the schema and Google does not guarantee one, so a
    // local-part fallback keeps the profile usable. It is ordinary display text.
    const name = claims.name || claims.email.split('@')[0] || 'VozInsight User';
    let user;
    try {
      user = await User.create({
        name,
        email: claims.email,
        googleId: claims.sub,
        // No passwordHash: the schema's conditional requirement allows a Google
        // account to have none, and none is created.
        authProviders: ['google'],
      });
    } catch (error) {
      // Two requests arriving together could both find no account. The unique
      // index decides the winner, and the loser adopts the stored document.
      if (error.code !== 11000) throw error;
      const winner = await User.findOne({ email: claims.email });
      if (winner) return { user: winner, created: false };
      throw error;
    }
    return { user, created: true };
  }

  if (!claims.emailVerified) {
    // The response deliberately does not reveal whether the account exists or
    // which method it uses. Both answers help someone probing the endpoint.
    const error = new Error(
      'Google has not verified this email address, so it cannot be linked to an existing account.',
    );
    error.statusCode = 403;
    throw error;
  }

  if (existingUser.googleId && existingUser.googleId !== claims.sub) {
    // The address is already linked to a *different* Google identity. Linking a
    // second one would let two separate people sign in to one account, so the
    // first identity keeps it.
    const error = new Error(
      'This email is already linked to another Google account. Sign in with it instead.',
    );
    error.statusCode = 409;
    throw error;
  }

  existingUser.googleId = claims.sub;
  addProvider(existingUser, 'google');
  // A password account keeps its password and its hash. Nothing here clears it.
  await existingUser.save();
  return { user: existingUser, created: false };
}

/**
 * Verifies a Google ID token and issues VozInsight's own session for that account.
 *
 * The same token a password login issues is returned, so the rest of the
 * application — middleware, cookie handling, the /me endpoint, logout — behaves
 * identically whichever method was used. The session is VozInsight's, and ends
 * when it ends; Google's token is discarded once verified.
 */
export async function googleAuthUser({ idToken }) {
  getJwtSecret();
  const claims = await verifyGoogleIdToken(idToken);
  if (!claims.email) {
    const error = new Error('That Google account did not provide an email address.');
    error.statusCode = 401;
    throw error;
  }
  const { user } = await findOrCreateUserFromGoogle(claims);
  return { user, token: createAuthToken(user._id) };
}

export async function registerUser({ name, email, password }) {
  getJwtSecret();
  const existingUser = await User.exists({ email });
  if (existingUser) {
    const error = new Error('An account with this email already exists.');
    error.statusCode = 409;
    throw error;
  }

  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  let user;
  try {
    // The provider list is stated explicitly rather than left to the schema
    // default, so the stored document says which method created it.
    user = await User.create({ name, email, passwordHash, authProviders: ['password'] });
  } catch (error) {
    if (error.code === 11000) {
      const duplicateError = new Error('An account with this email already exists.');
      duplicateError.statusCode = 409;
      throw duplicateError;
    }
    throw error;
  }
  return { user, token: createAuthToken(user._id) };
}

export async function loginUser({ email, password }) {
  getJwtSecret();
  const user = await User.findOne({ email }).select('+passwordHash');
  const passwordMatches = await bcrypt.compare(
    password,
    user?.passwordHash || DUMMY_PASSWORD_HASH,
  );

  if (!user || !passwordMatches) {
    const error = new Error('Invalid email or password.');
    error.statusCode = 401;
    throw error;
  }

  return { user, token: createAuthToken(user._id) };
}
