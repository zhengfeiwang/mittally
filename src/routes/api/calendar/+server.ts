import { json } from '@sveltejs/kit';
import { getDb } from '$lib/server/db/connection';
import { handleApiError } from '$lib/server/http';
import { getCalendarState } from '$lib/server/services/calendar';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async () => {
	try {
		return json(await getCalendarState(await getDb()));
	} catch (err) {
		return handleApiError(err);
	}
};
