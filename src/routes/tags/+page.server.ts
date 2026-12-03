import { getDb } from '$lib/server/db/connection';
import { listTags } from '$lib/server/services/tags';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => {
	return {
		tags: listTags(getDb(), true)
	};
};
