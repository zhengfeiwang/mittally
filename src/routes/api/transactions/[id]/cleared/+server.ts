import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { getDb } from '$lib/server/db/connection';
import { handleApiError, parseJsonBody, requireCsrfHeader } from '$lib/server/http';
import { setTransactionCleared } from '$lib/server/services/transactions';
import type { RequestHandler } from './$types';

const clearedSchema = z.object({
	cleared: z.enum(['uncleared', 'cleared', 'reconciled'])
});

export const PATCH: RequestHandler = async ({ params, request }) => {
	try {
		requireCsrfHeader(request);
		const body = clearedSchema.parse(await parseJsonBody(request));
		const transaction = await setTransactionCleared(await getDb(), params.id, body.cleared);
		return json({ transaction });
	} catch (err) {
		return handleApiError(err);
	}
};
