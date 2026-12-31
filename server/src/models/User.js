import mongoose from 'mongoose';

/**
 * The ways a user can sign in.
 *
 * A user may hold more than one. Someone who registered with a password and later
 * linked Google can sign in either way, and neither method replaces or disables
 * the other — which is why this is a list rather than a single provider field.
 */
export const AUTH_PROVIDERS = Object.freeze(['password', 'google']);

const userSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true,
    minlength: 2,
    maxlength: 80,
  },
  email: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true,
    maxlength: 254,
  },
  passwordHash: {
    type: String,
    // A user who arrived through Google has no password, so the hash cannot be
    // unconditionally required. A password account still must have one: the
    // requirement is conditional on there being no Google identity, so neither
    // method can create an account that cannot be authenticated.
    required: function () { return !this.googleId; },
    select: false,
  },
  googleId: {
    type: String,
    trim: true,
    // Deliberately no default. The field must be *absent* for a password-only
    // account, not null — see the partial index below for why that matters.
  },
  authProviders: {
    type: [String],
    enum: AUTH_PROVIDERS,
    // A function, so every document gets its own array rather than sharing one
    // reference across users.
    default: () => ['password'],
  },
  profilePhotoId: {
    type: mongoose.Schema.Types.ObjectId,
    default: null,
  },
}, {
  timestamps: true,
});

/**
 * One Google identity per account, and one account per Google identity.
 *
 * `partialFilterExpression` rather than `sparse`. A sparse index still indexes a
 * field that is present but null, so two password-only users written with an
 * explicit `googleId: null` would collide on the unique constraint. Restricting
 * the index to documents whose `googleId` is actually a string makes the
 * constraint mean exactly what it says: password-only accounts are simply not
 * part of it.
 */
userSchema.index(
  { googleId: 1 },
  { unique: true, partialFilterExpression: { googleId: { $type: 'string' } } },
);

const User = mongoose.models.User || mongoose.model('User', userSchema);

export default User;
