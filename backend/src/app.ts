import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import path from 'path';
import fs from 'fs';
import rateLimit from 'express-rate-limit';
import routes from './routes';
import { errorHandler } from './middleware/error';
import { requestIdMiddleware } from './middleware/requestId';
import { env, getAllowedOrigins } from './config/env';

const app = express();

// Trust Vercel's single reverse-proxy hop so req.ip and rate limits use the real client IP
app.set('trust proxy', 1);

// Attach a safe request ID to every request and response
app.use(requestIdMiddleware);

// Security headers (default CSP enabled for JSON API)
app.use(helmet());

const allowedOrigins = getAllowedOrigins(env);
app.use(
  cors({
    origin: (origin, callback) => {
      // Allow non-browser / same-origin requests with no Origin header
      if (!origin) return callback(null, true);
      if (allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    credentials: true,
  })
);

// Cookie parsing for HTTP-only JWT sessions
app.use(cookieParser());

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
});
app.use('/api', limiter);

// Request parsing: larger limit only for batch recipient import, 100 KB default elsewhere
const batchJsonParser = express.json({ limit: '2mb' });
app.use('/api/user/recipients/batch', batchJsonParser);
app.use('/api/recipients/batch', batchJsonParser);
app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: true, limit: '100kb' }));

// Root status ping
app.get('/', (req, res) => {
  res.json({
    status: 'healthy',
    service: 'AeroReach Enterprise API',
    runtime: 'Vercel Serverless',
    docs: '/api/health',
  });
});

// API routes
app.use('/api', routes);

// Serve static frontend build only when explicitly opted in
const frontendDistPath = path.resolve(__dirname, '../../frontend/dist');
if (env.SERVE_STATIC === 'true' && fs.existsSync(frontendDistPath)) {
  app.use(express.static(frontendDistPath));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) {
      return next();
    }
    res.sendFile(path.join(frontendDistPath, 'index.html'));
  });
}

// Central error handler
app.use(errorHandler);

export default app;
