import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { getDb } from '$lib/server/db/connection';
import { handleApiError, parseJsonBody, requireCsrfHeader } from '$lib/server/http';
import { createSchedule, listSchedules } from '$lib/server/services/schedules';
import type { RequestHandler } from './$types';

const lineSchema = z.object({
	direction: z.enum(['out', 'in']).optional(),
	amount: z.string(),
	categoryId: z.string().nullable().optional(),
	memo: z.string().nullable().optional(),
	tagIds: z.array(z.string()).optional(),
	newTagNames: z.array(z.string()).optional()
});

const scheduleSchema = z.object({
	kind: z.enum(['ordinary', 'transfer']),
	accountId: z.string(),
	toAccountId: z.string().nullable().optional(),
	direction: z.enum(['out', 'in']).optional(),
	amount: z.string(),
	payee: z.string().optional(),
	notes: z.string().optional(),
	categoryId: z.string().nullable().optional(),
	tagIds: z.array(z.string()).optional(),
	newTagNames: z.array(z.string()).optional(),
	lines: z.array(lineSchema).optional(),
	frequency: z.enum(['once', 'daily', 'weekly', 'monthly', 'yearly']),
	interval: z.number().int().positive().optional(),
	anchorDate: z.string(),
	endDate: z.string().nullable().optional(),
	endAfterCount: z.number().int().positive().nullable().optional(),
	workingDayRule: z.enum(['none', 'previous', 'next']).optional(),
	active: z.boolean().optional()
});

export const GET: RequestHandler = async () => {
	try {
		return json({ schedules: await listSchedules(await getDb()) });
	} catch (err) {
		return handleApiError(err);
	}
};

export const POST: RequestHandler = async ({ request }) => {
	try {
		requireCsrfHeader(request);
		const body = scheduleSchema.parse(await parseJsonBody(request));
		const schedule = await createSchedule(await getDb(), body);
		return json({ schedule }, { status: 201 });
	} catch (err) {
		return handleApiError(err);
	}
};
