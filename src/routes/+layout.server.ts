import { getDb, isDemoDatabase } from '$lib/server/db/connection';
import { todayShanghai } from '$lib/server/domain/dates';
import { listDueOccurrences } from '$lib/server/services/schedules';
import { LOCALE_COOKIE, parseLocale } from '$lib/strings';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ cookies, locals }) => {
	const db = await getDb();
	const canReadData = !locals.authEnforced || locals.authenticated;
	return {
		today: todayShanghai(),
		isDemo: isDemoDatabase(),
		locale: parseLocale(cookies.get(LOCALE_COOKIE)),
		authenticated: locals.authenticated,
		authEnforced: locals.authEnforced,
		dueScheduleCount: canReadData ? (await listDueOccurrences(db)).length : 0
	};
};
