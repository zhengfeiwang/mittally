import { json } from '@sveltejs/kit';
import { getDb } from '$lib/server/db/connection';
import { handleApiError } from '$lib/server/http';
import { getCalendarState } from '$lib/server/services/calendar';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => {
	try {
		return json(getCalendarState(getDb()));
	} catch (err) {
		return handleApiError(err);
	}
};
