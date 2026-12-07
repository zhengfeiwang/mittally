import { json } from '@sveltejs/kit';
import { getDb } from '$lib/server/db/connection';
import { handleApiError, requireCsrfHeader } from '$lib/server/http';
import { archivePayee } from '$lib/server/services/payees';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ params, request }) => {
	try {
		requireCsrfHeader(request);
		return json({ payee: await archivePayee(await getDb(), params.id) });
	} catch (err) {
		return handleApiError(err);
	}
};
