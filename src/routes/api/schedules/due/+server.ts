import { json } from '@sveltejs/kit';
import { getDb } from '$lib/server/db/connection';
import { handleApiError } from '$lib/server/http';
import { listDueOccurrences } from '$lib/server/services/schedules';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async () => {
	try {
		return json({ due: await listDueOccurrences(await getDb()) });
	} catch (err) {
		return handleApiError(err);
	}
};
