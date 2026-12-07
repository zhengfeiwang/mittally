import { json } from '@sveltejs/kit';
import { getDb } from '$lib/server/db/connection';
import { handleApiError } from '$lib/server/http';
import { listDueOccurrences } from '$lib/server/services/schedules';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => {
	try {
		return json({ due: listDueOccurrences(getDb()) });
	} catch (err) {
		return handleApiError(err);
	}
};
