import { getDb, isDemoDatabase } from '$lib/server/db/connection';
import { todayShanghai } from '$lib/server/domain/dates';
import { listDueOccurrences } from '$lib/server/services/schedules';
import { LOCALE_COOKIE, parseLocale } from '$lib/strings';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ cookies }) => {
	const db = getDb();
	return {
		today: todayShanghai(),
		isDemo: isDemoDatabase(),
		locale: parseLocale(cookies.get(LOCALE_COOKIE)),
		dueScheduleCount: listDueOccurrences(db).length
	};
};
