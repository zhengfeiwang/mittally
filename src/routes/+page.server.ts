import { getDb } from '$lib/server/db/connection';
import { listAccounts } from '$lib/server/services/accounts';
import { listTags } from '$lib/server/services/tags';
import { listTransactions } from '$lib/server/services/transactions';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => {
	const db = getDb();
	const { accounts } = listAccounts(db);
	const tags = listTags(db, false);
	const { transactions, summary } = listTransactions(db);
	return {
		accounts,
		tags,
		transactions,
		summary
	};
};
