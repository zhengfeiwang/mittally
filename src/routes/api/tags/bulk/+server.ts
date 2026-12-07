import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { getDb } from '$lib/server/db/connection';
import { handleApiError, parseJsonBody, requireCsrfHeader } from '$lib/server/http';
import { bulkUpdateTags } from '$lib/server/services/tags';
import type { RequestHandler } from './$types';

const bulkSchema = z.object({
	transactionIds: z.array(z.string()),
	addTagIds: z.array(z.string()).optional(),
	removeTagIds: z.array(z.string()).optional()
});

export const POST: RequestHandler = async ({ request }) => {
	try {
		requireCsrfHeader(request);
		const body = bulkSchema.parse(await parseJsonBody(request));
		return json(await bulkUpdateTags(await getDb(), body));
	} catch (err) {
		return handleApiError(err);
	}
};
