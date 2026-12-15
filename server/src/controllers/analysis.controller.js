import mongoose from 'mongoose';
import { z } from 'zod';
import { answerDatasetQuestion } from '../services/analysisService.js';

const questionSchema = z.object({
  question: z.string().trim().min(1).max(300),
}).strict();

function validationError(error) {
  const responseError = new Error('Please provide a valid analytical question.');
  responseError.statusCode = 400;
  responseError.details = error.flatten().fieldErrors;
  return responseError;
}

function notFoundError() {
  const error = new Error('Dataset not found.');
  error.statusCode = 404;
  return error;
}

export async function askDatasetQuestion(request, response) {
  if (!mongoose.isValidObjectId(request.params.datasetId)) throw notFoundError();

  const parsed = questionSchema.safeParse(request.body);
  if (!parsed.success) throw validationError(parsed.error);

  const data = await answerDatasetQuestion({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    question: parsed.data.question,
  });
  if (!data) throw notFoundError();

  response.json({ success: true, data });
}
