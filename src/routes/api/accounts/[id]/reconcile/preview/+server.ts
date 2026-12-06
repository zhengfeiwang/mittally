import { json } from '@sveltejs/kit';
import { getDb } from '$lib/server/db/connection';
import { handleApiError } from '$lib/server/http';
import { getReconcilePreview } from '$lib/server/services/reconciliations';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ params }) => {
	try {
		return json(getReconcilePreview(getDb(), params.id));
	} catch (err) {
		return handleApiError(err);
	}
};
