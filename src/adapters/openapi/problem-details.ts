import { Request, Response, NextFunction } from 'express';
import { AppError, AuthenticationError, ProblemDetails } from '../../domain/errors.js';

export function problemDetailsErrorHandler(
  err: any,
  req: Request,
  res: Response,
  _next: NextFunction
) {
  const instance = req.originalUrl || req.url;

  if (err instanceof AuthenticationError) {
    res.setHeader('WWW-Authenticate', 'Bearer realm="moodle-mcp"');
  }

  if (err instanceof AppError) {
    const problem = err.toProblemDetails(instance);
    res.status(err.statusCode).contentType('application/problem+json').json(problem);
    return;
  }

  const fallbackProblem: ProblemDetails = {
    type: 'https://lms.sab.ac.lk/mcp/errors/internal-server-error',
    title: 'InternalServerError',
    status: 500,
    detail: err?.message || 'An unexpected internal error occurred.',
    instance,
  };

  res.status(500).contentType('application/problem+json').json(fallbackProblem);
}
