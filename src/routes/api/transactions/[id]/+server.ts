import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { getDb } from '$lib/server/db/connection';
import {
	handleApiError,
	parseJsonBody,
	requireCsrfHeader,
	requireIfVersion
} from '$lib/server/http';
import { AppError } from '$lib/server/services/errors';
import {
	deleteTransaction,
	getTransaction,
	updateTransaction
} from '$lib/server/services/transactions';
import type { RequestHandler } from './$types';

const lineSchema = z.object({
	direction: z.enum(['out', 'in']).optional(),
	amount: z.string(),
	categoryId: z.string().nullable().optional(),
	memo: z.string().nullable().optional(),
	tagIds: z.array(z.string()).optional(),
	newTagNames: z.array(z.string()).optional()
});

const updateTransactionSchema = z.object({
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
	version: z.number().int().positive().optional(),
	confirmReconciled: z.boolean().optional()
});

export const GET: RequestHandler = async ({ params }) => {
	try {
		const transaction = await getTransaction(await getDb(), params.id);
		if (!transaction) throw new AppError('NOT_FOUND', 'Transaction not found');
		return json({ transaction });
	} catch (err) {
		return handleApiError(err);
	}
};

export const PATCH: RequestHandler = async ({ params, request }) => {
	try {
		requireCsrfHeader(request);
		const body = updateTransactionSchema.parse(await parseJsonBody(request));
		const expectedVersion = requireIfVersion(request, body.version);
		const transaction = await updateTransaction(await getDb(), params.id, body, expectedVersion);
		return json({ transaction });
	} catch (err) {
		return handleApiError(err);
	}
};

export const DELETE: RequestHandler = async ({ params, request, url }) => {
	try {
		requireCsrfHeader(request);
		const confirmReconciled = url.searchParams.get('confirmReconciled') === 'true';
		await deleteTransaction(await getDb(), params.id, { confirmReconciled });
		return new Response(null, { status: 204 });
	} catch (err) {
		return handleApiError(err);
	}
};
