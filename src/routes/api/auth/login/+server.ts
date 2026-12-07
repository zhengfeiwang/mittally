import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { getDb } from '$lib/server/db/connection';
import { handleApiError, parseJsonBody, requireCsrfHeader } from '$lib/server/http';
import { login, SESSION_COOKIE_NAME, SESSION_TTL_MS } from '$lib/server/services/auth';
import type { RequestHandler } from './$types';

const loginSchema = z.object({
	password: z.string().min(1)
});

export const POST: RequestHandler = async ({ request, cookies, getClientAddress }) => {
	try {
		requireCsrfHeader(request);
		const body = loginSchema.parse(await parseJsonBody(request));
		const clientKey =
			request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || getClientAddress();
		const { token, expiresAt } = await login(await getDb(), body.password, clientKey);

		const isSecure =
			process.env.SECURE_COOKIES === 'true' ||
			(process.env.SECURE_COOKIES !== 'false' && process.env.NODE_ENV === 'production');

		cookies.set(SESSION_COOKIE_NAME, token, {
			path: '/',
			httpOnly: true,
			sameSite: 'lax',
			secure: isSecure,
			maxAge: Math.floor(SESSION_TTL_MS / 1000)
		});

		return json({ ok: true, expiresAt });
	} catch (err) {
		return handleApiError(err);
	}
};
