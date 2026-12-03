import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { getDb } from '$lib/server/db/connection';
import { handleApiError, parseJsonBody, requireCsrfHeader } from '$lib/server/http';
import { createTransaction, listTransactions } from '$lib/server/services/transactions';
import type { RequestHandler } from './$types';

const createTransactionSchema = z.object({
	accountId: z.string(),
	date: z.string().optional(),
	direction: z.enum(['out', 'in']),
	amount: z.string(),
	payee: z.string().optional(),
	notes: z.string().optional(),
	tagIds: z.array(z.string()).optional(),
	newTagNames: z.array(z.string()).optional()
});

export const GET: RequestHandler = ({ url }) => {
	try {
		const accountId = url.searchParams.get('accountId') || undefined;
		const dateFrom = url.searchParams.get('dateFrom') || undefined;
		const dateTo = url.searchParams.get('dateTo') || undefined;
		const tagParam = url.searchParams.getAll('tagId').filter(Boolean);
		const tagMode = url.searchParams.get('tagMode') === 'all' ? 'all' : 'any';
		return json(
			listTransactions(getDb(), {
				accountId,
				dateFrom,
				dateTo,
				tagIds: tagParam.length > 0 ? tagParam : undefined,
				tagMode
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
		const transaction = createTransaction(getDb(), body);
		return json({ transaction }, { status: 201 });
	} catch (err) {
		return handleApiError(err);
	}
};
