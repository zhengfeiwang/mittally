import { json } from '@sveltejs/kit';
import { getDb } from '$lib/server/db/connection';
import { handleApiError, requireCsrfHeader } from '$lib/server/http';
import { archiveTag } from '$lib/server/services/tags';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ params, request }) => {
	try {
		requireCsrfHeader(request);
		return json({ tag: await archiveTag(await getDb(), params.id) });
	} catch (err) {
		return handleApiError(err);
	}
};
