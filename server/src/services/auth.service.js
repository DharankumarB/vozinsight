import bcrypt from 'bcryptjs';
import User from '../models/User.js';
import { createAuthToken, getJwtSecret } from '../utils/auth.js';

const BCRYPT_ROUNDS = 12;
const DUMMY_PASSWORD_HASH = '$2b$12$I2dofNLXLCKQUaPKT3wlI.6m9SzluDJHHl7tZTOY6xq.BAHKBH95q';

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
    user = await User.create({ name, email, passwordHash });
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
