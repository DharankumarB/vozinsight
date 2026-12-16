import { clientOrigin } from './config/env.js';
import cors from 'cors';
import express from 'express';
import mongoose from 'mongoose';
import cookieParser from 'cookie-parser';
import authRoutes from './routes/auth.routes.js';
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

app.get('/api/health', (_request, response) => {
  response.json({
    status: 'ok',
    service: 'vozinsight-api',
    database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
  });
});

app.use('/api/auth', requireAllowedOrigin, authRoutes);
app.use('/api/datasets', datasetRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
