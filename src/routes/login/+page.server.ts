import { getDb } from '$lib/server/db/connection';
import { isPasswordConfigured } from '$lib/server/services/auth';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
	return {
		passwordConfigured: await isPasswordConfigured(await getDb())
	};
};
