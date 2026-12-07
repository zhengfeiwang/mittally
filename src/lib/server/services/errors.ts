export type ErrorCode =
	| 'VALIDATION'
	| 'CONFLICT'
	| 'NOT_FOUND'
	| 'UNAUTHENTICATED'
	| 'FORBIDDEN'
	| 'RATE_LIMITED'
	| 'RECONCILED_CONFIRMATION_REQUIRED';

export class AppError extends Error {
	readonly code: ErrorCode;
	readonly status: number;
	readonly fieldErrors?: Record<string, string>;
	readonly current?: unknown;

	constructor(
		code: ErrorCode,
		message: string,
		options?: { status?: number; fieldErrors?: Record<string, string>; current?: unknown }
	) {
		super(message);
		this.name = 'AppError';
		this.code = code;
		this.status = options?.status ?? defaultStatus(code);
		this.fieldErrors = options?.fieldErrors;
		this.current = options?.current;
	}
}

function defaultStatus(code: ErrorCode): number {
	switch (code) {
		case 'VALIDATION':
			return 400;
		case 'UNAUTHENTICATED':
			return 401;
		case 'FORBIDDEN':
			return 403;
		case 'NOT_FOUND':
			return 404;
		case 'CONFLICT':
		case 'RECONCILED_CONFIRMATION_REQUIRED':
			return 409;
		case 'RATE_LIMITED':
			return 429;
	}
}
