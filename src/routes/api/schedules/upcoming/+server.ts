import { json } from '@sveltejs/kit';
import { getDb } from '$lib/server/db/connection';
import { handleApiError } from '$lib/server/http';
import { listUpcomingOccurrences } from '$lib/server/services/schedules';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url }) => {
	try {
		const daysParam = Number(url.searchParams.get('days') ?? '30');
		const windowDays = Number.isFinite(daysParam) && daysParam > 0 ? daysParam : 30;
		return json({ upcoming: await listUpcomingOccurrences(await getDb(), windowDays) });
	} catch (err) {
		return handleApiError(err);
	}
};
