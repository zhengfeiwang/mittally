import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { getDb } from '$lib/server/db/connection';
import { handleApiError, parseJsonBody, requireCsrfHeader } from '$lib/server/http';
import { AppError } from '$lib/server/services/errors';
import { restoreDataset } from '$lib/server/services/recovery';
import type { RequestHandler } from './$types';

const restoreRequestSchema = z.object({
	confirmReplace: z.boolean(),
	backup: z.unknown()
});

export const POST: RequestHandler = async ({ request }) => {
	try {
		requireCsrfHeader(request);
		const body = restoreRequestSchema.parse(await parseJsonBody(request));
		if (!body.confirmReplace) {
			throw new AppError(
				'VALIDATION',
				'Explicit confirmation is required before replacing the current dataset.'
			);
		}
		const result = await restoreDataset(await getDb(), body.backup);
		return json({ restored: true, ...result });
	} catch (err) {
		return handleApiError(err);
	}
};
