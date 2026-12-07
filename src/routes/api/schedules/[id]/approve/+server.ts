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
import { approveOccurrence } from '$lib/server/services/schedules';
import type { RequestHandler } from './$types';

const lineSchema = z.object({
	direction: z.enum(['out', 'in']).optional(),
	amount: z.string(),
	categoryId: z.string().nullable().optional(),
	memo: z.string().nullable().optional(),
	tagIds: z.array(z.string()).optional(),
	newTagNames: z.array(z.string()).optional()
});

const approveSchema = z
	.object({
		occurrenceIndex: z.number().int().min(0).optional(),
		date: z.string().optional(),
		amount: z.string().optional(),
		direction: z.enum(['out', 'in']).optional(),
		notes: z.string().optional(),
		lines: z.array(lineSchema).optional(),
		tagIds: z.array(z.string()).optional(),
		newTagNames: z.array(z.string()).optional()
	})
	.optional();

export const POST: RequestHandler = async ({ params, request }) => {
	try {
		requireCsrfHeader(request);
		const raw = await request.text();
		const body = raw.trim() ? approveSchema.parse(JSON.parse(raw)) : {};
		const db = await getDb();
		const result = await runIdempotent(db, getIdempotencyKey(request), 201, async (tx) =>
			approveOccurrence(tx, params.id, body ?? {})
		);
		return json(result.body, { status: result.body.replayed ? 200 : result.status });
	} catch (err) {
		if (err instanceof SyntaxError) {
			return handleApiError(await parseJsonBody(request));
		}
		return handleApiError(err);
	}
};
