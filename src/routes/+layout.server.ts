import { getDb, isDemoDatabase } from '$lib/server/db/connection';
import { todayShanghai } from '$lib/server/domain/dates';
import { listDueOccurrences } from '$lib/server/services/schedules';
import { LOCALE_COOKIE, parseLocale } from '$lib/strings';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ cookies, locals }) => {
	const db = getDb();
	const canReadData = !locals.authEnforced || locals.authenticated;
	return {
		today: todayShanghai(),
		isDemo: isDemoDatabase(),
		locale: parseLocale(cookies.get(LOCALE_COOKIE)),
		authenticated: locals.authenticated,
		authEnforced: locals.authEnforced,
		dueScheduleCount: canReadData ? listDueOccurrences(db).length : 0
	};
};
