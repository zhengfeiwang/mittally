import { getDb } from '$lib/server/db/connection';
import { todayShanghai } from '$lib/server/domain/dates';
import { listAccounts } from '$lib/server/services/accounts';
import {
	getCategoryReport,
	getMonthlyReport,
	getOverviewReport,
	getTagReport
} from '$lib/server/services/reports';
import { listTags } from '$lib/server/services/tags';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url }) => {
	const db = await getDb();
	const today = todayShanghai();
	const scopeAllDates = url.searchParams.get('allDates') === 'true';

	let dateFrom = url.searchParams.get('dateFrom') || undefined;
	let dateTo = url.searchParams.get('dateTo') || undefined;
	if (!scopeAllDates && !dateFrom && !dateTo) {
		// RPT-02 default: current month through today (Asia/Shanghai)
		dateFrom = `${today.slice(0, 7)}-01`;
		dateTo = today;
	}

	const accountId = url.searchParams.get('accountId') || undefined;
	const tagIds = url.searchParams.getAll('tagId').filter(Boolean);
	const tagMode: 'any' | 'all' = url.searchParams.get('tagMode') === 'all' ? 'all' : 'any';
	const untagged = url.searchParams.get('untagged') === 'true';

	const filter = {
		dateFrom,
		dateTo,
		accountIds: accountId ? [accountId] : undefined,
		tagIds: !untagged && tagIds.length > 0 ? tagIds : undefined,
		tagMode,
		untagged
	};

	const { accounts } = await listAccounts(db);
	const allTags = await listTags(db, true);

	return {
		today,
		accounts,
		allTags,
		overview: await getOverviewReport(db, filter),
		monthly: await getMonthlyReport(db, filter),
		categories: await getCategoryReport(db, filter),
		tags: await getTagReport(db, filter),
		filters: {
			accountId: accountId ?? '',
			dateFrom: dateFrom ?? '',
			dateTo: dateTo ?? '',
			allDates: scopeAllDates,
			tagIds: untagged ? [] : tagIds,
			tagMode,
			untagged
		}
	};
};
