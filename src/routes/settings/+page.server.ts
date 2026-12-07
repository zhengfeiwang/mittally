import { getDb } from '$lib/server/db/connection';
import { isPasswordConfigured } from '$lib/server/services/auth';
import { getCalendarState } from '$lib/server/services/calendar';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
	const db = await getDb();
	return {
		calendar: await getCalendarState(db),
		passwordConfigured: await isPasswordConfigured(db)
	};
};
