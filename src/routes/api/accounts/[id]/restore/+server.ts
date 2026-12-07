import { json } from '@sveltejs/kit';
import { getDb } from '$lib/server/db/connection';
import { handleApiError, requireCsrfHeader } from '$lib/server/http';
import { restoreAccount } from '$lib/server/services/accounts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ params, request }) => {
	try {
		requireCsrfHeader(request);
		return json({ account: await restoreAccount(await getDb(), params.id) });
	} catch (err) {
		return handleApiError(err);
	}
};
