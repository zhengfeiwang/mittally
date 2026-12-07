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
import { createTransaction, listTransactions } from '$lib/server/services/transactions';
import type { RequestHandler } from './$types';

const lineSchema = z.object({
	direction: z.enum(['out', 'in']).optional(),
	amount: z.string(),
	categoryId: z.string().nullable().optional(),
	memo: z.string().nullable().optional(),
	tagIds: z.array(z.string()).optional(),
	newTagNames: z.array(z.string()).optional()
});

const createTransactionSchema = z.object({
	accountId: z.string(),
	date: z.string().optional(),
	direction: z.enum(['out', 'in']),
	amount: z.string(),
	payee: z.string().optional(),
	notes: z.string().optional(),
	categoryId: z.string().nullable().optional(),
	tagIds: z.array(z.string()).optional(),
	newTagNames: z.array(z.string()).optional(),
	lines: z.array(lineSchema).optional(),
	cleared: z.enum(['uncleared', 'cleared']).optional()
});

export const GET: RequestHandler = async ({ url }) => {
	try {
		const accountIds = url.searchParams.getAll('accountId').filter(Boolean);
		const categoryId = url.searchParams.get('categoryId') || undefined;
		const payeeId = url.searchParams.get('payeeId') || undefined;
		const dateFrom = url.searchParams.get('dateFrom') || undefined;
		const dateTo = url.searchParams.get('dateTo') || undefined;
		const tagParam = url.searchParams.getAll('tagId').filter(Boolean);
		const tagMode = url.searchParams.get('tagMode') === 'all' ? 'all' : 'any';
		const untagged = url.searchParams.get('untagged') === 'true';
		const dir = url.searchParams.get('direction');
		const direction = dir === 'in' || dir === 'out' ? dir : undefined;
		const clr = url.searchParams.get('cleared');
		const cleared =
			clr === 'uncleared' || clr === 'cleared' || clr === 'reconciled' ? clr : undefined;
		const q = url.searchParams.get('q') || undefined;
		const limitParam = url.searchParams.get('limit');
		const limit = limitParam ? Number(limitParam) : undefined;
		const cursor = url.searchParams.get('cursor') || undefined;

		return json(
			await listTransactions(await getDb(), {
				accountIds: accountIds.length > 0 ? accountIds : undefined,
				categoryId,
				payeeId,
				dateFrom,
				dateTo,
				tagIds: tagParam.length > 0 ? tagParam : undefined,
				tagMode,
				untagged,
				direction,
				cleared,
				q,
				limit,
				cursor
			})
		);
	} catch (err) {
		return handleApiError(err);
	}
};

export const POST: RequestHandler = async ({ request }) => {
	try {
		requireCsrfHeader(request);
		const body = createTransactionSchema.parse(await parseJsonBody(request));
		const db = await getDb();
		const result = await runIdempotent(db, getIdempotencyKey(request), 201, async (tx) => ({
			transaction: await createTransaction(tx, body)
		}));
		return json(result.body, { status: result.status });
	} catch (err) {
		return handleApiError(err);
	}
};
