import { json } from '@sveltejs/kit';
import { getDb } from '$lib/server/db/connection';
import { handleApiError } from '$lib/server/http';
import { getTagDetail } from '$lib/server/services/transactions';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ params, url }) => {
	try {
		const accountId = url.searchParams.get('accountId') || undefined;
		const dateFrom = url.searchParams.get('dateFrom') || undefined;
		const dateTo = url.searchParams.get('dateTo') || undefined;
		return json(getTagDetail(getDb(), params.id, { accountId, dateFrom, dateTo }));
	} catch (err) {
		return handleApiError(err);
	}
};
