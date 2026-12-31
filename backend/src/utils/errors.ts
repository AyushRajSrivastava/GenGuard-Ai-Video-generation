export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly expose: boolean;

  constructor(statusCode: number, code: string, message: string, expose = true) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.expose = expose;
    Object.setPrototypeOf(this, AppError.prototype);
  }
}

export const Errors = {
  unauthorized: (msg = "Authentication required") => new AppError(401, "UNAUTHORIZED", msg),
  forbidden: (msg = "Forbidden") => new AppError(403, "FORBIDDEN", msg),
  notFound: (msg = "Resource not found") => new AppError(404, "NOT_FOUND", msg),
  conflict: (msg = "Conflict") => new AppError(409, "CONFLICT", msg),
  badRequest: (msg = "Invalid request") => new AppError(400, "BAD_REQUEST", msg),
  insufficientCredits: (msg = "Insufficient credits") =>
    new AppError(402, "INSUFFICIENT_CREDITS", msg),
  tooManyRequests: (msg = "Too many requests") => new AppError(429, "RATE_LIMITED", msg)
};
