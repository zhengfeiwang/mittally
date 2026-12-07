import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { getDb } from '$lib/server/db/connection';
import { handleApiError, parseJsonBody, requireCsrfHeader } from '$lib/server/http';
import { deleteAccount, updateAccount } from '$lib/server/services/accounts';
import type { RequestHandler } from './$types';

const updateSchema = z.object({
	name: z.string().optional(),
	notes: z.string().nullable().optional()
});

export const PATCH: RequestHandler = async ({ params, request }) => {
	try {
		requireCsrfHeader(request);
		const body = updateSchema.parse(await parseJsonBody(request));
		const account = await updateAccount(await getDb(), params.id, body);
		return json({ account });
	} catch (err) {
		return handleApiError(err);
	}
};

export const DELETE: RequestHandler = async ({ params, request }) => {
	try {
		requireCsrfHeader(request);
		await deleteAccount(await getDb(), params.id);
		return new Response(null, { status: 204 });
	} catch (err) {
		return handleApiError(err);
	}
};
