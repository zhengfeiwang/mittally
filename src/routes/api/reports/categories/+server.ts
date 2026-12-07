import { json } from '@sveltejs/kit';
import { getDb } from '$lib/server/db/connection';
import { handleApiError } from '$lib/server/http';
import { getCategoryReport } from '$lib/server/services/reports';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url }) => {
	try {
		const accountIds = url.searchParams.getAll('accountId').filter(Boolean);
		const tagIds = url.searchParams.getAll('tagId').filter(Boolean);
		const tagMode = url.searchParams.get('tagMode') === 'all' ? 'all' : 'any';
		const untagged = url.searchParams.get('untagged') === 'true';
		const dateFrom = url.searchParams.get('dateFrom') || undefined;
		const dateTo = url.searchParams.get('dateTo') || undefined;

		return json(
			await getCategoryReport(await getDb(), {
				accountIds: accountIds.length > 0 ? accountIds : undefined,
				tagIds: !untagged && tagIds.length > 0 ? tagIds : undefined,
				tagMode,
				untagged,
				dateFrom,
				dateTo
			})
		);
	} catch (err) {
		return handleApiError(err);
	}
};
