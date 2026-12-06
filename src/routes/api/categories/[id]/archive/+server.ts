import { json } from '@sveltejs/kit';
import { getDb } from '$lib/server/db/connection';
import { handleApiError, requireCsrfHeader } from '$lib/server/http';
import { archiveCategory } from '$lib/server/services/categories';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = ({ params, request }) => {
	try {
		requireCsrfHeader(request);
		return json({ category: archiveCategory(getDb(), params.id) });
	} catch (err) {
		return handleApiError(err);
	}
};
