import { getDb } from '$lib/server/db/connection';
import { listTags } from '$lib/server/services/tags';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
	return {
		tags: await listTags(await getDb(), true)
	};
};
