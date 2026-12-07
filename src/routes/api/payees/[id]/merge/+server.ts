import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { getDb } from '$lib/server/db/connection';
import { handleApiError, parseJsonBody, requireCsrfHeader } from '$lib/server/http';
import { mergePayee } from '$lib/server/services/payees';
import type { RequestHandler } from './$types';

const mergeSchema = z.object({ targetId: z.string().min(1) });

export const POST: RequestHandler = async ({ params, request }) => {
	try {
		requireCsrfHeader(request);
		const body = mergeSchema.parse(await parseJsonBody(request));
		return json(await mergePayee(await getDb(), params.id, body.targetId));
	} catch (err) {
		return handleApiError(err);
	}
};
