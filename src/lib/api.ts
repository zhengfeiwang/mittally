import type { ApiErrorBody } from './types.ts';
import { en } from './strings/en.ts';

export class ApiClientError extends Error {
	readonly code: string;
	readonly status: number;
	readonly fieldErrors: Record<string, string>;
	readonly current?: unknown;

	constructor(status: number, body?: ApiErrorBody) {
		super(body?.error?.message ?? en.common.genericError);
		this.name = 'ApiClientError';
		this.status = status;
		this.code = body?.error?.code ?? 'UNKNOWN';
		this.fieldErrors = body?.error?.fieldErrors ?? {};
		this.current = body?.error?.current;
	}
}

export async function apiRequest<T>(
	url: string,
	options?: { method?: string; body?: unknown; headers?: Record<string, string> }
): Promise<T> {
	const method = options?.method ?? 'GET';
	const headers: Record<string, string> = {
		'X-Requested-With': 'fetch',
		...(options?.headers ?? {})
	};
	if (options?.body !== undefined) {
		headers['Content-Type'] = 'application/json';
	}

	const response = await fetch(url, {
		method,
		headers,
		body: options?.body !== undefined ? JSON.stringify(options.body) : undefined
	});

	if (!response.ok) {
		let parsed: ApiErrorBody | undefined;
		try {
			parsed = (await response.json()) as ApiErrorBody;
		} catch {
			// non-JSON error
		}
		throw new ApiClientError(response.status, parsed);
	}

	if (response.status === 204) {
		return undefined as T;
	}

	return (await response.json()) as T;
}
