import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { getDb } from '$lib/server/db/connection';
import { handleApiError, parseJsonBody, requireCsrfHeader } from '$lib/server/http';
import {
	changeOwnerPassword,
	login,
	SESSION_COOKIE_NAME,
	SESSION_TTL_MS
} from '$lib/server/services/auth';
import type { RequestHandler } from './$types';

const passwordSchema = z.object({
	currentPassword: z.string().optional(),
	newPassword: z.string()
});

export const POST: RequestHandler = async ({ request, locals, cookies, getClientAddress }) => {
	try {
		requireCsrfHeader(request);
		const body = passwordSchema.parse(await parseJsonBody(request));
		const db = await getDb();

		await changeOwnerPassword(db, body, locals.sessionToken);

		// If the user just set a password for the first time (wasn't logged in yet),
		// automatically create a session so they aren't immediately kicked out.
		if (!locals.authenticated) {
			const clientKey =
				request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || getClientAddress();
			const { token } = await login(db, body.newPassword, clientKey);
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
		}

		return json({ ok: true });
	} catch (err) {
		return handleApiError(err);
	}
};
