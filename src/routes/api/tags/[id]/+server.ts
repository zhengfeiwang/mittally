import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { getDb } from '$lib/server/db/connection';
import { handleApiError, parseJsonBody, requireCsrfHeader } from '$lib/server/http';
import { deleteTag, renameTag } from '$lib/server/services/tags';
import { getTagDetail } from '$lib/server/services/transactions';
import type { RequestHandler } from './$types';

const renameSchema = z.object({ name: z.string() });

export const GET: RequestHandler = async ({ params, url }) => {
	try {
		const accountId = url.searchParams.get('accountId') || undefined;
		const dateFrom = url.searchParams.get('dateFrom') || undefined;
		const dateTo = url.searchParams.get('dateTo') || undefined;
		return json(await getTagDetail(await getDb(), params.id, { accountId, dateFrom, dateTo }));
	} catch (err) {
		return handleApiError(err);
	}
};

export const PATCH: RequestHandler = async ({ params, request }) => {
	try {
		requireCsrfHeader(request);
		const body = renameSchema.parse(await parseJsonBody(request));
		const tag = await renameTag(await getDb(), params.id, body.name);
		return json({ tag });
	} catch (err) {
		return handleApiError(err);
	}
};

export const DELETE: RequestHandler = async ({ params, request }) => {
	try {
		requireCsrfHeader(request);
		await deleteTag(await getDb(), params.id);
		return new Response(null, { status: 204 });
	} catch (err) {
		return handleApiError(err);
	}
};
