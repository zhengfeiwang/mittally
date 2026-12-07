import { error } from '@sveltejs/kit';
import { getDb } from '$lib/server/db/connection';
import { listAccounts } from '$lib/server/services/accounts';
import { listCategories } from '$lib/server/services/categories';
import { AppError } from '$lib/server/services/errors';
import { listPayees } from '$lib/server/services/payees';
import { listTags } from '$lib/server/services/tags';
import { getTagDetail } from '$lib/server/services/transactions';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, url }) => {
	const db = await getDb();
	const accountId = url.searchParams.get('accountId') || undefined;
	const dateFrom = url.searchParams.get('dateFrom') || undefined;
	const dateTo = url.searchParams.get('dateTo') || undefined;

	try {
		const [detail, { accounts }, allTags, categories, payees] = await Promise.all([
			getTagDetail(db, params.id, { accountId, dateFrom, dateTo }),
			listAccounts(db),
			listTags(db, true),
			listCategories(db, true),
			listPayees(db, true)
		]);
		return {
			...detail,
			accounts,
			categories,
			payees,
			tags: allTags.filter((t) => !t.archived),
			allTags,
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
