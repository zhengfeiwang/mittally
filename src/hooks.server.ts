import { getDb } from '$lib/server/db/connection';

export async function init(): Promise<void> {
	getDb();
}
