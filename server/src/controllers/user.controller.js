import { pipeline } from 'node:stream/promises';
import mongoose from 'mongoose';
import { z } from 'zod';
import User from '../models/User.js';
import { toSafeUser } from '../utils/auth.js';

const profileSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  removePhoto: z.enum(['true']).optional(),
}).strict();

function httpError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function getProfilePhotoBucket() {
  return new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'profilePhotos' });
}

function imageContentType(buffer) {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

async function deleteProfilePhoto(photoId) {
  if (!photoId) return;
  try {
    await getProfilePhotoBucket().delete(photoId);
  } catch (error) {
    if (error.code !== 26 && error.codeName !== 'NamespaceNotFound') throw error;
  }
}

async function storeProfilePhoto(request, contentType) {
  const bucket = getProfilePhotoBucket();
  const upload = bucket.openUploadStream(`profile-${request.authUserId}`, {
    metadata: { ownerId: request.authUserId, contentType },
  });
  const stored = new Promise((resolve, reject) => {
    upload.once('finish', resolve);
    upload.once('error', reject);
  });
  upload.end(request.file.buffer);
  await stored;
  return upload.id;
}

export async function getMyProfile(request, response) {
  // See the note in auth.controller: `hasPassword` is derived from `passwordHash`,
  // which is `select: false`, so it must be requested explicitly or every account
  // would report that it has no password.
  const user = await User.findById(request.authUserId).select('+passwordHash');
  if (!user) throw httpError('Authentication required.', 401);
  response.json({ success: true, user: toSafeUser(user) });
}

export async function getMyProfilePhoto(request, response) {
  const user = await User.findById(request.authUserId).select('profilePhotoId');
  if (!user?.profilePhotoId) throw httpError('Profile photo not found.', 404);

  const bucket = getProfilePhotoBucket();
  const [file] = await bucket.find({ _id: user.profilePhotoId, 'metadata.ownerId': request.authUserId }).toArray();
  const contentType = file?.metadata?.contentType;
  if (!file || !['image/jpeg', 'image/png', 'image/webp'].includes(contentType)) {
    throw httpError('Profile photo not found.', 404);
  }

  response.status(200).set({
    'Content-Type': contentType,
    'Content-Length': String(file.length),
    'Cache-Control': 'private, max-age=300',
    'X-Content-Type-Options': 'nosniff',
  });
  try {
    await pipeline(bucket.openDownloadStream(file._id), response);
  } catch (error) {
    if (response.headersSent || response.destroyed) {
      console.error('Profile photo stream failed:', error.message);
      return;
    }
    throw error;
  }
}

export async function updateMyProfile(request, response) {
  const parsed = profileSchema.safeParse(request.body || {});
  if (!parsed.success) {
    throw httpError('Please check the profile information.', 400);
  }
  if (parsed.data.name === undefined && !parsed.data.removePhoto && !request.file) {
    throw httpError('Provide a name or a profile photo change.', 400);
  }
  if (request.file && parsed.data.removePhoto) {
    throw httpError('Choose a photo or remove the current photo, not both.', 400);
  }

  const contentType = request.file ? imageContentType(request.file.buffer) : null;
  if (request.file && (!contentType || contentType !== request.file.mimetype.toLowerCase())) {
    throw httpError('The selected file is not a valid JPG, PNG, or WebP image.', 415);
  }

  const user = await User.findById(request.authUserId).select('+passwordHash');
  if (!user) throw httpError('Authentication required.', 401);
  const previousPhotoId = user.profilePhotoId;
  let newPhotoId = null;

  if (request.file) newPhotoId = await storeProfilePhoto(request, contentType);

  try {
    if (parsed.data.name !== undefined) user.name = parsed.data.name;
    if (newPhotoId) user.profilePhotoId = newPhotoId;
    if (parsed.data.removePhoto) user.profilePhotoId = null;
    await user.save();
  } catch (error) {
    if (newPhotoId) await deleteProfilePhoto(newPhotoId).catch(() => {});
    throw error;
  }

  if (previousPhotoId && (newPhotoId || parsed.data.removePhoto)) {
    await deleteProfilePhoto(previousPhotoId).catch((error) => {
      console.error('Could not remove replaced profile photo:', error.message);
    });
  }
  response.json({ success: true, user: toSafeUser(user) });
}
