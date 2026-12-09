export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance?: string;
  invalid_params?: Array<{
    name: string;
    reason: string;
  }>;
  errorcode?: string;
}

export abstract class AppError extends Error {
  abstract readonly statusCode: number;
  abstract readonly errorType: string;
  readonly details?: Record<string, unknown>;

  constructor(message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = this.constructor.name;
    this.details = details;
  }

  toProblemDetails(instance?: string): ProblemDetails {
    return {
      type: `https://lms.sab.ac.lk/mcp/errors/${this.errorType}`,
      title: this.name,
      status: this.statusCode,
      detail: this.message,
      instance,
      ...(this.details || {}),
    };
  }
}

export class ConstraintError extends AppError {
  readonly statusCode = 422;
  readonly errorType = 'constraint-violation';
  readonly invalidParams: Array<{ name: string; reason: string }>;

  constructor(message: string, invalidParams: Array<{ name: string; reason: string }> = []) {
    super(message, { invalid_params: invalidParams });
    this.invalidParams = invalidParams;
  }
}

export class AuthenticationError extends AppError {
  readonly statusCode = 401;
  readonly errorType = 'moodle-authentication-failed';
  readonly errorcode?: string;

  constructor(message: string, errorcode?: string) {
    super(message, errorcode ? { errorcode } : undefined);
    this.errorcode = errorcode;
  }
}

export class ForbiddenError extends AppError {
  readonly statusCode = 403;
  readonly errorType = 'forbidden';

  constructor(message = 'This action is disabled by server policy.') {
    super(message);
  }
}

export class MoodleApiError extends AppError {
  readonly statusCode = 502;
  readonly errorType = 'moodle-api-error';
  readonly errorcode?: string;

  constructor(message: string, errorcode?: string) {
    super(message, errorcode ? { errorcode } : undefined);
    this.errorcode = errorcode;
  }
}

export class UpstreamTimeoutError extends AppError {
  readonly statusCode = 504;
  readonly errorType = 'moodle-upstream-timeout';

  constructor(message = 'Moodle server request timed out.') {
    super(message);
  }
}

export class NotFoundError extends AppError {
  readonly statusCode = 404;
  readonly errorType = 'resource-not-found';

  constructor(message = 'The requested resource could not be found.') {
    super(message);
  }
}
