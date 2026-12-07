import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { getDb } from '$lib/server/db/connection';
import { handleApiError, parseJsonBody, requireCsrfHeader } from '$lib/server/http';
import { createAccount, listAccounts } from '$lib/server/services/accounts';
import type { RequestHandler } from './$types';

const createAccountSchema = z.object({
	name: z.string(),
	class: z.enum(['cash', 'credit']),
	type: z.enum(['wallet', 'debit_card', 'savings', 'digital_wallet', 'credit_card', 'other']),
	notes: z.string().nullable().optional(),
	openingDate: z.string().optional(),
	openingBalance: z.string().optional()
});

export const GET: RequestHandler = async () => {
	try {
		return json(await listAccounts(await getDb()));
	} catch (err) {
		return handleApiError(err);
	}
};

export const POST: RequestHandler = async ({ request }) => {
	try {
		requireCsrfHeader(request);
		const body = createAccountSchema.parse(await parseJsonBody(request));
		const account = await createAccount(await getDb(), body);
		return json({ account }, { status: 201 });
	} catch (err) {
		return handleApiError(err);
	}
};
