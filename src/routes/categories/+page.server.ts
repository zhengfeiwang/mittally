import { getDb } from '$lib/server/db/connection';
import { listCategories } from '$lib/server/services/categories';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
	return {
		categories: await listCategories(await getDb(), true)
	};
};
