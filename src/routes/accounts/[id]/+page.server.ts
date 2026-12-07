import { error } from '@sveltejs/kit';
import { getDb } from '$lib/server/db/connection';
import { getAccount, listAccounts } from '$lib/server/services/accounts';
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

	const [{ accounts }, txns] = await Promise.all([
		listAccounts(db),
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
