export function notFoundHandler(_request, response) {
  response.status(404).json({
    success: false,
    message: 'Resource not found.',
  });
}

export function errorHandler(error, _request, response, _next) {
  const isMulterLimitError = typeof error.code === 'string' && error.code.startsWith('LIMIT_');
  const statusCode = error.code === 'LIMIT_FILE_SIZE'
    ? 413
    : isMulterLimitError
      ? 400
      : Number.isInteger(error.statusCode)
        ? error.statusCode
        : Number.isInteger(error.status) ? error.status : 500;
  let message = error.message;

  if (statusCode === 413 && error.code === 'LIMIT_FILE_SIZE') {
    message = 'Uploaded file exceeds the configured size limit.';
  } else if (statusCode === 413 && error.statusCode === 413) {
    message = error.message;
  } else if (statusCode === 413) {
    message = 'Request body is too large.';
  } else if (statusCode === 400 && error.type === 'entity.parse.failed') {
    message = 'Request body must be valid JSON.';
  } else if (statusCode >= 500 && statusCode !== 503) {
    message = 'An unexpected error occurred.';
  }

  if (statusCode >= 500 && process.env.NODE_ENV !== 'test') {
    console.error('API request failed:', error.message);
  }

  response.status(statusCode).json({
    success: false,
    message,
    ...(error.details ? { details: error.details } : {}),
  });
}
