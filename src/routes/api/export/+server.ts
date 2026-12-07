import { getDb } from '$lib/server/db/connection';
import { todayShanghai } from '$lib/server/domain/dates';
import { handleApiError } from '$lib/server/http';
import { exportDataset } from '$lib/server/services/recovery';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async () => {
	try {
		const payload = await exportDataset(await getDb());
		const filename = `mittally-backup-${todayShanghai()}.json`;
		return new Response(JSON.stringify(payload, null, 2), {
			status: 200,
			headers: {
				'Content-Type': 'application/json; charset=utf-8',
				'Content-Disposition': `attachment; filename="${filename}"`,
				'Cache-Control': 'no-store'
			}
		});
	} catch (err) {
		return handleApiError(err);
	}
};
