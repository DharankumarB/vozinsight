import { clientOrigin } from './config/env.js';
import { connectToDatabase, getMongoConnectionDiagnostics } from './config/database.js';
import cors from 'cors';
import express from 'express';
import mongoose from 'mongoose';
import cookieParser from 'cookie-parser';
import authRoutes from './routes/auth.routes.js';
import userRoutes from './routes/user.routes.js';
import datasetRoutes from './routes/dataset.routes.js';
import { requireAllowedOrigin } from './middleware/requireAllowedOrigin.js';
import { errorHandler, notFoundHandler } from './middleware/error.middleware.js';

const app = express();
app.set('trust proxy', 1);

app.use(cors({
  origin: clientOrigin,
  credentials: true,
}));
app.use(express.json({ limit: '10kb' }));
app.use(cookieParser());

app.use(async (request, response, next) => {
  if (/^\/api\/auth\/(register|login)$/.test(request.path)
    && (!process.env.JWT_SECRET || process.env.JWT_SECRET.trim().length < 32)) {
    return next();
  }
  if (process.env.NODE_ENV === 'test' && mongoose.connection.readyState === 0) {
    return next();
  }

  try {
    await connectToDatabase();
    next();
  } catch (error) {
    console.error(
      'MongoDB connection failed for API request:',
      getMongoConnectionDiagnostics(error),
    );
    response.status(503).json({
      success: false,
      message: 'Database connection is temporarily unavailable.',
    });
  }
});

app.get('/api/health', (_request, response) => {
  response.json({
    status: 'ok',
    service: 'vozinsight-api',
    database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
  });
});

app.use('/api/auth', requireAllowedOrigin, authRoutes);
app.use('/api/users', requireAllowedOrigin, userRoutes);
// The auth cookie is `sameSite: 'none'` in production, so every state-changing
// dataset route needs an explicit origin check to stay CSRF-safe. The sheet
// routes also guard themselves individually; this closes the gap for the rest.
app.use('/api/datasets', requireAllowedOrigin, datasetRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
