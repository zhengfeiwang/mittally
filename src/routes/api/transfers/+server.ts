import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { getDb } from '$lib/server/db/connection';
import {
	getIdempotencyKey,
	handleApiError,
	parseJsonBody,
	requireCsrfHeader
} from '$lib/server/http';
import { runIdempotent } from '$lib/server/services/idempotency';
import { createTransfer } from '$lib/server/services/transfers';
import type { RequestHandler } from './$types';

const transferSchema = z.object({
	fromAccountId: z.string(),
	toAccountId: z.string(),
	date: z.string().optional(),
	amount: z.string(),
	notes: z.string().optional(),
	tagIds: z.array(z.string()).optional(),
	newTagNames: z.array(z.string()).optional(),
	cleared: z.enum(['uncleared', 'cleared']).optional()
});

export const POST: RequestHandler = async ({ request }) => {
	try {
		requireCsrfHeader(request);
		const body = transferSchema.parse(await parseJsonBody(request));
		const db = await getDb();
		const result = await runIdempotent(db, getIdempotencyKey(request), 201, async (tx) => ({
			transfer: await createTransfer(tx, body)
		}));
		return json(result.body, { status: result.status });
	} catch (err) {
		return handleApiError(err);
	}
};
