import { describe, expect, it } from 'vitest';
import { isOrdinary, summarize } from '$lib/server/domain/activity';
import { formatFen } from '$lib/server/domain/money';
import { EXPECTED_SUMMARIES, FIXTURE_ENTRIES, type FixtureEntry } from '../fixtures/prd-section-10';

const ordinary = FIXTURE_ENTRIES.filter((entry) => isOrdinary(entry.kind));

function matchingTags(
	entries: FixtureEntry[],
	tags: string[],
	mode: 'any' | 'all'
): FixtureEntry[] {
	return entries.filter((entry) =>
		mode === 'any'
			? tags.some((tag) => entry.tags.includes(tag))
			: tags.every((tag) => entry.tags.includes(tag))
	);
}

function inAccounts(entries: FixtureEntry[], accounts: string[]): FixtureEntry[] {
	return entries.filter((entry) => accounts.includes(entry.account));
}

describe('summarize', () => {
	it('computes count, money in, money out and net per PRD §6.2', () => {
		expect(summarize([{ amount: 100 }, { amount: -30 }, { amount: 20 }, { amount: 0 }])).toEqual({
			count: 4,
			moneyIn: 120,
			moneyOut: 30,
			net: 90
		});
	});

	it('returns zeros for an empty set', () => {
		expect(summarize([])).toEqual({ count: 0, moneyIn: 0, moneyOut: 0, net: 0 });
	});
});

describe('isOrdinary', () => {
	it('matches only the ordinary kind', () => {
		expect(isOrdinary('ordinary')).toBe(true);
		expect(isOrdinary('opening_balance')).toBe(false);
		expect(isOrdinary('transfer')).toBe(false);
	});
});

describe('PRD §10 fixture summaries', () => {
	it('all ordinary activity', () => {
		expect(summarize(ordinary)).toEqual(EXPECTED_SUMMARIES.allOrdinary);
	});

	it('Trip2026', () => {
		expect(summarize(matchingTags(ordinary, ['Trip2026'], 'any'))).toEqual(
			EXPECTED_SUMMARIES.trip2026
		);
	});

	it('Reimbursable', () => {
		expect(summarize(matchingTags(ordinary, ['Reimbursable'], 'any'))).toEqual(
			EXPECTED_SUMMARIES.reimbursable
		);
	});

	it('Any: Trip2026, Reimbursable', () => {
		expect(summarize(matchingTags(ordinary, ['Trip2026', 'Reimbursable'], 'any'))).toEqual(
			EXPECTED_SUMMARIES.anyTrip2026Reimbursable
		);
	});

	it('All: Trip2026, Reimbursable', () => {
		expect(summarize(matchingTags(ordinary, ['Trip2026', 'Reimbursable'], 'all'))).toEqual(
			EXPECTED_SUMMARIES.allTrip2026Reimbursable
		);
	});

	it('Trip2026, Savings only', () => {
		const entries = inAccounts(matchingTags(ordinary, ['Trip2026'], 'any'), ['Savings']);
		expect(summarize(entries)).toEqual(EXPECTED_SUMMARIES.trip2026SavingsOnly);
	});

	it('per-tag nets are not additive across overlapping tags', () => {
		const trip = summarize(matchingTags(ordinary, ['Trip2026'], 'any'));
		const reimb = summarize(matchingTags(ordinary, ['Reimbursable'], 'any'));
		const union = summarize(matchingTags(ordinary, ['Trip2026', 'Reimbursable'], 'any'));
		expect(trip.net + reimb.net).toBe(-20_000);
		expect(union.net).toBe(-17_000);
	});

	it('expected amounts render as the PRD §10 strings', () => {
		const all = EXPECTED_SUMMARIES.allOrdinary;
		expect(formatFen(all.moneyIn)).toBe('520.00');
		expect(formatFen(all.moneyOut)).toBe('190.00');
		expect(formatFen(all.net)).toBe('330.00');
		expect(formatFen(EXPECTED_SUMMARIES.trip2026.net)).toBe('-130.00');
	});
});
