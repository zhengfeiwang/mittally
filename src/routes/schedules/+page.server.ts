import { getDb } from '$lib/server/db/connection';
import { listAccounts } from '$lib/server/services/accounts';
import { listCategories } from '$lib/server/services/categories';
import { listPayees } from '$lib/server/services/payees';
import {
	listDueOccurrences,
	listSchedules,
	listUpcomingOccurrences
} from '$lib/server/services/schedules';
import { listTags } from '$lib/server/services/tags';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => {
	const db = getDb();
	return {
		accounts: listAccounts(db).accounts.filter((a) => !a.archived),
		categories: listCategories(db, false),
		tags: listTags(db, false),
		payees: listPayees(db, false),
		schedules: listSchedules(db),
		due: listDueOccurrences(db),
		upcoming: listUpcomingOccurrences(db, 30)
	};
};
