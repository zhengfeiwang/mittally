import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { getDb } from '$lib/server/db/connection';
import { handleApiError, parseJsonBody, requireCsrfHeader } from '$lib/server/http';
import { reconcileAccount } from '$lib/server/services/reconciliations';
import type { RequestHandler } from './$types';

const reconcileSchema = z.object({
	actualBalance: z.string(),
	createAdjustment: z.boolean().optional(),
	date: z.string().optional()
});

export const POST: RequestHandler = async ({ params, request }) => {
	try {
		requireCsrfHeader(request);
		const body = reconcileSchema.parse(await parseJsonBody(request));
		return json(await reconcileAccount(await getDb(), params.id, body), { status: 201 });
	} catch (err) {
		return handleApiError(err);
	}
};
