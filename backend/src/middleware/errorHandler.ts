import type { Request, Response, NextFunction } from "express";
import type { Logger } from "pino";
import { AppError } from "../utils/errors.js";

export function createErrorHandler(logger: Logger) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    if (err instanceof AppError) {
      if (err.statusCode >= 500) {
        logger.error({ err, requestId: req.requestId, path: req.path }, err.message);
      } else {
        logger.warn(
          { statusCode: err.statusCode, code: err.code, requestId: req.requestId, path: req.path },
          err.message
        );
      }
      res.status(err.statusCode).json({
        error: err.code,
        message: err.expose ? err.message : "Internal server error",
        requestId: req.requestId
      });
      return;
    }

    logger.error({ err, requestId: req.requestId, path: req.path }, "Unhandled server error");
    res.status(500).json({
      error: "INTERNAL_ERROR",
      message: "Internal server error",
      requestId: req.requestId
    });
  };
}
