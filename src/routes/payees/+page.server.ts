import { getDb } from '$lib/server/db/connection';
import { listPayees } from '$lib/server/services/payees';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
	return {
		payees: await listPayees(await getDb(), true)
	};
};
