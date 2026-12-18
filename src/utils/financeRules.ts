import {
  AcademicYearFundRow,
  AcademicYearMonthRow,
  AcademicYearRange,
  AcademicYearReport,
  ArrearsAgingInfo,
  ArrearsAgingSummary,
  BankMatchSuggestion,
  BankStatementMutation,
  BILLING_CYCLE_LABELS,
  BillingCycle,
  Budget,
  Cadet,
  CadetClearance,
  DEFAULT_CADET_MAJORS,
  CalendarDeadline,
  CashAdvance,
  Cashflow,
  Category,
  DeadlineCalendarItem,
  DueReminder,
  FundBalanceSummary,
  FundSource,
  FundSourceKind,
  GeneralLedgerResult,
  Invoice,
  InvoiceStatus,
  MultiPaymentPlan,
  LedgerRow,
  MonthlyClosing,
  PaymentAllocation,
  PaymentMethod,
  PermissionKey,
  ProofStatus,
  ROLE_PERMISSIONS,
  SCHOOL_NAME,
  STAMP_DUTY_AMOUNT_IDR,
  STAMP_DUTY_THRESHOLD_IDR,
  STANDARD_CADET_FEE_PRESETS,
  TransactionType,
  UserRole,
  WeeklyBankReconciliationSummary,
} from '../types/finance';

// Helper tanggal/format dipindah ke dateFormat.ts (slice seam graphify);
// financeRules tetap mengekspor ulang nama publiknya agar semua import
// path lama tidak berubah, dan mengimpor yang masih dipakai internal.
import { MONTH_NAMES_ID, formatDateID, formatMonthLabel, getTodayISO } from './dateFormat';

export {
  addDaysISO,
  APP_TIME_ZONE,
  formatDateID,
  formatMonthLabel,
  formatTimeID,
  getCurrentMonthISO,
  getTodayISO,
} from './dateFormat';

const CADET_FEE_CATEGORY_IDS = new Set<string>(STANDARD_CADET_FEE_PRESETS.map((p) => p.id));

/** Kategori iuran taruna wajib dicatat lewat invoice, bukan arus kas bebas. */
// shortcut: dikenali dari ID preset resmi; kategori taruna buatan admin dengan ID
// lain akan dianggap pemasukan umum. Ganti ke flag kategori bila itu dibutuhkan.
export function isCadetFeeCategory(categoryId: string): boolean {
  return CADET_FEE_CATEGORY_IDS.has(categoryId);
}

export function formatIDR(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe);
  const formatted = abs.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  // Non-breaking space: "Rp 100.000" tidak pernah pecah baris meskipun kolom sempit (mobile).
  return `${sign}Rp ${formatted}`;
}

/**
 * Id dokumen counter nomor referensi per prefix + bulan di koleksi `counters`.
 */
export function referenceCounterId(prefix: string, periodMonth: string): string {
  return `ref-${prefix}-${periodMonth.replace('-', '')}`;
}

/**
 * Format nomor referensi akhir dari prefix + bulan + nomor urut (3 digit).
 */
export function formatReferenceNo(
  prefix: string,
  periodMonth: string,
  seq: number
): string {
  const head = `${prefix}-${periodMonth.replace('-', '')}-`;
  return `${head}${String(seq).padStart(3, '0')}`;
}

/**
 * Nomor referensi berurutan per prefix + bulan, dihitung dari nomor yang sudah
 * ada (bukan jumlah baris), sehingga penghapusan tidak memakai ulang nomor lama.
 *
 * Hanya dipakai jalur demo (snapshot klien). Jalur cloud memakai
 * `claimReferenceNo` (dokumen counter server, atomic) agar dua penulisan
 * simultan tak pernah memakai nomor identik.
 */
export function nextReferenceNo(
  prefix: string,
  periodMonth: string,
  existingReferences: Iterable<string>
): string {
  const head = `${prefix}-${periodMonth.replace('-', '')}-`;
  let max = 0;
  for (const ref of existingReferences) {
    if (!ref.startsWith(head)) continue;
    const seq = Number(ref.slice(head.length));
    if (Number.isInteger(seq) && seq > max) max = seq;
  }
  return formatReferenceNo(prefix, periodMonth, max + 1);
}

export function canPerformAction(role: UserRole, permission: PermissionKey): boolean {
  return Boolean(ROLE_PERMISSIONS[role]?.[permission]);
}

export function emailToInviteId(email: string): string {
  const normalized = email.trim().toLowerCase();
  const slug = normalized.replace(/[^a-z0-9]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
  return `inv_${slug}`.slice(0, 128);
}

export function normalizeWhatsAppPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) {
    return `62${digits.slice(1)}`;
  }
  if (digits.startsWith('62')) {
    return digits;
  }
  if (digits.startsWith('8')) {
    return `62${digits}`;
  }
  return digits;
}

export function getInvoiceDiscount(invoice: Pick<Invoice, 'totalAmount' | 'discountAmount'>): number {
  const raw = Number(invoice.discountAmount ?? 0);
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return Math.min(invoice.totalAmount, Math.round(raw));
}

export function getInvoiceNetAmount(invoice: Pick<Invoice, 'totalAmount' | 'discountAmount'>): number {
  return Math.max(0, invoice.totalAmount - getInvoiceDiscount(invoice));
}

export function getInvoiceRemaining(
  invoice: Pick<Invoice, 'totalAmount' | 'discountAmount' | 'paidAmount'>
): number {
  return Math.max(0, getInvoiceNetAmount(invoice) - invoice.paidAmount);
}

export interface InstallmentResult {
  valid: boolean;
  error?: string;
  newPaidAmount: number;
  remainingAmount: number;
  newStatus: InvoiceStatus;
}

/**
 * Applies an installment (cicilan) or full payment to an invoice with strict bounds validation.
 * Automatically honors any scholarship/discount applied to the invoice.
 */
export function applyInstallmentPayment(
  invoice: Pick<Invoice, 'totalAmount' | 'discountAmount' | 'paidAmount' | 'status' | 'allowInstallment'>,
  paymentAmount: number
): InstallmentResult {
  const netAmount = getInvoiceNetAmount(invoice);
  if (invoice.status === 'lunas' || invoice.paidAmount >= netAmount) {
    return {
      valid: false,
      error: 'Tagihan ini sudah lunas dan tidak dapat dibayar lagi.',
      newPaidAmount: invoice.paidAmount,
      remainingAmount: 0,
      newStatus: 'lunas',
    };
  }

  const remainingBefore = Math.max(0, netAmount - invoice.paidAmount);
  if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
    return {
      valid: false,
      error: 'Nominal pembayaran harus lebih besar dari Rp 0.',
      newPaidAmount: invoice.paidAmount,
      remainingAmount: remainingBefore,
      newStatus: invoice.status,
    };
  }

  if (paymentAmount > remainingBefore) {
    return {
      valid: false,
      error: `Nominal melebihi sisa tagihan (${formatIDR(remainingBefore)}).`,
      newPaidAmount: invoice.paidAmount,
      remainingAmount: remainingBefore,
      newStatus: invoice.status,
    };
  }

  if (!invoice.allowInstallment && paymentAmount < remainingBefore) {
    return {
      valid: false,
      error: `Tagihan ini tidak mengizinkan cicilan; wajib pelunasan penuh (${formatIDR(remainingBefore)}).`,
      newPaidAmount: invoice.paidAmount,
      remainingAmount: remainingBefore,
      newStatus: invoice.status,
    };
  }

  const newPaidAmount = invoice.paidAmount + paymentAmount;
  const remainingAmount = Math.max(0, netAmount - newPaidAmount);
  const newStatus: InvoiceStatus =
    remainingAmount === 0 ? 'lunas' : newPaidAmount > 0 ? 'cicilan' : 'belum_bayar';

  return {
    valid: true,
    newPaidAmount,
    remainingAmount,
    newStatus,
  };
}

/**
 * Perencana pembayaran multi-tagihan SEKALIGUS (Model B + titipan).
 *
 * Memecah satu total pembayaran tunai/transfer menjadi alokasi FIFO per kategori:
 * untuk setiap kategori terpilih (urutan indeks), semua invoice belum-lunas
 * dari yang tertua (periodMonth terkecil) dilunasi bertahap. Sisa uang yang
 * tidak habis untuk invoice yang ada menjadi saldo titipan di muka pada
 * kategori pertama terpilih. Murni (tanpa I/O) agar mudah diuji dan dipakai
 * ulang oleh dialog maupun transaksi cloud.
 */
export function planMultiPayment(params: {
  invoices: Invoice[];
  cadetId: string;
  categoryIds: string[];
  totalAmount: number;
}): MultiPaymentPlan {
  const categoryIds = [...new Set(params.categoryIds.map((c) => c.trim()).filter(Boolean))];
  const totalAmount = Math.round(Number(params.totalAmount) || 0);
  if (categoryIds.length === 0) {
    return { allocations: [], titipanAmount: 0, titipanCategoryId: '', allocatedTotal: 0, valid: false, error: 'Pilih minimal satu pos iuran.' };
  }
  if (!Number.isFinite(totalAmount) || totalAmount <= 0) {
    return { allocations: [], titipanAmount: 0, titipanCategoryId: categoryIds[0], allocatedTotal: 0, valid: false, error: 'Nominal pembayaran harus lebih besar dari Rp 0.' };
  }
  let remaining = totalAmount;
  const allocations: MultiPaymentPlan['allocations'] = [];
  for (const categoryId of categoryIds) {
    const openInvoices = params.invoices
      .filter((inv) => inv.cadetId === params.cadetId && inv.categoryId === categoryId && getInvoiceRemaining(inv) > 0)
      .sort((a, b) => a.periodMonth.localeCompare(b.periodMonth) || a.id.localeCompare(b.id));
    for (const inv of openInvoices) {
      if (remaining <= 0) break;
      const owe = getInvoiceRemaining(inv);
      const take = Math.min(owe, remaining);
      allocations.push({
        invoiceId: inv.id,
        periodMonth: inv.periodMonth,
        categoryId: inv.categoryId,
        categoryName: inv.categoryName,
        amount: take,
      });
      remaining -= take;
    }
    if (remaining <= 0) break;
  }
  return {
    allocations,
    titipanAmount: remaining,
    titipanCategoryId: categoryIds[0],
    allocatedTotal: totalAmount - remaining,
    valid: true,
  };
}

/** Berapa banyak saldo titipan yang dipakai satu invoice baru (tidak melebihi sisa invoice). */
export function titipanForInvoice(
  balance: number,
  invoice: Pick<Invoice, 'totalAmount' | 'discountAmount' | 'paidAmount'>
): number {
  const bal = Number.isFinite(balance) ? Math.max(0, Math.round(balance)) : 0;
  return Math.min(bal, getInvoiceRemaining(invoice));
}

/** Status invoice setelah memakai titipan sebesar useAmount. */
/** Validasi nominal refund titipan terhadap saldo saat ini (murni, untuk unit test). */
export function validateTitipanRefund(balance: number, amount: number): { valid: boolean; error?: string } {
  const bal = Number.isFinite(balance) ? Math.max(0, Math.round(balance)) : 0;
  if (!Number.isFinite(amount) || amount <= 0) {
    return { valid: false, error: 'Nominal refund harus lebih besar dari Rp 0.' };
  }
  if (amount > bal) {
    return { valid: false, error: `Nominal refund (${formatIDR(amount)}) melebihi saldo titipan (${formatIDR(bal)}).` };
  }
  return { valid: true };
}
export function statusAfterTitipan(
  invoice: Pick<Invoice, 'totalAmount' | 'discountAmount' | 'paidAmount'>,
  useAmount: number
): InvoiceStatus {
  const nextPaid = invoice.paidAmount + Math.max(0, Math.round(useAmount));
  return getInvoiceRemaining({ totalAmount: invoice.totalAmount, discountAmount: invoice.discountAmount, paidAmount: nextPaid }) === 0
    ? 'lunas'
    : nextPaid > 0
      ? 'cicilan'
      : 'belum_bayar';
}

/**
 * Reverses an installment/receipt that was already credited to an invoice.
 * Used by the contra-journal flow so cash and receivables move together.
 */
export function reverseInstallmentPayment(
  invoice: Pick<Invoice, 'totalAmount' | 'discountAmount' | 'paidAmount' | 'status'>,
  reversalAmount: number
): InstallmentResult {
  const netAmount = getInvoiceNetAmount(invoice);
  if (!Number.isFinite(reversalAmount) || reversalAmount <= 0) {
    return {
      valid: false,
      error: 'Nominal pembalikan harus lebih besar dari Rp 0.',
      newPaidAmount: invoice.paidAmount,
      remainingAmount: Math.max(0, netAmount - invoice.paidAmount),
      newStatus: invoice.status,
    };
  }
  if (reversalAmount > invoice.paidAmount) {
    return {
      valid: false,
      error: `Pembalikan melebihi pembayaran tercatat (${formatIDR(invoice.paidAmount)}).`,
      newPaidAmount: invoice.paidAmount,
      remainingAmount: Math.max(0, netAmount - invoice.paidAmount),
      newStatus: invoice.status,
    };
  }

  const newPaidAmount = invoice.paidAmount - reversalAmount;
  const remainingAmount = Math.max(0, netAmount - newPaidAmount);
  const newStatus: InvoiceStatus =
    remainingAmount === 0 ? 'lunas' : newPaidAmount > 0 ? 'cicilan' : 'belum_bayar';

  return { valid: true, newPaidAmount, remainingAmount, newStatus };
}

/**
 * Classifies arrears aging for an invoice:
 * - 'lancar': paid or not yet past dueDate
 * - '1_bulan': overdue 1..30 days
 * - '2_3_bulan': overdue 31..90 days
 * - 'lebih_3_bulan': overdue > 90 days
 */
export function classifyArrearsAging(
  invoice: Pick<Invoice, 'totalAmount' | 'discountAmount' | 'paidAmount' | 'dueDate' | 'status'>,
  todayIso: string
): ArrearsAgingInfo {
  const remaining = getInvoiceRemaining(invoice);
  if (remaining <= 0 || invoice.status === 'lunas') {
    return { bucket: 'lancar', overdueDays: 0, label: 'Lunas' };
  }
  const diff = diffDaysISO(invoice.dueDate, todayIso); // negative = overdue
  if (diff >= 0) {
    return { bucket: 'lancar', overdueDays: 0, label: 'Belum Jatuh Tempo' };
  }
  const overdueDays = Math.abs(diff);
  if (overdueDays <= 30) {
    return { bucket: '1_bulan', overdueDays, label: `1 Bulan (${overdueDays} hr)` };
  }
  if (overdueDays <= 90) {
    return { bucket: '2_3_bulan', overdueDays, label: `2–3 Bulan (${overdueDays} hr)` };
  }
  return { bucket: 'lebih_3_bulan', overdueDays, label: `> 3 Bulan (${overdueDays} hr)` };
}

export function computeArrearsAgingSummary(
  invoices: Invoice[],
  todayIso: string
): ArrearsAgingSummary {
  const summary: ArrearsAgingSummary = {
    bucket1Count: 0,
    bucket1Amount: 0,
    bucket2to3Count: 0,
    bucket2to3Amount: 0,
    bucketOver3Count: 0,
    bucketOver3Amount: 0,
    totalOverdueCount: 0,
    totalOverdueAmount: 0,
  };

  for (const inv of invoices) {
    const remaining = getInvoiceRemaining(inv);
    if (remaining <= 0 || inv.status === 'lunas') continue;
    const aging = classifyArrearsAging(inv, todayIso);
    if (aging.bucket === '1_bulan') {
      summary.bucket1Count += 1;
      summary.bucket1Amount += remaining;
      summary.totalOverdueCount += 1;
      summary.totalOverdueAmount += remaining;
    } else if (aging.bucket === '2_3_bulan') {
      summary.bucket2to3Count += 1;
      summary.bucket2to3Amount += remaining;
      summary.totalOverdueCount += 1;
      summary.totalOverdueAmount += remaining;
    } else if (aging.bucket === 'lebih_3_bulan') {
      summary.bucketOver3Count += 1;
      summary.bucketOver3Amount += remaining;
      summary.totalOverdueCount += 1;
      summary.totalOverdueAmount += remaining;
    }
  }

  return summary;
}

/**
 * Evaluates strict SMK Maritim Nusantara Kupang clearance policy:
 * Taruna MUST have zero net arrears (after scholarship/discount) to take Ujian Semester,
 * participate in PKL di Kapal, or process Pindah Sekolah.
 */
export function evaluateCadetClearance(
  cadetId: string,
  invoices: Invoice[],
  todayIso: string
): CadetClearance {
  return buildCadetClearances(invoices.filter((inv) => inv.cadetId === cadetId), todayIso).get(cadetId) ?? {
    cadetId,
    totalBilled: 0,
    totalDiscount: 0,
    totalPaid: 0,
    totalArrears: 0,
    unpaidInvoiceCount: 0,
    overdueInvoiceCount: 0,
    canTakeExam: true,
    canJoinShipPKL: true,
    canTransferSchool: true,
    statusLabel: 'Memenuhi Syarat',
  };
}

/**
 * Kelayakan semua taruna dalam SATU lintasan atas daftar tagihan.
 * Setara dengan memanggil evaluateCadetClearance per taruna, tetapi tanpa
 * filter O(tagihan) per taruna (450 × 12.000 → sekali jalan). Dipakai
 * FinanceContext untuk peta clearances.
 */
export function buildCadetClearances(
  invoices: Invoice[],
  todayIso: string
): Map<string, CadetClearance> {
  const byCadet = new Map<string, {
    totalBilled: number;
    totalDiscount: number;
    totalPaid: number;
    unpaidInvoiceCount: number;
    overdueInvoiceCount: number;
  }>();
  for (const inv of invoices) {
    let agg = byCadet.get(inv.cadetId);
    if (!agg) {
      agg = { totalBilled: 0, totalDiscount: 0, totalPaid: 0, unpaidInvoiceCount: 0, overdueInvoiceCount: 0 };
      byCadet.set(inv.cadetId, agg);
    }
    const disc = getInvoiceDiscount(inv);
    const net = getInvoiceNetAmount(inv);
    agg.totalBilled += net;
    agg.totalDiscount += disc;
    agg.totalPaid += inv.paidAmount;
    if (Math.max(0, net - inv.paidAmount) > 0) {
      agg.unpaidInvoiceCount += 1;
      if (inv.dueDate < todayIso) agg.overdueInvoiceCount += 1;
    }
  }
  const result = new Map<string, CadetClearance>();
  for (const [cadetId, agg] of byCadet) {
    const totalArrears = Math.max(0, agg.totalBilled - agg.totalPaid);
    const isClear = totalArrears === 0;
    result.set(cadetId, {
      cadetId,
      totalBilled: agg.totalBilled,
      totalDiscount: agg.totalDiscount,
      totalPaid: agg.totalPaid,
      totalArrears,
      unpaidInvoiceCount: agg.unpaidInvoiceCount,
      overdueInvoiceCount: agg.overdueInvoiceCount,
      canTakeExam: isClear,
      canJoinShipPKL: isClear,
      canTransferSchool: isClear,
      statusLabel: isClear ? 'Memenuhi Syarat' : 'Tertahan (Belum Lunas)',
    });
  }
  return result;
}

export interface BudgetRealizationRow {
  budgetId: string;
  categoryId: string;
  categoryName: string;
  type: 'pemasukan' | 'pengeluaran';
  allocatedAmount: number;
  realizedAmount: number;
  varianceAmount: number;
  absorptionPercent: number;
  statusLabel: 'Terkendali' | 'Mendekati Pagu' | 'Melebihi Pagu' | 'Target Tercapai' | 'Dalam Proses';
  notes: string;
}

export interface MonthlyRecap {
  periodMonth: string;
  monthIncome: number;
  monthExpense: number;
  monthNet: number;
  cumulativeBalance: number;
  totalArrearsAllTime: number;
  periodBilled: number;
  periodCollected: number;
  collectionRatePercent: number;
  budgetRows: BudgetRealizationRow[];
  totalExpenseBudget: number;
  totalExpenseRealized: number;
}

export function computeMonthlyRecap(
  cashflows: Cashflow[],
  budgets: Budget[],
  invoices: Invoice[],
  periodMonth: string,
  fundSources: FundSource[] = []
): MonthlyRecap {
  let monthIncome = 0;
  let monthExpense = 0;
  let cumulativeBalance = fundSources.reduce(
    (sum, fund) => sum + (Number.isFinite(fund.openingBalance) ? fund.openingBalance : 0),
    0
  );

  const realizedByCategory = new Map<string, number>();

  for (const tx of cashflows) {
    if (tx.periodMonth <= periodMonth) {
      cumulativeBalance += tx.type === 'pemasukan' ? tx.amount : -tx.amount;
    }
    if (tx.periodMonth === periodMonth) {
      if (tx.type === 'pemasukan') {
        monthIncome += tx.amount;
      } else {
        monthExpense += tx.amount;
      }
      realizedByCategory.set(tx.categoryId, (realizedByCategory.get(tx.categoryId) ?? 0) + tx.amount);
    }
  }

  let totalArrearsAllTime = 0;
  let periodBilled = 0;
  let periodCollected = 0;

  for (const inv of invoices) {
    const net = getInvoiceNetAmount(inv);
    const rem = Math.max(0, net - inv.paidAmount);
    totalArrearsAllTime += rem;
    if (inv.periodMonth === periodMonth) {
      periodBilled += net;
      periodCollected += inv.paidAmount;
    }
  }

  const periodBudgets = budgets.filter((b) => b.periodMonth === periodMonth);
  let totalExpenseBudget = 0;
  let totalExpenseRealized = 0;

  const budgetRows: BudgetRealizationRow[] = periodBudgets.map((b) => {
    const realized = realizedByCategory.get(b.categoryId) ?? 0;
    const pct = b.allocatedAmount > 0 ? Math.round((realized / b.allocatedAmount) * 100) : 0;
    const variance = b.allocatedAmount - realized;

    if (b.type === 'pengeluaran') {
      totalExpenseBudget += b.allocatedAmount;
      totalExpenseRealized += realized;
    }

    let statusLabel: BudgetRealizationRow['statusLabel'];
    if (b.type === 'pengeluaran') {
      if (realized > b.allocatedAmount) statusLabel = 'Melebihi Pagu';
      else if (pct >= 85) statusLabel = 'Mendekati Pagu';
      else statusLabel = 'Terkendali';
    } else {
      statusLabel = realized >= b.allocatedAmount ? 'Target Tercapai' : 'Dalam Proses';
    }

    return {
      budgetId: b.id,
      categoryId: b.categoryId,
      categoryName: b.categoryName,
      type: b.type,
      allocatedAmount: b.allocatedAmount,
      realizedAmount: realized,
      varianceAmount: variance,
      absorptionPercent: pct,
      statusLabel,
      notes: b.notes,
    };
  });

  const collectionRatePercent =
    periodBilled > 0 ? Math.round((periodCollected / periodBilled) * 100) : 100;

  return {
    periodMonth,
    monthIncome,
    monthExpense,
    monthNet: monthIncome - monthExpense,
    cumulativeBalance,
    totalArrearsAllTime,
    periodBilled,
    periodCollected,
    collectionRatePercent,
    budgetRows,
    totalExpenseBudget,
    totalExpenseRealized,
  };
}

/**
 * Computes cumulative & monthly balances per FundSource / Kantong Kas up to periodMonth.
 * Guarantees sum(result.currentBalance) === computeMonthlyRecap(..., fundSources).cumulativeBalance
 * by isolating any legacy cashflows without a matching fundSourceId into a dedicated bucket.
 */
export function computeFundBalances(
  fundSources: FundSource[],
  cashflows: Cashflow[],
  periodMonth: string
): FundBalanceSummary[] {
  const summaries = new Map<string, FundBalanceSummary>();

  for (const fund of fundSources) {
    const opening = Number.isFinite(fund.openingBalance) ? fund.openingBalance : 0;
    summaries.set(fund.id, {
      fundId: fund.id,
      fundName: fund.name,
      kind: fund.kind,
      accountInfo: fund.accountInfo,
      active: fund.active,
      openingBalance: opening,
      monthIncome: 0,
      monthExpense: 0,
      cumulativeIncome: 0,
      cumulativeExpense: 0,
      currentBalance: opening,
      transactionCount: 0,
    });
  }

  let legacyBucket: FundBalanceSummary | null = null;

  for (const tx of cashflows) {
    if (tx.periodMonth > periodMonth) continue;

    let target = tx.fundSourceId ? summaries.get(tx.fundSourceId) : undefined;
    if (!target) {
      if (!legacyBucket) {
        legacyBucket = {
          fundId: '__unassigned__',
          fundName: 'Kas Umum (Tanpa Sumber Dana)',
          kind: 'pos_dana',
          accountInfo: 'Transaksi sebelum pemisahan kantong kas',
          active: true,
          openingBalance: 0,
          monthIncome: 0,
          monthExpense: 0,
          cumulativeIncome: 0,
          cumulativeExpense: 0,
          currentBalance: 0,
          transactionCount: 0,
        };
      }
      target = legacyBucket;
    }

    target.transactionCount += 1;
    if (tx.type === 'pemasukan') {
      target.cumulativeIncome += tx.amount;
      target.currentBalance += tx.amount;
      if (tx.periodMonth === periodMonth) {
        target.monthIncome += tx.amount;
      }
    } else {
      target.cumulativeExpense += tx.amount;
      target.currentBalance -= tx.amount;
      if (tx.periodMonth === periodMonth) {
        target.monthExpense += tx.amount;
      }
    }
  }

  const rows = Array.from(summaries.values());
  if (legacyBucket) {
    rows.push(legacyBucket);
  }
  return rows;
}

/**
 * Picks the most appropriate active FundSource ID for a given category ID.
 */
export function suggestFundSourceForCategory(
  categoryId: string,
  fundSources: FundSource[]
): string {
  const activeFunds = fundSources.filter((f) => f.active);
  const pool = activeFunds.length > 0 ? activeFunds : fundSources;
  if (pool.length === 0) return '';

  const exactByCategory: Record<string, string[]> = {
    'cat-spp': ['fund-spp'],
    'cat-sarpras': ['fund-pangkal', 'fund-spp'],
    'cat-komite': ['fund-spp', 'fund-pangkal'],
    'cat-osis': ['fund-tunai', 'fund-spp'],
    'cat-asuransi-pkl': ['fund-pkl', 'fund-tunai'],
    'cat-pkl': ['fund-pkl'],
    'cat-kapal': ['fund-pkl'],
    'cat-pangkal': ['fund-pangkal'],
    'cat-seragam': ['fund-tunai'],
    'cat-honor': ['fund-spp'],
    'cat-bpjs': ['fund-spp'],
    'cat-utilitas': ['fund-spp'],
  };

  const preferredIds = exactByCategory[categoryId] ?? [];
  for (const id of preferredIds) {
    const found = pool.find((f) => f.id === id);
    if (found) return found.id;
  }
  return pool[0].id;
}

/**
 * Builds Buku Kas Umum (BKU) or Buku Pembantu Bank / Kas Tunai with running Saldo Berjalan.
 */
export function buildGeneralLedger(
  cashflows: Cashflow[],
  fundSources: FundSource[],
  periodMonth: string,
  filterKind: 'all' | FundSourceKind = 'all',
  specificFundId?: string
): GeneralLedgerResult {
  const fundMap = new Map<string, FundSource>(fundSources.map((f) => [f.id, f]));

  const matchesFund = (fundId?: string): boolean => {
    if (specificFundId) return fundId === specificFundId;
    if (filterKind === 'all') return true;
    const f = fundId ? fundMap.get(fundId) : undefined;
    if (!f) return false;
    return f.kind === filterKind;
  };

  let openingBalance = fundSources.reduce((sum, f) => {
    if (specificFundId && f.id !== specificFundId) return sum;
    if (!specificFundId && filterKind !== 'all' && f.kind !== filterKind) return sum;
    return sum + (Number.isFinite(f.openingBalance) ? f.openingBalance : 0);
  }, 0);

  const periodTxs: Cashflow[] = [];

  for (const tx of cashflows) {
    if (!matchesFund(tx.fundSourceId)) continue;
    if (tx.periodMonth < periodMonth) {
      openingBalance += tx.type === 'pemasukan' ? tx.amount : -tx.amount;
    } else if (tx.periodMonth === periodMonth) {
      periodTxs.push(tx);
    }
  }

  periodTxs.sort((a, b) => {
    const byDate = a.date.localeCompare(b.date);
    if (byDate !== 0) return byDate;
    const byCreated = a.createdAt.localeCompare(b.createdAt);
    if (byCreated !== 0) return byCreated;
    return a.referenceNo.localeCompare(b.referenceNo);
  });

  let runningBalance = openingBalance;
  let totalIncome = 0;
  let totalExpense = 0;

  const rows: LedgerRow[] = periodTxs.map((tx) => {
    const debit = tx.type === 'pemasukan' ? tx.amount : 0;
    const credit = tx.type === 'pengeluaran' ? tx.amount : 0;
    totalIncome += debit;
    totalExpense += credit;
    runningBalance += debit - credit;
    return {
      tx,
      debit,
      credit,
      runningBalance,
    };
  });

  return {
    periodMonth,
    openingBalance,
    rows,
    totalIncome,
    totalExpense,
    closingBalance: runningBalance,
  };
}

export interface AdvanceSettlementCalculation {
  valid: boolean;
  error?: string;
  returnAmount: number;
  reimburseAmount: number;
}

export function calculateAdvanceSettlement(
  advanceAmount: number,
  realizedAmount: number
): AdvanceSettlementCalculation {
  if (!Number.isFinite(realizedAmount) || realizedAmount < 0) {
    return {
      valid: false,
      error: 'Nominal realisasi nota tidak boleh negatif.',
      returnAmount: 0,
      reimburseAmount: 0,
    };
  }
  const roundedRealized = Math.round(realizedAmount);
  const diff = advanceAmount - roundedRealized;
  return {
    valid: true,
    returnAmount: diff > 0 ? diff : 0,
    reimburseAmount: diff < 0 ? Math.abs(diff) : 0,
  };
}

export interface MonthlyChartPoint {
  periodMonth: string;
  label: string;
  pemasukan: number;
  pengeluaran: number;
  saldoBersih: number;
}

export function buildSixMonthTrend(cashflows: Cashflow[], anchorMonth: string): MonthlyChartPoint[] {
  const [yStr, mStr] = anchorMonth.split('-');
  const anchorY = Number(yStr);
  const anchorM = Number(mStr);
  const months: string[] = [];

  for (let offset = 5; offset >= 0; offset -= 1) {
    const d = new Date(anchorY, anchorM - 1 - offset, 1);
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    months.push(ym);
  }

  return months.map((ym) => {
    let pemasukan = 0;
    let pengeluaran = 0;
    for (const tx of cashflows) {
      if (tx.periodMonth === ym) {
        if (tx.type === 'pemasukan') pemasukan += tx.amount;
        else pengeluaran += tx.amount;
      }
    }
    const monthIdx = Number(ym.split('-')[1]) - 1;
    const shortLabel = `${MONTH_NAMES_ID[monthIdx]?.slice(0, 3) ?? ym} ${ym.slice(2, 4)}`;
    return {
      periodMonth: ym,
      label: shortLabel,
      pemasukan,
      pengeluaran,
      saldoBersih: pemasukan - pengeluaran,
    };
  });
}

function diffDaysISO(dueDateIso: string, todayIso: string): number {
  const [dy, dm, dd] = dueDateIso.split('-').map(Number);
  const [ty, tm, td] = todayIso.split('-').map(Number);
  const dueUtc = Date.UTC(dy, dm - 1, dd);
  const todayUtc = Date.UTC(ty, tm - 1, td);
  return Math.round((dueUtc - todayUtc) / 86400000);
}

/**
 * Generates automatic due-date notifications for:
 * 1) Routine school expense bills (e.g., BPJS, Honor Pegawai, Listrik & Air) unpaid in the current month
 * 2) Cadet invoices that are overdue or due within 7 days
 * 3) Open Activity Cash Advances (Panjar) that are still 'belum_dipertanggungjawabkan'.
 */
export function getRoutineDueReminders(
  categories: Category[],
  cashflows: Cashflow[],
  invoices: Invoice[],
  todayIso: string,
  upcomingWindowDays = 7,
  advances: CashAdvance[] = []
): DueReminder[] {
  const currentMonth = todayIso.slice(0, 7);
  const reminders: DueReminder[] = [];

  // 1. Routine school expense categories not yet paid in currentMonth
  const paidExpenseCats = new Set(
    cashflows
      .filter((tx) => tx.type === 'pengeluaran' && tx.periodMonth === currentMonth)
      .map((tx) => tx.categoryId)
  );

  for (const cat of categories) {
    if (!cat.active || !cat.isRoutine || cat.type !== 'pengeluaran' || cat.dueDay < 1) {
      continue;
    }
    if (paidExpenseCats.has(cat.id)) continue;

    const dueDate = `${currentMonth}-${String(Math.min(28, cat.dueDay)).padStart(2, '0')}`;
    const daysDiff = diffDaysISO(dueDate, todayIso);

    if (daysDiff <= upcomingWindowDays) {
      reminders.push({
        id: `routine-${cat.id}-${currentMonth}`,
        kind: 'rutin_sekolah',
        title: `Tagihan Rutin: ${cat.name}`,
        subtitle:
          daysDiff < 0
            ? `Lewat jatuh tempo ${Math.abs(daysDiff)} hari (${formatDateID(dueDate)})`
            : daysDiff === 0
              ? `Jatuh tempo hari ini (${formatDateID(dueDate)})`
              : `Jatuh tempo dalam ${daysDiff} hari (${formatDateID(dueDate)})`,
        dueDate,
        daysDiff,
        amount: cat.defaultAmount,
        severity: daysDiff < 0 ? 'terlambat' : 'segera',
        categoryId: cat.id,
      });
    }
  }

  // 2. Open Activity Cash Advances (Panjar belum dipertanggungjawabkan)
  for (const adv of advances) {
    if (adv.status !== 'belum_dipertanggungjawabkan') continue;
    const daysDiff = diffDaysISO(adv.dueDate, todayIso);
    reminders.push({
      id: `adv-${adv.id}`,
      kind: 'panjar_kegiatan',
      title: `Panjar Belum LPJ: ${adv.activityName}`,
      subtitle:
        daysDiff < 0
          ? `PJ: ${adv.recipientName} · Lewat batas LPJ ${Math.abs(daysDiff)} hari (${formatDateID(adv.dueDate)})`
          : daysDiff === 0
            ? `PJ: ${adv.recipientName} · Batas LPJ hari ini (${formatDateID(adv.dueDate)})`
            : `PJ: ${adv.recipientName} · Batas LPJ ${daysDiff} hari lagi (${formatDateID(adv.dueDate)})`,
      dueDate: adv.dueDate,
      daysDiff,
      amount: adv.advanceAmount,
      severity: daysDiff <= 0 ? 'terlambat' : 'segera',
      advanceId: adv.id,
    });
  }

  // 3. Unpaid cadet invoices overdue or approaching due date
  for (const inv of invoices) {
    const remaining = getInvoiceRemaining(inv);
    if (remaining <= 0 || inv.status === 'lunas') continue;

    const daysDiff = diffDaysISO(inv.dueDate, todayIso);
    if (daysDiff <= upcomingWindowDays) {
      reminders.push({
        id: `inv-${inv.id}`,
        kind: 'iuran_taruna',
        title: `${inv.cadetName} (${inv.className}) — ${inv.categoryName}`,
        subtitle:
          daysDiff < 0
            ? `Menunggak ${Math.abs(daysDiff)} hari · Sisa ${formatIDR(remaining)}`
            : daysDiff === 0
              ? `Jatuh tempo hari ini · Sisa ${formatIDR(remaining)}`
              : `Jatuh tempo ${daysDiff} hari lagi · Sisa ${formatIDR(remaining)}`,
        dueDate: inv.dueDate,
        daysDiff,
        amount: remaining,
        severity: daysDiff < 0 ? 'terlambat' : 'segera',
        invoiceId: inv.id,
        cadetId: inv.cadetId,
      });
    }
  }

  return reminders.sort((a, b) => a.daysDiff - b.daysDiff);
}

/**
 * Aggregates all monthly financial deadlines into one chronological calendar list:
 * - Routine school expense categories
 * - Monthly SPP billing due date
 * - Open Panjar LPJ due dates in or overdue by periodMonth
 * - End-of-month closing & bank reconciliation deadline
 * - Custom Bendahara calendar deadlines
 */
export function buildDeadlineCalendarItems(params: {
  categories: Category[];
  cashflows: Cashflow[];
  invoices: Invoice[];
  advances: CashAdvance[];
  closings: MonthlyClosing[];
  customDeadlines: CalendarDeadline[];
  periodMonth: string;
  todayIso: string;
}): DeadlineCalendarItem[] {
  const { categories, cashflows, invoices, advances, closings, customDeadlines, periodMonth, todayIso } =
    params;
  const items: DeadlineCalendarItem[] = [];

  const paidExpenseCats = new Set(
    cashflows
      .filter((tx) => tx.type === 'pengeluaran' && tx.periodMonth === periodMonth)
      .map((tx) => tx.categoryId)
  );

  // 1. Routine expense categories
  for (const cat of categories) {
    if (!cat.active || !cat.isRoutine || cat.type !== 'pengeluaran' || cat.dueDay < 1) continue;
    const dueDate = `${periodMonth}-${String(Math.min(28, cat.dueDay)).padStart(2, '0')}`;
    const completed = paidExpenseCats.has(cat.id);
    items.push({
      id: `cal-routine-${cat.id}-${periodMonth}`,
      source: 'rutin_sekolah',
      category: 'setor_rutin',
      title: `Bayar / Setor Rutin: ${cat.name}`,
      subtitle: completed
        ? 'Sudah tercatat pada arus kas bulan ini'
        : `Estimasi ${formatIDR(cat.defaultAmount)} · Jatuh tempo tgl ${cat.dueDay}`,
      dueDate,
      daysDiff: diffDaysISO(dueDate, todayIso),
      completed,
      amount: cat.defaultAmount,
    });
  }

  // 2. Monthly SPP collection milestone
  const monthSppInvoices = invoices.filter(
    (i) => i.periodMonth === periodMonth && i.categoryId === 'cat-spp'
  );
  if (monthSppInvoices.length > 0) {
    const unpaidSpp = monthSppInvoices.filter((i) => getInvoiceRemaining(i) > 0);
    const totalRemainingSpp = unpaidSpp.reduce((s, i) => s + getInvoiceRemaining(i), 0);
    const sppDueDate = `${periodMonth}-10`;
    items.push({
      id: `cal-spp-${periodMonth}`,
      source: 'iuran_spp',
      category: 'setor_rutin',
      title: `Tenggat Pembayaran SPP Taruna (${formatMonthLabel(periodMonth)})`,
      subtitle:
        unpaidSpp.length === 0
          ? `Seluruh ${monthSppInvoices.length} tagihan SPP bulan ini telah lunas`
          : `${unpaidSpp.length} dari ${monthSppInvoices.length} taruna belum lunas · Sisa ${formatIDR(totalRemainingSpp)}`,
      dueDate: sppDueDate,
      daysDiff: diffDaysISO(sppDueDate, todayIso),
      completed: unpaidSpp.length === 0,
      amount: totalRemainingSpp,
    });
  }

  // 3. Panjar LPJ due dates
  for (const adv of advances) {
    if (adv.status === 'dibatalkan') continue;
    const advMonth = adv.dueDate.slice(0, 7);
    if (advMonth === periodMonth || adv.status === 'belum_dipertanggungjawabkan') {
      items.push({
        id: `cal-panjar-${adv.id}`,
        source: 'panjar',
        category: 'panjar',
        title: `LPJ Panjar: ${adv.activityName}`,
        subtitle:
          adv.status === 'selesai_lpj'
            ? `Selesai LPJ (${formatDateID(adv.settlementDate)}) · PJ: ${adv.recipientName}`
            : `BELUM DIPERTANGGUNGJAWABKAN · PJ: ${adv.recipientName}`,
        dueDate: adv.dueDate,
        daysDiff: diffDaysISO(adv.dueDate, todayIso),
        completed: adv.status === 'selesai_lpj',
        amount: adv.advanceAmount,
      });
    }
  }

  // 4. Monthly closing & bank reconciliation deadline (last day of periodMonth)
  const [yNum, mNum] = periodMonth.split('-').map(Number);
  const lastDay = new Date(yNum, mNum, 0).getDate();
  const closingDueDate = `${periodMonth}-${String(lastDay).padStart(2, '0')}`;
  const closingRecord = closings.find((c) => c.periodMonth === periodMonth && c.status === 'closed');
  items.push({
    id: `cal-closing-${periodMonth}`,
    source: 'tutup_buku',
    category: 'tutup_buku',
    title: `Tutup Buku, Rekonsiliasi Bank & Berita Acara Kas (${formatMonthLabel(periodMonth)})`,
    subtitle: closingRecord
      ? `Selesai tutup buku pada ${formatDateID(closingRecord.closingDate)} · TTD ${closingRecord.principalName}`
      : 'Hitung kas fisik, cocokkan rekening koran, dan cetak Berita Acara Pemeriksaan Kas',
    dueDate: closingDueDate,
    daysDiff: diffDaysISO(closingDueDate, todayIso),
    completed: Boolean(closingRecord),
  });

  // 5. Custom Bendahara deadlines for periodMonth
  for (const cd of customDeadlines) {
    if (cd.periodMonth !== periodMonth) continue;
    items.push({
      id: `cal-custom-${cd.id}`,
      source: 'custom',
      category: cd.category,
      title: cd.title,
      subtitle: cd.notes || 'Agenda tenggat tambahan Bendahara',
      dueDate: cd.dueDate,
      daysDiff: diffDaysISO(cd.dueDate, todayIso),
      completed: cd.completed,
      customDeadlineId: cd.id,
    });
  }

  return items.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

export interface WhatsAppBillingPayload {
  message: string;
  normalizedPhone: string;
  waUrl: string;
}

export function buildWhatsAppBillingMessage(params: {
  cadet: Cadet;
  guardianPhone: string;
  invoices: Invoice[];
  mode: 'single_invoice' | 'periodic_arrears';
  targetInvoice?: Invoice;
}): WhatsAppBillingPayload {
  const { cadet, guardianPhone, invoices, mode, targetInvoice } = params;
  const normalizedPhone = normalizeWhatsAppPhone(guardianPhone);

  const unpaid = invoices.filter((inv) => inv.cadetId === cadet.id && getInvoiceRemaining(inv) > 0);
  const totalArrears = unpaid.reduce((sum, inv) => sum + getInvoiceRemaining(inv), 0);
  const hasTitle = /^(bpk\.?|bapak|ibu|ny\.?|tn\.?)\s+/i.test(cadet.guardianName.trim());
  const guardianSalutation = hasTitle ? cadet.guardianName.trim() : `Bapak/Ibu ${cadet.guardianName.trim()}`;

  let lines: string[];

  if (mode === 'single_invoice' && targetInvoice) {
    const disc = getInvoiceDiscount(targetInvoice);
    const net = getInvoiceNetAmount(targetInvoice);
    const rem = getInvoiceRemaining(targetInvoice);
    lines = [
      `Yth. ${guardianSalutation},`,
      `Orang Tua/Wali dari Taruna *${cadet.fullName}* (NISN: ${cadet.nisn}, Kelas ${cadet.className})`,
      '',
      `Dengan hormat, kami dari Bagian Keuangan *${SCHOOL_NAME}* menyampaikan pemberitahuan tagihan biaya pendidikan:`,
      `• Jenis Tagihan: ${targetInvoice.categoryName}`,
      `• Periode: ${formatMonthLabel(targetInvoice.periodMonth)}`,
      `• Tagihan Pokok: ${formatIDR(targetInvoice.totalAmount)}`,
      ...(disc > 0
        ? [
            `• Beasiswa / Keringanan: -${formatIDR(disc)}${targetInvoice.discountReason ? ` (${targetInvoice.discountReason})` : ''}`,
            `• Tagihan Bersih: ${formatIDR(net)}`,
          ]
        : []),
      `• Telah Dibayar (Cicilan): ${formatIDR(targetInvoice.paidAmount)}`,
      `• Sisa Tagihan: *${formatIDR(rem)}*`,
      `• Jatuh Tempo: ${formatDateID(targetInvoice.dueDate)}`,
      '',
      targetInvoice.allowInstallment
        ? 'Pembayaran dapat dilakukan secara penuh maupun bertahap (cicilan) melalui Bendahara Sekolah.'
        : 'Pembayaran dilakukan secara penuh melalui Bendahara Sekolah.',
      '',
      '*Pengingat Kebijakan Sekolah:*',
      'Sesuai ketentuan SMK Maritim Nusantara Kupang, seluruh tunggakan wajib dilunasi sebelum Taruna mengikuti *Ujian Semester*, melaksanakan *PKL di Kapal*, maupun pengurusan *Pindah Sekolah*.',
      '',
      `Total seluruh tunggakan aktif saat ini: *${formatIDR(totalArrears)}*.`,
      'Mohon konfirmasi bukti transfer jika sudah melakukan pembayaran. Terima kasih atas kerja samanya.',
      '',
      `Hormat kami,`,
      `Bendahara ${SCHOOL_NAME}`,
    ];
  } else {
    const detailLines = unpaid.map((inv, idx) => {
      const rem = getInvoiceRemaining(inv);
      const disc = getInvoiceDiscount(inv);
      const discNote = disc > 0 ? ` (setelah keringanan ${formatIDR(disc)})` : '';
      return `${idx + 1}. ${inv.categoryName} (${formatMonthLabel(inv.periodMonth)}) — Sisa *${formatIDR(rem)}*${discNote} (JT: ${formatDateID(inv.dueDate)})`;
    });

    lines = [
      `Yth. ${guardianSalutation},`,
      `Orang Tua/Wali dari Taruna *${cadet.fullName}* (NISN: ${cadet.nisn}, Kelas ${cadet.className})`,
      '',
      `Berikut kami sampaikan *Laporan Tunggakan Berkala* dari Bagian Keuangan *${SCHOOL_NAME}*:`,
      ...(detailLines.length > 0 ? detailLines : ['Tidak terdapat tunggakan aktif.']),
      '',
      `Total Tunggakan Keseluruhan: *${formatIDR(totalArrears)}*`,
      '',
      '*Kebijakan Kelayakan Akademik & Administrasi:*',
      'Taruna diwajibkan melunasi seluruh tunggakan (dapat dicicil bertahap hingga lunas) sebagai syarat wajib mengikuti *Ujian Semester*, melaksanakan *PKL di Kapal*, dan pengurusan *Pindah Sekolah*.',
      '',
      'Silakan menghubungi loket Bendahara Sekolah untuk pembayaran atau jadwal cicilan. Terima kasih.',
      '',
      `Hormat kami,`,
      `Bendahara ${SCHOOL_NAME}`,
    ];
  }

  const message = lines.join('\n');
  const waUrl = normalizedPhone
    ? `https://wa.me/${normalizedPhone}?text=${encodeURIComponent(message)}`
    : `https://wa.me/?text=${encodeURIComponent(message)}`;

  return { message, normalizedPhone, waUrl };
}

/**
 * Generates an official formatted payment receipt message for WhatsApp delivery to parents/guardians.
 */
export function buildWhatsAppReceiptMessage(params: {
  cadet: Cadet;
  guardianPhone: string;
  invoice: Invoice;
  paymentAmount: number;
  referenceNo: string;
  paymentMethod: string;
  receiverName: string;
  paymentDate?: string;
}): WhatsAppBillingPayload {
  const { cadet, guardianPhone, invoice, paymentAmount, referenceNo, paymentMethod, receiverName, paymentDate } =
    params;
  const normalizedPhone = normalizeWhatsAppPhone(guardianPhone);
  const disc = getInvoiceDiscount(invoice);
  const net = getInvoiceNetAmount(invoice);
  const rem = getInvoiceRemaining(invoice);
  const hasTitle = /^(bpk\.?|bapak|ibu|ny\.?|tn\.?)\s+/i.test(cadet.guardianName.trim());
  const guardianSalutation = hasTitle ? cadet.guardianName.trim() : `Bapak/Ibu ${cadet.guardianName.trim()}`;

  const stampDutyRequired = requiresStampDuty(paymentAmount);

  const lines = [
    `*KWITANSI PEMBAYARAN RESMI*`,
    `*${SCHOOL_NAME}*`,
    `No. Bukti: ${referenceNo}`,
    `Tanggal: ${formatDateID(paymentDate || getTodayISO())}`,
    '',
    `Yth. ${guardianSalutation},`,
    `Terima kasih, telah diterima pembayaran iuran untuk Taruna *${cadet.fullName}* (NISN: ${cadet.nisn}, Kelas ${cadet.className}):`,
    `• Jenis Iuran: ${invoice.categoryName} (${formatMonthLabel(invoice.periodMonth)})`,
    `• Tagihan Pokok: ${formatIDR(invoice.totalAmount)}`,
    ...(disc > 0
      ? [
          `• Beasiswa / Keringanan: -${formatIDR(disc)}${invoice.discountReason ? ` (${invoice.discountReason})` : ''}`,
          `• Tagihan Bersih: ${formatIDR(net)}`,
        ]
      : []),
    `• Nominal Diterima: *${formatIDR(paymentAmount)}* (${paymentMethod.toUpperCase()})`,
    `• Akumulasi Terbayar: ${formatIDR(invoice.paidAmount)}`,
    `• Sisa Tagihan: *${formatIDR(rem)}*`,
    `• Status: *${invoice.status === 'lunas' ? 'LUNAS' : 'CICILAN'}*`,
    ...(stampDutyRequired
      ? [
          `• Ketentuan Bea Meterai (UU No. 10/2020): *Wajib Meterai ${formatIDR(STAMP_DUTY_AMOUNT_IDR)}* (nilai penerimaan > ${formatIDR(STAMP_DUTY_THRESHOLD_IDR)} — kuitansi cetak bermaterai tersedia di loket Bendahara).`,
        ]
      : []),
    '',
    `Diterima oleh: ${receiverName}`,
    'Simpan pesan ini sebagai bukti sah pembayaran administrasi sekolah.',
  ];

  const message = lines.join('\n');
  const waUrl = normalizedPhone
    ? `https://wa.me/${normalizedPhone}?text=${encodeURIComponent(message)}`
    : `https://wa.me/?text=${encodeURIComponent(message)}`;

  return { message, normalizedPhone, waUrl };
}

/**
 * UU No. 10 Tahun 2020 tentang Bea Meterai (Pasal 3 ayat (2) huruf g):
 * Dokumen pernyataan penerimaan uang dengan nominal LEBIH DARI Rp 5.000.000 dikenai Bea Meterai Rp 10.000.
 */
export function requiresStampDuty(amount: number): boolean {
  return Number.isFinite(amount) && amount > STAMP_DUTY_THRESHOLD_IDR;
}

/**
 * Validates SPJ proof attachment rules for daily cashflow and payment entries:
 * - Either 'ada_bukti' with a valid compressed image Data URL
 * - Or explicitly marked 'tanpa_bukti' with a reason (>= 3 chars) so SPJ audit flags it cleanly.
 */
/**
 * Bukti transaksi yang sah bisa berupa:
 * - data URL gambar (mode demo / input lokal sebelum disimpan), atau
 * - rujukan dokumen `proofFiles/...` (bentuk yang tersimpan di Firestore).
 * Selain itu ditolak, sehingga tautan sembarang tidak bisa dipakai sebagai "bukti".
 */
export function isAcceptableProofUrl(value: string | undefined): boolean {
  const url = (value ?? '').trim();
  // Rujukan dokumen diperiksa lebih dulu: id transaksi bisa lebih pendek dari 20 karakter.
  if (url.startsWith('proofFiles/')) return url.length > 'proofFiles/'.length;
  // Batas atas sama dengan rules (data.dataUrl <= 300000): tanpa ini data URL
  // raksasa lolos validasi klien lalu membunuh batch dengan error permission mentah.
  if (url.startsWith('data:image/')) return url.length >= 20 && url.length <= 300000;
  return false;
}

/** Transaksi dianggap punya lampiran bila statusnya ada_bukti DAN buktinya bisa dijangkau. */
export function hasProofAttachment(
  tx: Pick<Cashflow, 'proofStatus' | 'proofDataUrl' | 'proofRefPath'>
): boolean {
  if (tx.proofStatus !== 'ada_bukti') return false;
  return isAcceptableProofUrl(tx.proofDataUrl) || isAcceptableProofUrl(tx.proofRefPath);
}

export function validateTransactionProof(params: {
  paymentMethod: PaymentMethod;
  proofStatus: ProofStatus;
  proofDataUrl?: string;
  proofReason?: string;
}): { valid: boolean; error?: string; warning?: string } {
  if (params.proofStatus === 'ada_bukti') {
    if (!isAcceptableProofUrl(params.proofDataUrl)) {
      return {
        valid: false,
        error:
          params.paymentMethod === 'transfer' || params.paymentMethod === 'qris'
            ? 'Lampiran foto bukti transfer/QRIS wajib diunggah, atau centang "Tandai Tanpa Bukti (Cek SPJ)" disertai alasan.'
            : 'Lampiran foto kuitansi/faktur wajib diunggah, atau centang "Tandai Tanpa Bukti (Cek SPJ)" disertai alasan.',
      };
    }
    return { valid: true };
  }

  const reason = (params.proofReason ?? '').trim();
  if (reason.length < 3) {
    return {
      valid: false,
      error: 'Tuliskan alasan mengapa transaksi ditandai "Tanpa Bukti" (minimal 3 karakter) untuk pemeriksaan SPJ.',
    };
  }

  const warning =
    params.paymentMethod === 'transfer' || params.paymentMethod === 'qris'
      ? 'Transaksi transfer/QRIS tanpa bukti akan tertahan pada Verifikasi Bank hingga bukti transfer dilampirkan.'
      : undefined;

  return { valid: true, warning };
}

/**
 * Validates a manual bank-statement match. Suggestions restrict amount/type/fund/date,
 * but the manual picker could otherwise reconcile any two documents.
 */
export function canMatchBankStatement(
  statement: Pick<
    BankStatementMutation,
    'date' | 'fundSourceId' | 'type' | 'amount' | 'matchedCashflowId'
  >,
  tx: Pick<Cashflow, 'id' | 'date' | 'fundSourceId' | 'type' | 'amount' | 'bankReconciled'>
): { ok: boolean; error?: string } {
  if (statement.matchedCashflowId && statement.matchedCashflowId !== tx.id) {
    return { ok: false, error: 'Mutasi bank ini sudah dicocokkan dengan transaksi lain.' };
  }
  if (tx.bankReconciled) {
    return { ok: false, error: `Transaksi ${tx.id} sudah berstatus cocok dengan rekening koran.` };
  }
  if (statement.type !== tx.type) {
    return { ok: false, error: 'Jenis mutasi bank dan transaksi buku bank berbeda (masuk/keluar).' };
  }
  if (statement.amount !== tx.amount) {
    return {
      ok: false,
      error: `Nominal tidak sama: mutasi ${formatIDR(statement.amount)} vs transaksi ${formatIDR(tx.amount)}.`,
    };
  }
  if (statement.fundSourceId && tx.fundSourceId && statement.fundSourceId !== tx.fundSourceId) {
    return { ok: false, error: 'Mutasi bank dan transaksi berasal dari rekening/fund source berbeda.' };
  }
  const diff = Math.abs(diffDaysISO(statement.date, tx.date));
  if (diff > 5) {
    return {
      ok: false,
      error: `Tanggal terlalu jauh (${diff} hari); toleransi pencocokan maksimal 5 hari.`,
    };
  }
  return { ok: true };
}

/**
 * Enforces weekly bank transfer verification rule:
 * Transfer & QRIS transactions CANNOT be marked verified/reconciled against bank statement
 * until a transfer proof image is attached.
 */
export function canVerifyBankTransfer(
  tx: Pick<Cashflow, 'paymentMethod' | 'proofStatus' | 'proofDataUrl' | 'proofRefPath'>
): { ok: boolean; error?: string } {
  if (tx.paymentMethod === 'transfer' || tx.paymentMethod === 'qris') {
    const hasProof = hasProofAttachment(tx);
    if (!hasProof) {
      return {
        ok: false,
        error:
          'Verifikasi transfer menuntut bukti transfer dilampirkan terlebih dahulu. Unggah foto/tangkapan layar bukti transfer sebelum mencocokkan mutasi bank.',
      };
    }
  }
  return { ok: true };
}

export interface ParsedBankStatementDraft {
  date: string;
  periodMonth: string;
  fundSourceId: string;
  fundSourceName: string;
  type: TransactionType;
  amount: number;
  description: string;
  statementRef: string;
}

/** Nominal gaya Indonesia: "1.500.000,00" -> 1500000; null bila tidak masuk akal. */
function parseCsvAmount(raw: string): number | null {
  const normalized = raw
    .trim()
    .replace(/^[+-]/, '')
    .replace(/[^\d.,]/g, '')
    .replace(/\.(?=\d{3}(\D|$))/g, '')
    .replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  const amount = Number(normalized);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

/**
 * Parses pasted bank statement lines (CSV / semicolon / tab separated):
 * Supported format per line: YYYY-MM-DD, Keterangan, Nominal (+/- atau kolom Jenis), [NoRef]
 * Example:
 *   2026-11-15, TRF SOLAR KAPAL LATIH, -5400000, BNTT-9912
 *   2026-11-18, BIAYA ADMIN REKENING BANK, keluar, 15000, ADM-11
 */
export function parseBankStatementCsv(
  rawText: string,
  fundSourceId: string,
  fundSourceName: string
): { items: ParsedBankStatementDraft[]; errors: string[] } {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  const items: ParsedBankStatementDraft[] = [];
  const errors: string[] = [];

  lines.forEach((line, idx) => {
    // Skip header line if detected
    if (idx === 0 && /^tanggal/i.test(line)) return;

    const delimiter = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
    const parts = line.split(delimiter).map((p) => p.trim());
    if (parts.length < 3) {
      errors.push(`Baris ${idx + 1}: minimal 3 kolom (Tanggal, Keterangan, Nominal).`);
      return;
    }

    const dateRaw = parts[0];
    const [year, month, day] = dateRaw.split('-').map(Number);
    const dateObj = new Date(Date.UTC(year, month - 1, day));
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(dateRaw) ||
      dateObj.getUTCFullYear() !== year ||
      dateObj.getUTCMonth() !== month - 1 ||
      dateObj.getUTCDate() !== day
    ) {
      errors.push(`Baris ${idx + 1}: tanggal tidak valid (ditemukan "${dateRaw}").`);
      return;
    }

    const description = parts[1].slice(0, 240);
    if (description.length < 2) {
      errors.push(`Baris ${idx + 1}: keterangan mutasi terlalu pendek.`);
      return;
    }

    let type: TransactionType = 'pemasukan';
    let amount = 0;
    let ref = `RK-${dateRaw.replace(/-/g, '')}-${String(idx + 1).padStart(2, '0')}`;

    const col3Lower = parts[2].toLowerCase();
    if (
      col3Lower === 'masuk' ||
      col3Lower === 'pemasukan' ||
      col3Lower === 'cr' ||
      col3Lower === 'kredit' ||
      col3Lower === 'keluar' ||
      col3Lower === 'pengeluaran' ||
      col3Lower === 'db' ||
      col3Lower === 'debit'
    ) {
      type =
        col3Lower === 'keluar' || col3Lower === 'pengeluaran' || col3Lower === 'db' || col3Lower === 'debit'
          ? 'pengeluaran'
          : 'pemasukan';
      amount = parseCsvAmount(parts[3] ?? '') ?? 0;
      if (parts[4]) ref = parts[4].slice(0, 80);
    } else {
      const isNegative = parts[2].includes('-');
      amount = parseCsvAmount(parts[2]) ?? 0;
      if (parts[3] && /^(keluar|pengeluaran|db|debit)$/i.test(parts[3])) {
        type = 'pengeluaran';
        if (parts[4]) ref = parts[4].slice(0, 80);
      } else if (parts[3] && /^(masuk|pemasukan|cr|kredit)$/i.test(parts[3])) {
        type = 'pemasukan';
        if (parts[4]) ref = parts[4].slice(0, 80);
      } else {
        type = isNegative ? 'pengeluaran' : 'pemasukan';
        if (parts[3]) ref = parts[3].slice(0, 80);
      }
    }

    if (!Number.isFinite(amount) || amount <= 0) {
      errors.push(`Baris ${idx + 1}: nominal tidak valid.`);
      return;
    }

    items.push({
      date: dateRaw,
      periodMonth: dateRaw.slice(0, 7),
      fundSourceId,
      fundSourceName,
      type,
      amount: Math.round(amount),
      description,
      statementRef: ref,
    });
  });

  return { items, errors };
}

/**
 * Kunci dedup satu baris mutasi: dana+tanggal+arah+nominal+keterangan.
 * Ref hasil parser tidak bisa jadi kunci — ref hasil generate menyematkan
 * posisi baris dalam tempelan, jadi tempelan yang sama menghasilkan ref
 * yang sama hanya bila urutannya sama.
 */
export function bankStatementDedupKey(row: {
  fundSourceId: string;
  date: string;
  type: string;
  amount: number;
  description: string;
}): string {
  return `${row.fundSourceId}|${row.date}|${row.type}|${Math.round(row.amount)}|${row.description.trim().toLowerCase()}`;
}

/** Saring draft impor terhadap baris yang sudah ada dan terhadap sesamanya. */
export function dedupeBankStatementDrafts<T extends {
  fundSourceId: string;
  date: string;
  type: string;
  amount: number;
  description: string;
}>(drafts: readonly T[], existing: readonly T[]): { fresh: T[]; skipped: number } {
  const seen = new Set(existing.map((row) => bankStatementDedupKey(row)));
  const fresh: T[] = [];
  let skipped = 0;
  for (const draft of drafts) {
    const key = bankStatementDedupKey(draft);
    if (seen.has(key)) {
      skipped += 1;
      continue;
    }
    seen.add(key);
    fresh.push(draft);
  }
  return { fresh, skipped };
}

/**
 * Computes weekly/monthly Bank Statement vs Buku Pembantu Bank reconciliation metrics
 * and proposes exact-amount auto-matches (within ±5 days) for Bendahara review.
 */
export function computeWeeklyBankReconciliation(
  cashflows: Cashflow[],
  statements: BankStatementMutation[],
  fundSources: FundSource[],
  periodMonth: string,
  specificFundId?: string
): WeeklyBankReconciliationSummary {
  const bankFundIds = new Set(
    fundSources
      .filter((f) => f.kind === 'rekening_bank' && (!specificFundId || f.id === specificFundId))
      .map((f) => f.id)
  );

  const bookTxs = cashflows.filter(
    (tx) =>
      tx.periodMonth === periodMonth &&
      (specificFundId
        ? tx.fundSourceId === specificFundId
        : (tx.fundSourceId && bankFundIds.has(tx.fundSourceId)) ||
          tx.paymentMethod === 'transfer' ||
          tx.paymentMethod === 'qris')
  );

  const periodStatements = statements.filter(
    (st) =>
      st.periodMonth === periodMonth &&
      (!specificFundId || st.fundSourceId === specificFundId)
  );

  let totalBookNet = 0;
  let reconciledBookCount = 0;
  let unreconciledBookCount = 0;
  let unreconciledBookNet = 0;
  let transferMissingProofCount = 0;

  for (const tx of bookTxs) {
    const signed = tx.type === 'pemasukan' ? tx.amount : -tx.amount;
    totalBookNet += signed;
    if (tx.bankReconciled) {
      reconciledBookCount += 1;
    } else {
      unreconciledBookCount += 1;
      unreconciledBookNet += signed;
    }
    if (!canVerifyBankTransfer(tx).ok) {
      transferMissingProofCount += 1;
    }
  }

  let totalStatementNet = 0;
  let matchedStatementCount = 0;
  let unmatchedStatementCount = 0;
  let unmatchedStatementNet = 0;

  for (const st of periodStatements) {
    const signed = st.type === 'pemasukan' ? st.amount : -st.amount;
    totalStatementNet += signed;
    if (st.matchedCashflowId) {
      matchedStatementCount += 1;
    } else {
      unmatchedStatementCount += 1;
      unmatchedStatementNet += signed;
    }
  }

  // Suggest 1-to-1 matches for unmatched statements vs unreconciled book entries with same amount & type
  const usedBookIds = new Set<string>(
    periodStatements.map((s) => s.matchedCashflowId).filter(Boolean)
  );
  const suggestions: BankMatchSuggestion[] = [];

  for (const st of periodStatements) {
    if (st.matchedCashflowId) continue;
    let bestTx: Cashflow | null = null;
    let bestDiff = Infinity;

    for (const tx of bookTxs) {
      if (tx.bankReconciled || usedBookIds.has(tx.id)) continue;
      if (tx.type !== st.type || tx.amount !== st.amount) continue;
      if (tx.fundSourceId && st.fundSourceId && tx.fundSourceId !== st.fundSourceId) continue;
      const diff = Math.abs(diffDaysISO(st.date, tx.date));
      if (diff <= 5 && diff < bestDiff) {
        bestDiff = diff;
        bestTx = tx;
      }
    }

    if (bestTx) {
      usedBookIds.add(bestTx.id);
      suggestions.push({
        statementId: st.id,
        cashflowId: bestTx.id,
        dateDiffDays: bestDiff,
      });
    }
  }

  return {
    totalBookCount: bookTxs.length,
    totalBookNet,
    reconciledBookCount,
    unreconciledBookCount,
    unreconciledBookNet,
    transferMissingProofCount,
    totalStatementCount: periodStatements.length,
    totalStatementNet,
    matchedStatementCount,
    unmatchedStatementCount,
    unmatchedStatementNet,
    netDifference: totalStatementNet - totalBookNet,
    suggestions,
  };
}

/**
 * Derives the Indonesian Academic Year (Tahun Ajaran: Juli – Juni) for any YYYY-MM month or 'YYYY/YYYY' label.
 * - Month 07..12 of year Y -> TA Y/(Y+1) spanning Y-07 .. (Y+1)-06 (opening anchor 1 Juli Y)
 * - Month 01..06 of year Y -> TA (Y-1)/Y spanning (Y-1)-07 .. Y-06 (opening anchor 1 Juli Y-1)
 */
export function getAcademicYearRange(periodMonthOrLabel: string): AcademicYearRange {
  const trimmed = periodMonthOrLabel.trim();
  let startYear: number;

  const labelMatch = trimmed.match(/^(\d{4})\s*\/\s*(\d{4})$/);
  if (labelMatch) {
    startYear = Number(labelMatch[1]);
  } else {
    const [yStr, mStr] = trimmed.split('-');
    const y = Number(yStr);
    const m = Number(mStr);
    if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) {
      const [curY, curM] = getTodayISO().split('-').map(Number);
      startYear = curM >= 7 ? curY : curY - 1;
    } else {
      startYear = m >= 7 ? y : y - 1;
    }
  }

  const endYear = startYear + 1;
  const months: string[] = [];
  for (let m = 7; m <= 12; m += 1) {
    months.push(`${startYear}-${String(m).padStart(2, '0')}`);
  }
  for (let m = 1; m <= 6; m += 1) {
    months.push(`${endYear}-${String(m).padStart(2, '0')}`);
  }

  return {
    label: `${startYear}/${endYear}`,
    startYear,
    endYear,
    startMonth: `${startYear}-07`,
    endMonth: `${endYear}-06`,
    openingDateISO: `${startYear}-07-01`,
    closingDateISO: `${endYear}-06-30`,
    months,
  };
}

export function getAcademicYearLabel(periodMonth: string): string {
  return getAcademicYearRange(periodMonth).label;
}

export function formatAcademicYearPeriod(periodMonthOrLabel: string): string {
  const range = getAcademicYearRange(periodMonthOrLabel);
  return `TA ${range.label} (Jul ${range.startYear} – Jun ${range.endYear})`;
}

/**
 * Returns sorted descending list of available academic year labels (e.g. ['2026/2027', '2025/2026'])
 * covering anchorMonth plus all recorded cashflow months.
 */
export function listAvailableAcademicYears(
  cashflows: Cashflow[],
  anchorMonth: string
): string[] {
  const labels = new Set<string>();
  const anchorRange = getAcademicYearRange(anchorMonth);
  labels.add(anchorRange.label);
  for (const tx of cashflows) {
    if (/^\d{4}-\d{2}$/.test(tx.periodMonth)) {
      labels.add(getAcademicYearLabel(tx.periodMonth));
    }
  }
  return Array.from(labels).sort((a, b) => b.localeCompare(a));
}

/**
 * Builds 12-month Jul–Jun bar chart series for the active Academic Year of anchorMonth.
 */
export function buildAcademicYearTrend(
  cashflows: Cashflow[],
  anchorMonth: string
): MonthlyChartPoint[] {
  const range = getAcademicYearRange(anchorMonth);
  return range.months.map((ym) => {
    let pemasukan = 0;
    let pengeluaran = 0;
    for (const tx of cashflows) {
      if (tx.periodMonth === ym) {
        if (tx.type === 'pemasukan') pemasukan += tx.amount;
        else pengeluaran += tx.amount;
      }
    }
    const monthIdx = Number(ym.split('-')[1]) - 1;
    const shortLabel = `${MONTH_NAMES_ID[monthIdx]?.slice(0, 3) ?? ym} ${ym.slice(2, 4)}`;
    return {
      periodMonth: ym,
      label: shortLabel,
      pemasukan,
      pengeluaran,
      saldoBersih: pemasukan - pengeluaran,
    };
  });
}

/**
 * Computes full Academic Year (Juli – Juni) financial report including:
 * - Saldo Awal Tahun Ajaran per 1 Juli (FundSource.openingBalance + all net cashflows strictly before YYYY-07)
 * - 12 monthly rows (Juli..Juni) with exact running closing balance
 * - Per-fund breakdown reconciling identically to total closing balance
 * Optionally accepts cutoffMonth (e.g. selectedMonth) to report YTD up to that month within the AY.
 */
export function computeAcademicYearReport(
  cashflows: Cashflow[],
  fundSources: FundSource[],
  periodMonthOrLabel: string,
  cutoffMonth?: string
): AcademicYearReport {
  const range = getAcademicYearRange(periodMonthOrLabel);
  const asOfMonth =
    cutoffMonth && cutoffMonth >= range.startMonth && cutoffMonth <= range.endMonth
      ? cutoffMonth
      : range.endMonth;

  const fundMap = new Map<string, AcademicYearFundRow>();
  for (const fund of fundSources) {
    const baseOpening = Number.isFinite(fund.openingBalance) ? fund.openingBalance : 0;
    fundMap.set(fund.id, {
      fundId: fund.id,
      fundName: fund.name,
      kind: fund.kind,
      accountInfo: fund.accountInfo,
      active: fund.active,
      baseOpeningBalance: baseOpening,
      priorNetBeforeAY: 0,
      openingBalanceAY: baseOpening,
      incomeAY: 0,
      expenseAY: 0,
      netAY: 0,
      closingBalanceAY: baseOpening,
      transactionCountAY: 0,
    });
  }

  let legacyFund: AcademicYearFundRow | null = null;
  const getFundRow = (fundId?: string): AcademicYearFundRow => {
    const existing = fundId ? fundMap.get(fundId) : undefined;
    if (existing) return existing;
    if (!legacyFund) {
      legacyFund = {
        fundId: '__unassigned__',
        fundName: 'Kas Umum (Tanpa Sumber Dana)',
        kind: 'pos_dana',
        accountInfo: 'Transaksi sebelum pemisahan kantong kas',
        active: true,
        baseOpeningBalance: 0,
        priorNetBeforeAY: 0,
        openingBalanceAY: 0,
        incomeAY: 0,
        expenseAY: 0,
        netAY: 0,
        closingBalanceAY: 0,
        transactionCountAY: 0,
      };
    }
    return legacyFund;
  };

  const monthBuckets = new Map<
    string,
    { income: number; expense: number; transactionCount: number }
  >();
  for (const ym of range.months) {
    monthBuckets.set(ym, { income: 0, expense: 0, transactionCount: 0 });
  }

  for (const tx of cashflows) {
    if (tx.periodMonth > asOfMonth) continue;
    const row = getFundRow(tx.fundSourceId);
    const signed = tx.type === 'pemasukan' ? tx.amount : -tx.amount;

    if (tx.periodMonth < range.startMonth) {
      row.priorNetBeforeAY += signed;
      row.openingBalanceAY += signed;
      row.closingBalanceAY += signed;
    } else if (tx.periodMonth >= range.startMonth && tx.periodMonth <= asOfMonth) {
      row.transactionCountAY += 1;
      if (tx.type === 'pemasukan') {
        row.incomeAY += tx.amount;
      } else {
        row.expenseAY += tx.amount;
      }
      row.netAY += signed;
      row.closingBalanceAY += signed;

      const bucket = monthBuckets.get(tx.periodMonth);
      if (bucket) {
        bucket.transactionCount += 1;
        if (tx.type === 'pemasukan') bucket.income += tx.amount;
        else bucket.expense += tx.amount;
      }
    }
  }

  const fundRows = Array.from(fundMap.values());
  if (legacyFund) {
    fundRows.push(legacyFund);
  }

  const openingBalance = fundRows.reduce((sum, f) => sum + f.openingBalanceAY, 0);
  let runningBalance = openingBalance;
  let totalIncome = 0;
  let totalExpense = 0;

  const monthRows: AcademicYearMonthRow[] = range.months.map((ym) => {
    const b = monthBuckets.get(ym) ?? { income: 0, expense: 0, transactionCount: 0 };
    const net = b.income - b.expense;
    totalIncome += b.income;
    totalExpense += b.expense;
    runningBalance += net;
    const monthIdx = Number(ym.split('-')[1]) - 1;
    const shortLabel = `${MONTH_NAMES_ID[monthIdx]?.slice(0, 3) ?? ym} ${ym.slice(2, 4)}`;
    return {
      periodMonth: ym,
      monthLabel: formatMonthLabel(ym),
      shortLabel,
      income: b.income,
      expense: b.expense,
      net,
      runningBalance,
      transactionCount: b.transactionCount,
    };
  });

  return {
    range,
    asOfMonth,
    openingBalance,
    totalIncome,
    totalExpense,
    netMutation: totalIncome - totalExpense,
    closingBalance: openingBalance + totalIncome - totalExpense,
    monthRows,
    fundRows,
  };
}

/**
 * Resolves the billing cycle for a category, falling back cleanly for legacy records.
 */
export function getCadetCategoryAmount(category: Pick<Category, 'defaultAmount' | 'cohortAmounts'>, entryYear?: number): number {
  return (entryYear ? category.cohortAmounts?.[String(entryYear)] : undefined) ?? category.defaultAmount;
}

export function getCategoryBillingCycle(
  cat: Pick<Category, 'id' | 'isRoutine' | 'billingCycle'>
): BillingCycle {
  if (cat.billingCycle) return cat.billingCycle;
  if (cat.id === 'cat-sarpras' || cat.id === 'cat-komite' || cat.id === 'cat-osis') return 'tahunan';
  if (cat.id === 'cat-asuransi-pkl') return 'saat_pkl';
  if (cat.isRoutine) return 'bulanan';
  return 'insidental';
}

/**
 * Formats a human-readable Indonesian billing schedule label for a category.
 */
export function formatCategorySchedule(
  cat: Pick<Category, 'id' | 'isRoutine' | 'dueDay' | 'billingCycle'>
): string {
  const cycle = getCategoryBillingCycle(cat);
  if (cycle === 'bulanan') {
    const due = cat.dueDay && cat.dueDay >= 1 && cat.dueDay <= 28 ? cat.dueDay : 10;
    return `Per Bulan · Jatuh tempo tgl ${due}`;
  }
  return BILLING_CYCLE_LABELS[cycle];
}

/**
 * Formats an invoice period cleanly according to its category's billing cycle:
 * - tahunan -> 'TA 2026/2027'
 * - saat_pkl -> 'PKL · Des 2026'
 * - bulanan / insidental -> 'Desember 2026'
 */
export function formatInvoicePeriodLabel(
  invoice: Pick<Invoice, 'periodMonth' | 'categoryId'>,
  category?: Pick<Category, 'id' | 'isRoutine' | 'billingCycle'>
): string {
  const cycle = category
    ? getCategoryBillingCycle(category)
    : invoice.categoryId === 'cat-sarpras' ||
        invoice.categoryId === 'cat-komite' ||
        invoice.categoryId === 'cat-osis'
      ? 'tahunan'
      : invoice.categoryId === 'cat-asuransi-pkl'
        ? 'saat_pkl'
        : 'bulanan';

  if (cycle === 'tahunan') {
    return `TA ${getAcademicYearLabel(invoice.periodMonth)}`;
  }
  if (cycle === 'saat_pkl') {
    const monthLabel = formatMonthLabel(invoice.periodMonth);
    return `PKL · ${monthLabel}`;
  }
  return formatMonthLabel(invoice.periodMonth);
}

/** Memecah `accountInfo` lama ("Nama Bank · Nomor") menjadi dua bagian untuk form dan tampilan. */
export function splitFundAccountInfo(accountInfo: string): {
  bankName: string;
  accountNumber: string;
} {
  const [bankName, ...rest] = accountInfo.split('·');
  return { bankName: bankName.trim(), accountNumber: rest.join('·').trim() };
}

/** Menyusun kembali nama bank dan nomor rekening menjadi satu `accountInfo` yang kompatibel. */
export function composeFundAccountInfo(bankName: string, accountNumber: string): string {
  const bank = bankName.trim();
  const number = accountNumber.trim();
  return number ? `${bank} · ${number}` : bank;
}

export interface AnnualFeeInvoiceDraft {
  cadetId: string;
  cadetName: string;
  cadetNis: string;
  className: string;
  categoryId: string;
  categoryName: string;
  periodMonth: string; // Start month of Academic Year (YYYY-07)
  totalAmount: number;
  dueDate: string;
  notes: string;
}

/**
 * Builds deterministic annual cadet fee invoice drafts (e.g. Sarpras Rp 450rb, Komite Rp 300rb,
 * OSIS Rp 100rb) for active cadets who have not yet been billed for that category in the active
 * Academic Year (Jul–Jun). Prevents duplicate annual billing across the entire Academic Year.
 */
export function buildAnnualFeeInvoiceDrafts(
  cadets: Cadet[],
  categories: Category[],
  existingInvoices: Invoice[],
  referencePeriodMonth: string
): AnnualFeeInvoiceDraft[] {
  const ay = getAcademicYearRange(referencePeriodMonth);
  const annualCats = categories.filter(
    (c) =>
      c.active &&
      c.type === 'pemasukan' &&
      getCategoryBillingCycle(c) === 'tahunan' &&
      c.defaultAmount > 0
  );
  if (annualCats.length === 0) return [];

  const activeCadets = cadets.filter((c) => c.status === 'aktif');
  const existingKeys = new Set<string>();
  for (const inv of existingInvoices) {
    if (inv.periodMonth >= ay.startMonth && inv.periodMonth <= ay.endMonth) {
      existingKeys.add(`${inv.cadetId}::${inv.categoryId}`);
    }
  }

  const drafts: AnnualFeeInvoiceDraft[] = [];
  for (const cadet of activeCadets) {
    for (const cat of annualCats) {
      const key = `${cadet.id}::${cat.id}`;
      const amount = getCadetCategoryAmount(cat, cadet.entryYear);
      if (existingKeys.has(key) || amount <= 0) continue;
      drafts.push({
        cadetId: cadet.id,
        cadetName: cadet.fullName,
        cadetNis: cadet.nisn,
        className: cadet.className,
        categoryId: cat.id,
        categoryName: cat.name,
        periodMonth: ay.startMonth,
        totalAmount: Math.round(amount),
        dueDate: `${ay.startMonth}-25`,
        notes: `Tagihan tahunan ${cat.name} TA ${ay.label} (mendukung cicilan bertahap).`,
      });
    }
  }
  return drafts;
}




/**
 * Daftar kompetensi keahlian yang sah dipakai kelas/taruna: registry `majors`
 * (admin menambah dulu di tab Kompetensi Keahlian) ∪ nama yang sudah terpakai
 * kelas/taruna (legacy grandfathered agar data lama tidak invalid). Bawaan
 * `DEFAULT_CADET_MAJORS` hanya disertakan selama registry masih kosong.
 */
export function effectiveMajorNames(
  majors: ReadonlyArray<{ name: string }>,
  classes: ReadonlyArray<{ major: string }>,
  cadets: ReadonlyArray<{ major: string }>
): string[] {
  const names = new Set<string>();
  let hasRegistered = false;
  for (const m of majors) {
    const name = m.name.trim();
    if (name) {
      names.add(name);
      hasRegistered = true;
    }
  }
  // Bawaan hanya saran selama registry kosong. Begitu admin mendaftarkan satu
  // kompetensi, registry jadi otoritatif: bawaan tak terpakai gugur (bisa
  // ditambahkan lagi lewat form), dan rename bawaan tidak meninggalkan nama lama.
  if (!hasRegistered) {
    for (const name of DEFAULT_CADET_MAJORS) names.add(name);
  }
  for (const c of classes) {
    const name = c.major.trim();
    if (name) names.add(name);
  }
  for (const c of cadets) {
    const name = c.major.trim();
    if (name) names.add(name);
  }
  return [...names];
}

/** True bila `name` (setelah trim) termasuk kompetensi sah untuk kelas baru. */
export function isKnownMajor(
  name: string,
  majors: ReadonlyArray<{ name: string }>,
  classes: ReadonlyArray<{ major: string }>,
  cadets: ReadonlyArray<{ major: string }>
): boolean {
  return effectiveMajorNames(majors, classes, cadets).includes(name.trim());
}

/** Pecah daftar jadi potongan-potongan <= `size` (mis. batch Firestore maks 500 tulis). */
export function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const step = Math.max(1, Math.floor(size));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += step) {
    chunks.push(items.slice(i, i + step));
  }
  return chunks;
}

/** Cadangan tulis untuk entri audit: 449 tulis data + 1 audit < batas 500 Firestore. */
export const MAX_DATA_WRITES_PER_BATCH = 449;
/**
 * Cap transaksi massal — JAUH di bawah 449 karena transaksi juga membaca:
 * satu chunk berisi hingga ~2× baca dari jumlah tulisnya (cek invoice +
 * baca kredit), dan rules mengevaluasi validator per dokumen. Pada cap
 * 449 operasi total bisa menembus batas 1.000 ekspresi rules dan ukuran
 * request; 100 tulisan menjaga keduanya tetap aman dengan margin besar.
 * shortcut: cap 100 tulisan/chunk — naikkan hanya bila validator rules
 * invoice dipangkas dan terukur di emulator pada skala penuh.
 */
export const BULK_INVOICE_WRITES_PER_CHUNK = 100;

/**
 * Potong daftar berdasarkan jumlah TULISAN per item, bukan jumlah item
 * (KONTEKS invarian 9). `writesOf` wajib menghitung semua tulisan item itu,
 * termasuk entri audit per item bila ada. Item tunggal yang melebihi `cap`
 * tetap jadi potongan sendiri — pemanggil yang menjamin itu tidak terjadi.
 */
export function chunkByWrites<T>(
  items: readonly T[],
  writesOf: (item: T) => number,
  cap: number = MAX_DATA_WRITES_PER_BATCH
): T[][] {
  const chunks: T[][] = [];
  let chunk: T[] = [];
  let writes = 0;
  for (const item of items) {
    const itemWrites = writesOf(item);
    if (writes + itemWrites > cap && chunk.length > 0) {
      chunks.push(chunk);
      chunk = [];
      writes = 0;
    }
    chunk.push(item);
    writes += itemWrites;
  }
  if (chunk.length > 0) chunks.push(chunk);
  return chunks;
}

export interface BulkInvoiceWriteGroup {
  invoice: Invoice;
  allocation?: PaymentAllocation;
  creditUpdate?: { creditId: string; newBalance: number; deductAmount: number };
}

/**
 * Kelompokkan tulisan tagihan massal per invoice beserta alokasi titipan dan
 * pembaruan saldo kreditnya. Satu invoice = 1..3 tulis; batas potongan dihitung
 * dari tulisan, bukan dari jumlah invoice, agar tidak menabrak limit 500.
 */
export function buildBulkInvoiceWriteChunks(applied: {
  invoices: readonly Invoice[];
  allocations: readonly PaymentAllocation[];
  creditUpdates: readonly { creditId: string; newBalance: number; deductAmount: number }[];
}): BulkInvoiceWriteGroup[][] {
  const allocationByInvoice = new Map(applied.allocations.map((a) => [a.invoiceId, a]));
  const creditByKey = new Map(applied.creditUpdates.map((u) => [u.creditId, u]));
  const groups: BulkInvoiceWriteGroup[] = applied.invoices.map((invoice) => ({
    invoice,
    allocation: allocationByInvoice.get(invoice.id),
    creditUpdate: creditByKey.get(`${invoice.cadetId}__${invoice.categoryId}`),
  }));

  return chunkByWrites(
    groups,
    (group) => 1 + (group.allocation ? 1 : 0) + (group.creditUpdate ? 1 : 0),
    BULK_INVOICE_WRITES_PER_CHUNK
  );
}

/** NISN Dapodik: tepat 10 digit angka. */
export function isValidNisn(nisn: string): boolean {
  return /^[0-9]{10}$/.test(nisn.trim());
}
