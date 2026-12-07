import { json } from '@sveltejs/kit';
import { getDb } from '$lib/server/db/connection';
import { handleApiError, requireCsrfHeader } from '$lib/server/http';
import { logout, SESSION_COOKIE_NAME } from '$lib/server/services/auth';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, cookies }) => {
	try {
		requireCsrfHeader(request);
		const token = cookies.get(SESSION_COOKIE_NAME);
		await logout(await getDb(), token);
		cookies.delete(SESSION_COOKIE_NAME, { path: '/' });
		return json({ ok: true });
	} catch (err) {
		return handleApiError(err);
	}
};
