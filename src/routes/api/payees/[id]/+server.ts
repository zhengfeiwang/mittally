import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { getDb } from '$lib/server/db/connection';
import { handleApiError, parseJsonBody, requireCsrfHeader } from '$lib/server/http';
import { deletePayee, renamePayee } from '$lib/server/services/payees';
import type { RequestHandler } from './$types';

const renameSchema = z.object({ name: z.string() });

export const PATCH: RequestHandler = async ({ params, request }) => {
	try {
		requireCsrfHeader(request);
		const body = renameSchema.parse(await parseJsonBody(request));
		const payee = await renamePayee(await getDb(), params.id, body.name);
		return json({ payee });
	} catch (err) {
		return handleApiError(err);
	}
};

export const DELETE: RequestHandler = async ({ params, request }) => {
	try {
		requireCsrfHeader(request);
		await deletePayee(await getDb(), params.id);
		return new Response(null, { status: 204 });
	} catch (err) {
		return handleApiError(err);
	}
};
