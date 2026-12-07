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

export const load: PageServerLoad = async () => {
	const db = await getDb();
	return {
		accounts: (await listAccounts(db)).accounts.filter((a) => !a.archived),
		categories: await listCategories(db, false),
		tags: await listTags(db, false),
		payees: await listPayees(db, false),
		schedules: await listSchedules(db),
		due: await listDueOccurrences(db),
		upcoming: await listUpcomingOccurrences(db, 30)
	};
};
