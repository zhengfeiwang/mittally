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
import { deleteTransfer, getTransfer, updateTransfer } from '$lib/server/services/transfers';
import type { RequestHandler } from './$types';

const updateTransferSchema = z.object({
	fromAccountId: z.string(),
	toAccountId: z.string(),
	date: z.string().optional(),
	amount: z.string(),
	notes: z.string().optional(),
	tagIds: z.array(z.string()).optional(),
	newTagNames: z.array(z.string()).optional(),
	version: z.number().int().positive().optional(),
	confirmReconciled: z.boolean().optional()
});

export const GET: RequestHandler = ({ params }) => {
	try {
		const transfer = getTransfer(getDb(), params.transferId);
		if (!transfer) throw new AppError('NOT_FOUND', 'Transfer not found');
		return json({ transfer });
	} catch (err) {
		return handleApiError(err);
	}
};

export const PATCH: RequestHandler = async ({ params, request }) => {
	try {
		requireCsrfHeader(request);
		const body = updateTransferSchema.parse(await parseJsonBody(request));
		const expectedVersion = requireIfVersion(request, body.version);
		const transfer = updateTransfer(getDb(), params.transferId, body, expectedVersion);
		return json({ transfer });
	} catch (err) {
		return handleApiError(err);
	}
};

export const DELETE: RequestHandler = ({ params, request, url }) => {
	try {
		requireCsrfHeader(request);
		const confirmReconciled = url.searchParams.get('confirmReconciled') === 'true';
		deleteTransfer(getDb(), params.transferId, { confirmReconciled });
		return new Response(null, { status: 204 });
	} catch (err) {
		return handleApiError(err);
	}
};
