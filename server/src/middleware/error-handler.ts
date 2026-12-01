import type { ErrorRequestHandler } from 'express';
import { ApiError, errorBody } from '../lib/errors.js';
import { logger } from '../lib/logger.js';

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  // ожидаемая ошибка — код и статус из неё
  if (err instanceof ApiError) {
    res.status(err.statusCode).json(errorBody(err.code, err.message));
    return;
  }
  // всё остальное — дефект: наружу обобщённо, детали в консоль
  logger.error({ err }, 'request failed')
  res.status(500).json(errorBody('internal', 'internal server error'));
};