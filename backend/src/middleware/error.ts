import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { logger } from '../utils/logger';
import { AppError } from '../utils/appError';

export const errorHandler = (
  err: any,
  req: Request,
  res: Response,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  next: NextFunction
): void => {
  const requestId = req.requestId;
  logger.error(`Error processing request ${req.method} ${req.path} [${requestId || 'no-id'}]:`, err);

  if (err instanceof ZodError) {
    res.status(400).json({
      code: 'VALIDATION_ERROR',
      error: 'Validation failed',
      details: err.flatten().fieldErrors,
      requestId,
    });
    return;
  }

  if (err instanceof AppError && err.isOperational && err.statusCode < 500) {
    res.status(err.statusCode).json({
      code: err.code,
      error: err.message,
      requestId,
    });
    return;
  }

  const statusCode = typeof err?.statusCode === 'number' && err.statusCode >= 400 ? err.statusCode : 500;
  if (statusCode >= 500) {
    res.status(statusCode).json({
      code: 'INTERNAL_ERROR',
      error: 'An unexpected error occurred',
      requestId,
    });
    return;
  }

  res.status(statusCode).json({
    code: err?.code || 'REQUEST_ERROR',
    error: err?.message || 'Request failed',
    requestId,
  });
};
