import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { getDb } from '$lib/server/db/connection';
import { handleApiError, parseJsonBody, requireCsrfHeader } from '$lib/server/http';
import { deleteCalendarDay, upsertCalendarDay } from '$lib/server/services/calendar';
import type { RequestHandler } from './$types';

const daySchema = z.object({
	dayType: z.enum(['holiday', 'workday']),
	name: z.string().nullable().optional()
});

export const PUT: RequestHandler = async ({ params, request }) => {
	try {
		requireCsrfHeader(request);
		const body = daySchema.parse(await parseJsonBody(request));
		return json(
			upsertCalendarDay(getDb(), {
				date: params.date,
				dayType: body.dayType,
				name: body.name,
				source: 'owner'
			})
		);
	} catch (err) {
		return handleApiError(err);
	}
};

export const DELETE: RequestHandler = ({ params, request }) => {
	try {
		requireCsrfHeader(request);
		return json(deleteCalendarDay(getDb(), params.date));
	} catch (err) {
		return handleApiError(err);
	}
};
