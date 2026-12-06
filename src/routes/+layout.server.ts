import { isDemoDatabase } from '$lib/server/db/connection';
import { todayShanghai } from '$lib/server/domain/dates';
import { LOCALE_COOKIE, parseLocale } from '$lib/strings';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ cookies }) => {
	return {
		today: todayShanghai(),
		isDemo: isDemoDatabase(),
		locale: parseLocale(cookies.get(LOCALE_COOKIE))
	};
};
