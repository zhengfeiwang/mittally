import { describe, expect, it } from 'vitest';
import { isOrdinary, summarize } from '$lib/server/domain/activity';
import { formatFen } from '$lib/server/domain/money';
import {
	EXPECTED_B_SUMMARIES,
	EXPECTED_SUMMARIES,
	FIXTURE_B_ENTRIES,
	FIXTURE_ENTRIES,
	type FixtureEntry
} from '../fixtures/prd-section-10';

interface IndexedLine {
	transactionId: string;
	account: string;
	amount: number;
	category?: string;
	tags: string[];
}

function ordinaryLines(entries: FixtureEntry[]): IndexedLine[] {
	return entries
		.filter((entry) => isOrdinary(entry.kind))
		.flatMap((entry) =>
			entry.lines.map((line) => ({
				transactionId: entry.ref,
				account: entry.account,
				amount: line.amount,
				category: line.category,
				tags: line.tags
			}))
		);
}

function matchingTags(lines: IndexedLine[], tags: string[], mode: 'any' | 'all'): IndexedLine[] {
	return lines.filter((line) =>
		mode === 'any'
			? tags.some((tag) => line.tags.includes(tag))
			: tags.every((tag) => line.tags.includes(tag))
	);
}

function inAccounts(lines: IndexedLine[], accounts: string[]): IndexedLine[] {
	return lines.filter((line) => accounts.includes(line.account));
}

function inCategory(lines: IndexedLine[], category: string): IndexedLine[] {
	return lines.filter((line) => line.category === category);
}

const ordinaryA = ordinaryLines(FIXTURE_ENTRIES);
const ordinaryB = ordinaryLines(FIXTURE_B_ENTRIES);

describe('summarize', () => {
	it('computes line count, distinct transaction count, money in, money out and net per PRD v2 §6.2', () => {
		expect(
			summarize([
				{ amount: 100, transactionId: 't1' },
				{ amount: -30, transactionId: 't2' },
				{ amount: -20, transactionId: 't2' },
				{ amount: 20, transactionId: 't3' },
				{ amount: 0, transactionId: 't4' }
			])
		).toEqual({
			count: 5,
			transactionCount: 4,
			moneyIn: 120,
			moneyOut: 50,
			net: 70
		});
	});

	it('returns zeros for an empty set', () => {
		expect(summarize([])).toEqual({
			count: 0,
			transactionCount: 0,
			moneyIn: 0,
			moneyOut: 0,
			net: 0
		});
	});
});

describe('isOrdinary', () => {
	it('matches only the ordinary kind (excluding opening, transfer, and adjustment)', () => {
		expect(isOrdinary('ordinary')).toBe(true);
		expect(isOrdinary('opening_balance')).toBe(false);
		expect(isOrdinary('transfer')).toBe(false);
		expect(isOrdinary('adjustment')).toBe(false);
	});
});

describe('PRD §10 fixture A summaries (v1 baseline)', () => {
	it('all ordinary activity', () => {
		expect(summarize(ordinaryA)).toEqual(EXPECTED_SUMMARIES.allOrdinary);
	});

	it('Trip2026', () => {
		expect(summarize(matchingTags(ordinaryA, ['Trip2026'], 'any'))).toEqual(
			EXPECTED_SUMMARIES.trip2026
		);
	});

	it('Reimbursable', () => {
		expect(summarize(matchingTags(ordinaryA, ['Reimbursable'], 'any'))).toEqual(
			EXPECTED_SUMMARIES.reimbursable
		);
	});

	it('Any: Trip2026, Reimbursable', () => {
		expect(summarize(matchingTags(ordinaryA, ['Trip2026', 'Reimbursable'], 'any'))).toEqual(
			EXPECTED_SUMMARIES.anyTrip2026Reimbursable
		);
	});

	it('All: Trip2026, Reimbursable', () => {
		expect(summarize(matchingTags(ordinaryA, ['Trip2026', 'Reimbursable'], 'all'))).toEqual(
			EXPECTED_SUMMARIES.allTrip2026Reimbursable
		);
	});

	it('Trip2026, Savings only', () => {
		const lines = inAccounts(matchingTags(ordinaryA, ['Trip2026'], 'any'), ['Savings']);
		expect(summarize(lines)).toEqual(EXPECTED_SUMMARIES.trip2026SavingsOnly);
	});

	it('per-tag nets are not additive across overlapping tags', () => {
		const trip = summarize(matchingTags(ordinaryA, ['Trip2026'], 'any'));
		const reimb = summarize(matchingTags(ordinaryA, ['Reimbursable'], 'any'));
		const union = summarize(matchingTags(ordinaryA, ['Trip2026', 'Reimbursable'], 'any'));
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

describe('PRD §10 fixture B summaries (v2 splits, per-line tags, adjustment exclusion)', () => {
	it('all ordinary activity excludes transfer and reconciliation adjustment', () => {
		expect(summarize(ordinaryB)).toEqual(EXPECTED_B_SUMMARIES.allOrdinary);
	});

	it('Moving tag counts only the tagged lines (5 lines across 4 transactions)', () => {
		expect(summarize(matchingTags(ordinaryB, ['Moving'], 'any'))).toEqual(
			EXPECTED_B_SUMMARIES.moving
		);
	});

	it('Reimbursable tag matches only line 1 of Restaurant', () => {
		expect(summarize(matchingTags(ordinaryB, ['Reimbursable'], 'any'))).toEqual(
			EXPECTED_B_SUMMARIES.reimbursable
		);
	});

	it('Any: Moving, Reimbursable', () => {
		expect(summarize(matchingTags(ordinaryB, ['Moving', 'Reimbursable'], 'any'))).toEqual(
			EXPECTED_B_SUMMARIES.anyMovingReimbursable
		);
	});

	it('All: Moving, Reimbursable evaluates per line', () => {
		expect(summarize(matchingTags(ordinaryB, ['Moving', 'Reimbursable'], 'all'))).toEqual(
			EXPECTED_B_SUMMARIES.allMovingReimbursable
		);
	});

	it('Moving, Credit Card only', () => {
		const lines = inAccounts(matchingTags(ordinaryB, ['Moving'], 'any'), ['Credit Card']);
		expect(summarize(lines)).toEqual(EXPECTED_B_SUMMARIES.movingCreditCardOnly);
	});

	it('category totals sum to the all-ordinary net', () => {
		const groceries = summarize(inCategory(ordinaryB, 'Groceries'));
		const household = summarize(inCategory(ordinaryB, 'Household'));
		const dining = summarize(inCategory(ordinaryB, 'Dining'));
		expect(groceries).toEqual(EXPECTED_B_SUMMARIES.categoryGroceries);
		expect(household).toEqual(EXPECTED_B_SUMMARIES.categoryHousehold);
		expect(dining).toEqual(EXPECTED_B_SUMMARIES.categoryDining);
		expect(groceries.net + household.net + dining.net).toBe(EXPECTED_B_SUMMARIES.allOrdinary.net);
	});
});
