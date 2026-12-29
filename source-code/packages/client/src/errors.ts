export class UncensoredCodeApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly details?: unknown;

  constructor(message: string, status = 0, code?: string, details?: unknown) {
    super(message);
    this.name = "UncensoredCodeApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }

  get isNetworkError(): boolean {
    return this.status === 0;
  }

  get isUnauthorized(): boolean {
    return this.status === 401 || this.status === 403;
  }

  get isNotFound(): boolean {
    return this.status === 404;
  }
}

export class UncensoredCodeDaemonError extends Error {
  readonly code: string;
  readonly hint?: string;

  constructor(message: string, code = "DAEMON_UNAVAILABLE", hint?: string) {
    super(message);
    this.name = "UncensoredCodeDaemonError";
    this.code = code;
    this.hint = hint;
  }
}

export function isUncensoredCodeApiError(error: unknown): error is UncensoredCodeApiError {
  return error instanceof UncensoredCodeApiError;
}

export function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = (error as { name?: string }).name;
  return name === "AbortError" || name === "TimeoutError";
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}
