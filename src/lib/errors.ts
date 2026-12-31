import { z } from 'zod';

export type FieldErrors = Record<string, string[] | undefined>;

/**
 * An error with an HTTP status and a safe message for the client. Thrown from route handlers
 * (Express 5 forwards rejected async handlers) and answered by the JSON error handler in createApp().
 */
export class AppError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly fields?: FieldErrors,
  ) {
    super(message);
    this.name = new.target.name;
  }

  /** The JSON body: `{ error }`, plus `fields` for validation errors (the shape the admin shows per field). */
  body(): { error: string; fields?: FieldErrors } {
    return this.fields ? { error: this.message, fields: this.fields } : { error: this.message };
  }
}

export class Unauthorized extends AppError {
  constructor(message = 'Not signed in.') {
    super(401, message);
  }
}

export class NotFound extends AppError {
  constructor(message = 'Not found.') {
    super(404, message);
  }
}

export class Conflict extends AppError {
  constructor(message: string) {
    super(409, message);
  }
}

export class Forbidden extends AppError {
  constructor(message = 'Not allowed.') {
    super(403, message);
  }
}

/** 400 in the existing formError shape: `{ error: 'Please check the form.', fields }`. */
export class Validation extends AppError {
  constructor(fields: FieldErrors, message = 'Please check the form.') {
    super(400, message, fields);
  }

  static fromZod(error: z.ZodError, message?: string): Validation {
    return new Validation(z.flattenError(error).fieldErrors as FieldErrors, message);
  }
}

/** Parses with Zod or throws Validation (400 with field errors). */
export function parseOrThrow<S extends z.ZodType>(schema: S, value: unknown, message?: string): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) throw Validation.fromZod(result.error, message);
  return result.data;
}

