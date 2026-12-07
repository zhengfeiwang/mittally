import { getDb } from '$lib/server/db/connection';
import { listAccounts } from '$lib/server/services/accounts';
import { listCategories } from '$lib/server/services/categories';
import { listPayees } from '$lib/server/services/payees';
import { listUpcomingOccurrences } from '$lib/server/services/schedules';
import { listTags } from '$lib/server/services/tags';
import { listTransactions } from '$lib/server/services/transactions';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ url }) => {
	const db = getDb();
	const accountId = url.searchParams.get('accountId') || undefined;
	const categoryId = url.searchParams.get('categoryId') || undefined;
	const payeeId = url.searchParams.get('payeeId') || undefined;
	const dateFrom = url.searchParams.get('dateFrom') || undefined;
	const dateTo = url.searchParams.get('dateTo') || undefined;
	const tagIds = url.searchParams.getAll('tagId').filter(Boolean);
	const tagMode: 'any' | 'all' = url.searchParams.get('tagMode') === 'all' ? 'all' : 'any';
	const untagged = url.searchParams.get('untagged') === 'true';
	const dir = url.searchParams.get('direction');
	const direction = dir === 'in' || dir === 'out' ? dir : undefined;
	const q = url.searchParams.get('q') || undefined;

	const { accounts } = listAccounts(db);
	const allTags = listTags(db, true);
	const categories = listCategories(db, true);
	const payees = listPayees(db, true);

	const { transactions, summary, totalCount, nextCursor, hasMore } = listTransactions(db, {
		accountId,
		categoryId,
		payeeId,
		dateFrom,
		dateTo,
		tagIds: !untagged && tagIds.length > 0 ? tagIds : undefined,
		tagMode,
		untagged,
		direction,
		q,
		limit: 50
	});

	const upcomingSchedules = listUpcomingOccurrences(db, 30);

	return {
		accounts,
		tags: allTags.filter((t) => !t.archived),
		allTags,
		categories,
		payees,
		transactions,
		upcomingSchedules,
		summary,
		totalCount,
		nextCursor,
		hasMore,
		filters: {
			accountId: accountId ?? '',
			categoryId: categoryId ?? '',
			payeeId: payeeId ?? '',
			dateFrom: dateFrom ?? '',
			dateTo: dateTo ?? '',
			tagIds: untagged ? [] : tagIds,
			tagMode,
			untagged,
			direction: direction ?? '',
			q: q ?? ''
		}
	};
};
