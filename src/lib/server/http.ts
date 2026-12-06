import { json } from '@sveltejs/kit';
import { ZodError } from 'zod';
import { AppError } from './services/errors.ts';

export function requireCsrfHeader(request: Request): void {
	if (request.headers.get('x-requested-with') !== 'fetch') {
		throw new AppError('FORBIDDEN', 'Missing required X-Requested-With header');
	}
}

export function getIdempotencyKey(request: Request): string | undefined {
	return request.headers.get('idempotency-key')?.trim() || undefined;
}

export function requireIfVersion(request: Request, fallbackVersion?: number): number {
	const header = request.headers.get('if-version');
	if (header !== null) {
		const parsed = Number(header);
		if (!Number.isInteger(parsed) || parsed < 1) {
			throw new AppError('VALIDATION', 'Invalid If-Version header');
		}
		return parsed;
	}
	if (fallbackVersion !== undefined && Number.isInteger(fallbackVersion) && fallbackVersion >= 1) {
		return fallbackVersion;
	}
	throw new AppError('VALIDATION', 'Missing If-Version header for update');
}

export async function parseJsonBody(request: Request): Promise<unknown> {
	try {
		return await request.json();
	} catch {
		throw new AppError('VALIDATION', 'Request body must be valid JSON');
	}
}

export function handleApiError(err: unknown): Response {
	if (err instanceof AppError) {
		return json(
			{
				error: {
					code: err.code,
					message: err.message,
					...(err.fieldErrors ? { fieldErrors: err.fieldErrors } : {}),
					...(err.current !== undefined ? { current: err.current } : {})
				}
			},
			{ status: err.status }
		);
	}

	if (err instanceof ZodError) {
		const fieldErrors: Record<string, string> = {};
		for (const issue of err.issues) {
			const key = issue.path.join('.') || 'body';
			if (!fieldErrors[key]) {
				fieldErrors[key] = issue.message;
			}
		}
		return json(
			{
				error: {
					code: 'VALIDATION',
					message: 'Please fix the highlighted fields',
					fieldErrors
				}
			},
			{ status: 400 }
		);
	}

	console.error('[api] unexpected error:', err instanceof Error ? err.message : 'unknown');
	return json(
		{
			error: {
				code: 'INTERNAL',
				message: 'An unexpected error occurred'
			}
		},
		{ status: 500 }
	);
}
