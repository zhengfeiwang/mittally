import { getDb, isDemoDatabase } from '$lib/server/db/connection';
import { todayShanghai } from '$lib/server/domain/dates';
import { listAccounts } from '$lib/server/services/accounts';
import { listCategories } from '$lib/server/services/categories';
import { listPayees } from '$lib/server/services/payees';
import { listDueOccurrences } from '$lib/server/services/schedules';
import { listTags } from '$lib/server/services/tags';
import { LOCALE_COOKIE, parseLocale } from '$lib/strings';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ cookies, locals }) => {
	const db = await getDb();
	const canReadData = !locals.authEnforced || locals.authenticated;
	const [dueOccurrences, accountsRes, allTags, categories, payees] = canReadData
		? await Promise.all([
				listDueOccurrences(db),
				listAccounts(db),
				listTags(db, true),
				listCategories(db, true),
				listPayees(db, true)
			])
		: [[], { accounts: [] }, [], [], []];

	return {
		today: todayShanghai(),
		isDemo: isDemoDatabase(),
		locale: parseLocale(cookies.get(LOCALE_COOKIE)),
		authenticated: locals.authenticated,
		authEnforced: locals.authEnforced,
		dueScheduleCount: dueOccurrences.length,
		accounts: accountsRes.accounts,
		sidebarAccounts: accountsRes.accounts.filter((a) => !a.archived),
		tags: allTags.filter((t) => !t.archived),
		allTags,
		categories,
		payees
	};
};
