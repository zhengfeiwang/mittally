import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { getDb } from '$lib/server/db/connection';
import { handleApiError, parseJsonBody, requireCsrfHeader } from '$lib/server/http';
import { createCategory, listCategories } from '$lib/server/services/categories';
import type { RequestHandler } from './$types';

const createSchema = z.object({ name: z.string() });

export const GET: RequestHandler = async ({ url }) => {
	try {
		const includeArchived = url.searchParams.get('includeArchived') !== 'false';
		return json({ categories: await listCategories(await getDb(), includeArchived) });
	} catch (err) {
		return handleApiError(err);
	}
};

export const POST: RequestHandler = async ({ request }) => {
	try {
		requireCsrfHeader(request);
		const body = createSchema.parse(await parseJsonBody(request));
		const category = await createCategory(await getDb(), body.name);
		return json({ category }, { status: 201 });
	} catch (err) {
		return handleApiError(err);
	}
};
