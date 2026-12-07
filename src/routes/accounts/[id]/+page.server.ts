import { error } from '@sveltejs/kit';
import { getDb } from '$lib/server/db/connection';
import { getAccount, listAccounts } from '$lib/server/services/accounts';
import { listCategories } from '$lib/server/services/categories';
import { listPayees } from '$lib/server/services/payees';
import { listTags } from '$lib/server/services/tags';
import { listTransactions } from '$lib/server/services/transactions';
import type { ClearedState } from '$lib/types';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, url }) => {
	const db = await getDb();
	const account = await getAccount(db, params.id);
	if (!account) {
		throw error(404, 'Account not found');
	}

	const dateFrom = url.searchParams.get('dateFrom') || '';
	const dateTo = url.searchParams.get('dateTo') || '';
	const q = url.searchParams.get('q') || '';
	const clrParam = url.searchParams.get('cleared') || '';
	const cleared: ClearedState | undefined =
		clrParam === 'uncleared' || clrParam === 'cleared' || clrParam === 'reconciled'
			? clrParam
			: undefined;

	const [{ accounts }, allTags, categories, payees, txns] = await Promise.all([
		listAccounts(db),
		listTags(db, true),
		listCategories(db, true),
		listPayees(db, true),
		listTransactions(db, {
			accountId: account.id,
			dateFrom: dateFrom || undefined,
			dateTo: dateTo || undefined,
			q: q || undefined,
			cleared,
			limit: 50
		})
	]);

	return {
		account,
		accounts,
		categories,
		payees,
		tags: allTags.filter((t) => !t.archived),
		allTags,
		transactions: txns.transactions,
		summary: txns.summary,
		totalCount: txns.totalCount,
		nextCursor: txns.nextCursor,
		hasMore: txns.hasMore,
		filters: {
			dateFrom,
			dateTo,
			q,
			cleared: cleared ?? ''
		}
	};
};
