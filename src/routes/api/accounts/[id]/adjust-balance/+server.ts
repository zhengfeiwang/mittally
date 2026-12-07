import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { getDb } from '$lib/server/db/connection';
import { handleApiError, parseJsonBody, requireCsrfHeader } from '$lib/server/http';
import { adjustAccountBalance } from '$lib/server/services/reconciliations';
import type { RequestHandler } from './$types';

const adjustBalanceSchema = z.object({
	targetBalance: z.string(),
	date: z.string().optional(),
	notes: z.string().nullable().optional()
});

export const POST: RequestHandler = async ({ params, request }) => {
	try {
		requireCsrfHeader(request);
		const body = adjustBalanceSchema.parse(await parseJsonBody(request));
		const result = await adjustAccountBalance(await getDb(), params.id, body);
		return json(result, { status: result.adjustment ? 201 : 200 });
	} catch (err) {
		return handleApiError(err);
	}
};
