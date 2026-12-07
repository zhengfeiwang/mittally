import { getDb } from '$lib/server/db/connection';
import { getCalendarState } from '$lib/server/services/calendar';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => {
	return {
		calendar: getCalendarState(getDb())
	};
};
