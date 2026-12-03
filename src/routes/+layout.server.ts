import { todayShanghai } from '$lib/server/domain/dates';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = () => {
	return {
		today: todayShanghai()
	};
};
