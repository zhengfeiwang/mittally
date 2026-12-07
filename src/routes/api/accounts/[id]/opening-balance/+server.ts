import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { getDb } from '$lib/server/db/connection';
import { handleApiError, parseJsonBody, requireCsrfHeader } from '$lib/server/http';
import { updateOpeningBalance } from '$lib/server/services/accounts';
import type { RequestHandler } from './$types';

const openingSchema = z.object({
	openingDate: z.string(),
	openingBalance: z.string()
});

export const PUT: RequestHandler = async ({ params, request }) => {
	try {
		requireCsrfHeader(request);
		const body = openingSchema.parse(await parseJsonBody(request));
		const account = await updateOpeningBalance(await getDb(), params.id, body);
		return json({ account });
	} catch (err) {
		return handleApiError(err);
	}
};
