import mongoose from 'mongoose';
import { z } from 'zod';
import { answerDatasetQuestion } from '../services/analysisService.js';
import { parseFilterSpec } from '../services/filterEngine.js';

const questionSchema = z.object({
  question: z.string().trim().min(1).max(300),
  context: z.array(z.object({
    question: z.string().trim().max(300).optional(),
    result: z.unknown().optional(),
  }).strict()).max(10).optional(),
  filters: z.unknown().optional(),
  sheetId: z.string().max(50).optional(),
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
    context: parsed.data.context || [],
    filters: parseFilterSpec(parsed.data.filters),
    sheetId: parsed.data.sheetId,
  });
  if (!data) throw notFoundError();

  response.json({ success: true, data });
}
