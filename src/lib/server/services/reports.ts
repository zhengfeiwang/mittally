import type Database from 'better-sqlite3';
import type {
	ActivitySummary,
	CategoryReport,
	CategoryReportRow,
	MonthlyReport,
	MonthlyReportRow,
	OverviewReport,
	TagReport,
	TagReportRow
} from '../../types.ts';
import { summarize } from '../domain/activity.ts';
import { isValidDate, todayShanghai } from '../domain/dates.ts';
import { listAccounts } from './accounts.ts';
import { AppError } from './errors.ts';

export interface ReportFilter {
	dateFrom?: string;
	dateTo?: string;
	accountIds?: string[];
	tagIds?: string[];
	tagMode?: 'any' | 'all';
	untagged?: boolean;
}

interface PreparedReportWhere {
	ordinarySql: string;
	ordinaryParams: unknown[];
	headerSql: string;
	headerParams: unknown[];
	tagIds: string[];
	tagMode: 'any' | 'all';
}

function buildReportWhere(filter: ReportFilter): PreparedReportWhere {
	const fieldErrors: Record<string, string> = {};
	if (filter.dateFrom && !isValidDate(filter.dateFrom)) {
		fieldErrors.dateFrom = 'Invalid start date';
	}
	if (filter.dateTo && !isValidDate(filter.dateTo)) {
		fieldErrors.dateTo = 'Invalid end date';
	}
	if (filter.dateFrom && filter.dateTo && filter.dateFrom > filter.dateTo) {
		fieldErrors.dateTo = 'End date must be on or after start date';
	}
	const tagIds = [...new Set((filter.tagIds ?? []).filter(Boolean))];
	if (filter.untagged && tagIds.length > 0) {
		fieldErrors.tags = 'Untagged filter cannot be combined with selected tags';
	}
	if (Object.keys(fieldErrors).length > 0) {
		throw new AppError('VALIDATION', 'Invalid report filters', { fieldErrors });
	}

	const headerConditions: string[] = [];
	const headerParams: unknown[] = [];

	const accountIds = [...new Set((filter.accountIds ?? []).filter(Boolean))];
	if (accountIds.length > 0) {
		const ph = accountIds.map(() => '?').join(', ');
		headerConditions.push(`t.account_id IN (${ph})`);
		headerParams.push(...accountIds);
	}
	if (filter.dateFrom) {
		headerConditions.push('t.date >= ?');
		headerParams.push(filter.dateFrom);
	}
	if (filter.dateTo) {
		headerConditions.push('t.date <= ?');
		headerParams.push(filter.dateTo);
	}

	const ordinaryConditions = ["t.kind = 'ordinary'", ...headerConditions];
	const ordinaryParams = [...headerParams];
	const tagMode = filter.tagMode ?? 'any';

	if (filter.untagged) {
		ordinaryConditions.push('NOT EXISTS (SELECT 1 FROM line_tags lt WHERE lt.line_id = l.id)');
	} else if (tagIds.length > 0) {
		if (tagMode === 'all') {
			for (const tid of tagIds) {
				ordinaryConditions.push(
					'EXISTS (SELECT 1 FROM line_tags lt WHERE lt.line_id = l.id AND lt.tag_id = ?)'
				);
				ordinaryParams.push(tid);
			}
		} else {
			const ph = tagIds.map(() => '?').join(', ');
			ordinaryConditions.push(`EXISTS (
				SELECT 1 FROM line_tags lt
				WHERE lt.line_id = l.id AND lt.tag_id IN (${ph})
			)`);
			ordinaryParams.push(...tagIds);
		}
	}

	return {
		ordinarySql: ordinaryConditions.join(' AND '),
		ordinaryParams,
		headerSql: headerConditions.length > 0 ? headerConditions.join(' AND ') : '1 = 1',
		headerParams,
		tagIds,
		tagMode
	};
}

function queryOrdinarySummary(
	db: Database.Database,
	ordinarySql: string,
	ordinaryParams: unknown[]
): ActivitySummary {
	const row = db
		.prepare(
			`SELECT
				COUNT(l.id) AS line_count,
				COUNT(DISTINCT l.transaction_id) AS txn_count,
				COALESCE(SUM(CASE WHEN l.amount > 0 THEN l.amount ELSE 0 END), 0) AS money_in,
				COALESCE(SUM(CASE WHEN l.amount < 0 THEN -l.amount ELSE 0 END), 0) AS money_out
			 FROM transaction_lines l
			 JOIN transactions t ON t.id = l.transaction_id
			 WHERE ${ordinarySql}`
		)
		.get(...ordinaryParams) as {
		line_count: number;
		txn_count: number;
		money_in: number;
		money_out: number;
	};
	void summarize;
	return {
		moneyIn: row.money_in,
		moneyOut: row.money_out,
		net: row.money_in - row.money_out,
		count: row.line_count,
		transactionCount: row.txn_count
	};
}

/**
 * RPT-01 & RPT-09: Account overview, ordinary activity for the selected range,
 * and reconciliation adjustments listed separately.
 */
export function getOverviewReport(
	db: Database.Database,
	filter: ReportFilter = {},
	now: Date = new Date()
): OverviewReport {
	const { accounts, combinedBalance, includesArchived } = listAccounts(db);

	const effectiveFilter: ReportFilter = { ...filter };
	if (!filter.dateFrom && !filter.dateTo) {
		const today = todayShanghai(now);
		effectiveFilter.dateFrom = `${today.slice(0, 7)}-01`;
		effectiveFilter.dateTo = today;
	}

	const where = buildReportWhere(effectiveFilter);
	const activity = queryOrdinarySummary(db, where.ordinarySql, where.ordinaryParams);

	const adj = db
		.prepare(
			`SELECT
				COALESCE(SUM(t.amount), 0) AS total,
				COUNT(*) AS count
			 FROM transactions t
			 WHERE t.kind = 'adjustment' AND ${where.headerSql}`
		)
		.get(...where.headerParams) as { total: number; count: number };

	return {
		accounts,
		combinedBalance,
		includesArchived,
		activity,
		adjustmentsTotal: adj.total,
		adjustmentsCount: adj.count,
		dateFrom: effectiveFilter.dateFrom ?? null,
		dateTo: effectiveFilter.dateTo ?? null
	};
}

/**
 * RPT-02: Monthly activity grouped by YYYY-MM (portable SUBSTR SQL), excluding transfers/openings/adjustments.
 */
export function getMonthlyReport(db: Database.Database, filter: ReportFilter = {}): MonthlyReport {
	const where = buildReportWhere(filter);
	const rows = db
		.prepare(
			`SELECT
				SUBSTR(t.date, 1, 7) AS month,
				COUNT(l.id) AS line_count,
				COUNT(DISTINCT l.transaction_id) AS txn_count,
				COALESCE(SUM(CASE WHEN l.amount > 0 THEN l.amount ELSE 0 END), 0) AS money_in,
				COALESCE(SUM(CASE WHEN l.amount < 0 THEN -l.amount ELSE 0 END), 0) AS money_out
			 FROM transaction_lines l
			 JOIN transactions t ON t.id = l.transaction_id
			 WHERE ${where.ordinarySql}
			 GROUP BY SUBSTR(t.date, 1, 7)
			 ORDER BY month DESC`
		)
		.all(...where.ordinaryParams) as {
		month: string;
		line_count: number;
		txn_count: number;
		money_in: number;
		money_out: number;
	}[];

	const mapped: MonthlyReportRow[] = rows.map((r) => ({
		month: r.month,
		summary: {
			count: r.line_count,
			transactionCount: r.txn_count,
			moneyIn: r.money_in,
			moneyOut: r.money_out,
			net: r.money_in - r.money_out
		}
	}));

	const total = queryOrdinarySummary(db, where.ordinarySql, where.ordinaryParams);
	return { rows: mapped, total };
}

/**
 * RPT-03: Category summary (including Uncategorized), aggregating lines so split receipts
 * contribute accurately to each category. Category nets sum to the all-ordinary net.
 */
export function getCategoryReport(
	db: Database.Database,
	filter: ReportFilter = {}
): CategoryReport {
	const where = buildReportWhere(filter);
	const rows = db
		.prepare(
			`SELECT
				l.category_id AS category_id,
				c.name AS category_name,
				COALESCE(c.archived, 0) AS archived,
				COUNT(l.id) AS line_count,
				COUNT(DISTINCT l.transaction_id) AS txn_count,
				COALESCE(SUM(CASE WHEN l.amount > 0 THEN l.amount ELSE 0 END), 0) AS money_in,
				COALESCE(SUM(CASE WHEN l.amount < 0 THEN -l.amount ELSE 0 END), 0) AS money_out
			 FROM transaction_lines l
			 JOIN transactions t ON t.id = l.transaction_id
			 LEFT JOIN categories c ON c.id = l.category_id
			 WHERE ${where.ordinarySql}
			 GROUP BY l.category_id, c.name, c.archived
			 ORDER BY (l.category_id IS NULL) ASC, money_out DESC, COALESCE(c.name, '') ASC`
		)
		.all(...where.ordinaryParams) as {
		category_id: string | null;
		category_name: string | null;
		archived: number;
		line_count: number;
		txn_count: number;
		money_in: number;
		money_out: number;
	}[];

	const mapped: CategoryReportRow[] = rows.map((r) => ({
		categoryId: r.category_id,
		categoryName: r.category_name ?? 'Uncategorized',
		archived: r.archived === 1,
		summary: {
			count: r.line_count,
			transactionCount: r.txn_count,
			moneyIn: r.money_in,
			moneyOut: r.money_out,
			net: r.money_in - r.money_out
		}
	}));

	const total = queryOrdinarySummary(db, where.ordinarySql, where.ordinaryParams);
	return { rows: mapped, total };
}

/**
 * RPT-04: Tag summary over custom dates/accounts.
 * Per-tag rows show each tag's matching ordinary lines (non-additive due to overlap).
 * `combinedSummary` queries the deduplicated union/intersection of selected tags (or all matching
 * ordinary lines when no tags are selected) — never by summing per-tag nets (§6.4).
 */
export function getTagReport(db: Database.Database, filter: ReportFilter = {}): TagReport {
	const where = buildReportWhere(filter);
	const combinedSummary = queryOrdinarySummary(db, where.ordinarySql, where.ordinaryParams);

	const tagConditions = ["t.kind = 'ordinary'", where.headerSql];
	const tagParams = [...where.headerParams];
	if (where.tagIds.length > 0) {
		const ph = where.tagIds.map(() => '?').join(', ');
		tagConditions.push(`tg.id IN (${ph})`);
		tagParams.push(...where.tagIds);
	}

	const rows = db
		.prepare(
			`SELECT
				tg.id AS tag_id,
				tg.name AS tag_name,
				tg.archived AS archived,
				COUNT(l.id) AS line_count,
				COUNT(DISTINCT l.transaction_id) AS txn_count,
				COALESCE(SUM(CASE WHEN l.amount > 0 THEN l.amount ELSE 0 END), 0) AS money_in,
				COALESCE(SUM(CASE WHEN l.amount < 0 THEN -l.amount ELSE 0 END), 0) AS money_out
			 FROM line_tags lt
			 JOIN tags tg ON tg.id = lt.tag_id
			 JOIN transaction_lines l ON l.id = lt.line_id
			 JOIN transactions t ON t.id = l.transaction_id
			 WHERE ${tagConditions.join(' AND ')}
			 GROUP BY tg.id, tg.name, tg.archived
			 ORDER BY money_out DESC, tg.name_normalized ASC`
		)
		.all(...tagParams) as {
		tag_id: string;
		tag_name: string;
		archived: number;
		line_count: number;
		txn_count: number;
		money_in: number;
		money_out: number;
	}[];

	const mapped: TagReportRow[] = rows.map((r) => ({
		tagId: r.tag_id,
		tagName: r.tag_name,
		archived: r.archived === 1,
		summary: {
			count: r.line_count,
			transactionCount: r.txn_count,
			moneyIn: r.money_in,
			moneyOut: r.money_out,
			net: r.money_in - r.money_out
		}
	}));

	return {
		rows: mapped,
		combinedSummary,
		selectedTagIds: where.tagIds,
		tagMode: where.tagMode
	};
}
