import { json } from '@sveltejs/kit';
import { getDb } from '$lib/server/db/connection';
import { handleApiError } from '$lib/server/http';
import { listReconciliations } from '$lib/server/services/reconciliations';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params }) => {
	try {
		return json({ reconciliations: await listReconciliations(await getDb(), params.id) });
	} catch (err) {
		return handleApiError(err);
	}
};
