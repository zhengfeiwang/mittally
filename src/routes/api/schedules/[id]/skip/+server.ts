import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { getDb } from '$lib/server/db/connection';
import { handleApiError, requireCsrfHeader } from '$lib/server/http';
import { skipOccurrence } from '$lib/server/services/schedules';
import type { RequestHandler } from './$types';

const skipSchema = z.object({ occurrenceIndex: z.number().int().min(0).optional() }).optional();

export const POST: RequestHandler = async ({ params, request }) => {
	try {
		requireCsrfHeader(request);
		const raw = await request.text();
		const body = raw.trim() ? skipSchema.parse(JSON.parse(raw)) : {};
		const schedule = await skipOccurrence(await getDb(), params.id, body?.occurrenceIndex);
		return json({ schedule });
	} catch (err) {
		return handleApiError(err);
	}
};
