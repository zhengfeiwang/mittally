import { error } from '@sveltejs/kit';
import { getDb } from '$lib/server/db/connection';
import { listAccounts } from '$lib/server/services/accounts';
import { AppError } from '$lib/server/services/errors';
import { getTagDetail } from '$lib/server/services/transactions';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, url }) => {
	const db = await getDb();
	const accountId = url.searchParams.get('accountId') || undefined;
	const dateFrom = url.searchParams.get('dateFrom') || undefined;
	const dateTo = url.searchParams.get('dateTo') || undefined;

	try {
		const detail = await getTagDetail(db, params.id, { accountId, dateFrom, dateTo });
		const { accounts } = await listAccounts(db);
		return {
			...detail,
			accounts,
			filters: {
				accountId: accountId ?? '',
				dateFrom: dateFrom ?? '',
				dateTo: dateTo ?? ''
			}
		};
	} catch (err) {
		if (err instanceof AppError && err.code === 'NOT_FOUND') {
			error(404, err.message);
		}
		throw err;
	}
};
