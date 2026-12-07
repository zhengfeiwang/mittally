import { getDb } from '$lib/server/db/connection';
import { listAccounts } from '$lib/server/services/accounts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
	return await listAccounts(await getDb());
};
