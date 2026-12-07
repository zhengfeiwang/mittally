import { getDb } from '$lib/server/db/connection';
import { isPasswordConfigured } from '$lib/server/services/auth';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => {
	return {
		passwordConfigured: isPasswordConfigured(getDb())
	};
};
