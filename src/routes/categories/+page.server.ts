import { getDb } from '$lib/server/db/connection';
import { listCategories } from '$lib/server/services/categories';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => {
	return {
		categories: listCategories(getDb(), true)
	};
};
