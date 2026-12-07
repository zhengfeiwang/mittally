import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { getDb } from '$lib/server/db/connection';
import { handleApiError, parseJsonBody, requireCsrfHeader } from '$lib/server/http';
import { deleteCalendarYear, upsertCalendarYear } from '$lib/server/services/calendar';
import type { RequestHandler } from './$types';

const yearSchema = z.object({
	source: z.enum(['bundled', 'owner']).optional(),
	note: z.string().nullable().optional(),
	days: z
		.array(
			z.object({
				date: z.string(),
				dayType: z.enum(['holiday', 'workday']),
				name: z.string().nullable().optional()
			})
		)
		.optional()
});

export const PUT: RequestHandler = async ({ params, request }) => {
	try {
		requireCsrfHeader(request);
		const year = Number(params.year);
		const body = yearSchema.parse(await parseJsonBody(request));
		return json(upsertCalendarYear(getDb(), year, body));
	} catch (err) {
		return handleApiError(err);
	}
};

export const DELETE: RequestHandler = ({ params, request }) => {
	try {
		requireCsrfHeader(request);
		const year = Number(params.year);
		return json(deleteCalendarYear(getDb(), year));
	} catch (err) {
		return handleApiError(err);
	}
};
