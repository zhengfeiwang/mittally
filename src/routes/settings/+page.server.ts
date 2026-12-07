import { getDb } from '$lib/server/db/connection';
import { isPasswordConfigured } from '$lib/server/services/auth';
import { getCalendarState } from '$lib/server/services/calendar';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => {
	const db = getDb();
	return {
		calendar: getCalendarState(db),
		passwordConfigured: isPasswordConfigured(db)
	};
};
