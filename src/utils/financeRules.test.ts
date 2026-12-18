import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  addDaysISO,
  applyInstallmentPayment,
  reverseInstallmentPayment,
  planMultiPayment,
  statusAfterTitipan,
  titipanForInvoice,
  validateTitipanRefund,
  buildAcademicYearTrend,
  buildAnnualFeeInvoiceDrafts,
  buildCadetClearances,
  buildDeadlineCalendarItems,
  buildGeneralLedger,
  buildWhatsAppBillingMessage,
  buildWhatsAppReceiptMessage,
  calculateAdvanceSettlement,
  canMatchBankStatement,
  canPerformAction,
  canVerifyBankTransfer,
  classifyArrearsAging,
  composeFundAccountInfo,
  computeAcademicYearReport,
  computeArrearsAgingSummary,
  computeFundBalances,
  computeMonthlyRecap,
  computeWeeklyBankReconciliation,
  emailToInviteId,
  chunkArray,
  effectiveMajorNames,
  evaluateCadetClearance,
  formatAcademicYearPeriod,
  isKnownMajor,
  isValidNisn,
  formatCategorySchedule,
  formatDateID,
  formatIDR,
  formatInvoicePeriodLabel,
  formatTimeID,
  getAcademicYearLabel,
  getAcademicYearRange,
  getCadetCategoryAmount,
  getCategoryBillingCycle,
  getInvoiceNetAmount,
  getInvoiceRemaining,
  getRoutineDueReminders,
  getTodayISO,
  hasProofAttachment,
  isAcceptableProofUrl,
  isCadetFeeCategory,
  listAvailableAcademicYears,
  normalizeWhatsAppPhone,
  nextReferenceNo,
  parseBankStatementCsv,
  dedupeBankStatementDrafts,
  requiresStampDuty,
  splitFundAccountInfo,
  suggestFundSourceForCategory,
  validateTransactionProof,
} from './financeRules';
import { computeIntegrityHash } from './crypto';
import {
  canReadGuardianContacts,
  isValidGuardianPhone,
  normalizeGuardianPhone,
} from '../services/cadetContacts';
import {
  buildDataWindowState,
  describeTruncation,
  initialWindowLimits,
  LISTENER_WINDOW,
  MAX_WINDOW_SIZE,
  PAGE_STEP,
} from '../services/listenerWindow';
import {
  STANDARD_CADET_FEE_PRESETS,
  cadetCohortLabel,
  type BankStatementMutation,
  type Budget,
  type Cadet,
  type CalendarDeadline,
  type CashAdvance,
  type Cashflow,
  type Category,
  type FundSource,
  type Invoice,
  type MonthlyClosing,
} from '../types/finance';

const baseCadet: Cadet = {
  id: 'cadet-1',
  nisn: '1234567890',
  fullName: 'Yohanes Bili',
  className: 'XI NKN-A',
  major: 'Nautika Kapal Niaga',
  guardianName: 'Bpk. Markus Bili',
  entryYear: 2024,
  guardianPhonePlain: '081234567890',
  status: 'aktif',
  schoolId: 'SMK-MARITIM-KUPANG',
  createdBy: 'u1',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const baseInvoice: Invoice = {
  id: 'inv-1',
  cadetId: 'cadet-1',
  cadetName: 'Yohanes Bili',
  cadetNis: '2024.0101',
  className: 'XI NKN-A',
  categoryId: 'cat-spp',
  categoryName: 'SPP Bulanan',
  periodMonth: '2026-11',
  totalAmount: 450000,
  paidAmount: 0,
  dueDate: '2026-11-10',
  status: 'belum_bayar',
  allowInstallment: true,
  waSentCount: 0,
  lastWaSentAt: '',
  notes: '',
  schoolId: 'SMK-MARITIM-KUPANG',
  createdBy: 'u1',
  createdAt: '2026-11-01T00:00:00Z',
  updatedAt: '2026-11-01T00:00:00Z',
};

test('formatIDR formats Indonesian Rupiah with dot separators', () => {
  assert.equal(formatIDR(450000), 'Rp 450.000');
  assert.equal(formatIDR(12500000), 'Rp 12.500.000');
  assert.equal(formatIDR(-250000), '-Rp 250.000');
});

test('applyInstallmentPayment transitions belum_bayar -> cicilan -> lunas and rejects overpayment', () => {
  const first = applyInstallmentPayment(baseInvoice, 200000);
  assert.equal(first.valid, true);
  assert.equal(first.newPaidAmount, 200000);
  assert.equal(first.remainingAmount, 250000);
  assert.equal(first.newStatus, 'cicilan');

  const partialInv: Invoice = { ...baseInvoice, paidAmount: 200000, status: 'cicilan' };
  const overpay = applyInstallmentPayment(partialInv, 300000);
  assert.equal(overpay.valid, false);

  const finalPay = applyInstallmentPayment(partialInv, 250000);
  assert.equal(finalPay.valid, true);
  assert.equal(finalPay.newPaidAmount, 450000);
  assert.equal(finalPay.remainingAmount, 0);
  assert.equal(finalPay.newStatus, 'lunas');

  const alreadyPaidInv: Invoice = { ...baseInvoice, paidAmount: 450000, status: 'lunas' };
  const afterPaid = applyInstallmentPayment(alreadyPaidInv, 50000);
  assert.equal(afterPaid.valid, false);
});

test('reverseInstallmentPayment moves paidAmount back and restores the right status', () => {
  const paidInv: Invoice = { ...baseInvoice, paidAmount: 200000, status: 'cicilan' };
  const reverse = reverseInstallmentPayment(paidInv, 200000);
  assert.equal(reverse.valid, true);
  assert.equal(reverse.newPaidAmount, 0);
  assert.equal(reverse.remainingAmount, 450000);
  assert.equal(reverse.newStatus, 'belum_bayar');

  const lunasInv: Invoice = { ...baseInvoice, paidAmount: 450000, status: 'lunas' };
  const partialReverse = reverseInstallmentPayment(lunasInv, 100000);
  assert.equal(partialReverse.valid, true);
  assert.equal(partialReverse.newPaidAmount, 350000);
  assert.equal(partialReverse.newStatus, 'cicilan');

  assert.equal(reverseInstallmentPayment(paidInv, 250000).valid, false);
  assert.equal(reverseInstallmentPayment(paidInv, 0).valid, false);
});

test('evaluateCadetClearance blocks Ujian Semester, PKL di Kapal, and Pindah Sekolah when arrears > 0', () => {
  const blocked = evaluateCadetClearance('cadet-1', [baseInvoice], '2026-11-20');
  assert.equal(blocked.totalArrears, 450000);
  assert.equal(blocked.canTakeExam, false);
  assert.equal(blocked.canJoinShipPKL, false);
  assert.equal(blocked.canTransferSchool, false);
  assert.equal(blocked.overdueInvoiceCount, 1);
  assert.equal(blocked.statusLabel, 'Tertahan (Belum Lunas)');

  const cleared = evaluateCadetClearance(
    'cadet-1',
    [{ ...baseInvoice, paidAmount: 450000, status: 'lunas' }],
    '2026-11-20'
  );
  assert.equal(cleared.totalArrears, 0);
  assert.equal(cleared.canTakeExam, true);
  assert.equal(cleared.canJoinShipPKL, true);
  assert.equal(cleared.canTransferSchool, true);
  assert.equal(cleared.statusLabel, 'Memenuhi Syarat');
});

test('buildCadetClearances sama dengan evaluateCadetClearance per taruna (ekuivalensi)', () => {
  const list = [
    baseInvoice,
    { ...baseInvoice, id: 'inv-2', cadetId: 'cadet-2', totalAmount: 300000, paidAmount: 300000, status: 'lunas' as const, dueDate: '2026-10-10' },
    { ...baseInvoice, id: 'inv-3', cadetId: 'cadet-1', totalAmount: 200000, discountAmount: 50000, paidAmount: 100000, status: 'cicilan' as const, dueDate: '2026-12-31' },
  ];
  const grouped = buildCadetClearances(list, '2026-11-20');
  for (const id of ['cadet-1', 'cadet-2']) {
    assert.deepEqual(grouped.get(id), evaluateCadetClearance(id, list, '2026-11-20'));
  }
  assert.equal(grouped.has('cadet-tanpa-tagihan'), false);
});

test('computeMonthlyRecap calculates monthly income, expense, net, and budget absorption accurately', () => {
  const cashflows: Cashflow[] = [
    {
      id: 'tx-1',
      type: 'pemasukan',
      categoryId: 'cat-spp',
      categoryName: 'SPP Bulanan',
      amount: 5000000,
      date: '2026-11-05',
      periodMonth: '2026-11',
      description: 'SPP Nov',
      referenceNo: 'KM-001',
      paymentMethod: 'transfer',
      invoiceId: '',
      cadetId: '',
      recordedBy: 'u1',
      recordedByName: 'Bendahara',
      integrityHash: '0123456789abcdef',
      schoolId: 'SMK-MARITIM-KUPANG',
      createdAt: '2026-11-05T00:00:00Z',
      updatedAt: '2026-11-05T00:00:00Z',
    },
    {
      id: 'tx-2',
      type: 'pengeluaran',
      categoryId: 'cat-bpjs',
      categoryName: 'Iuran BPJS',
      amount: 1200000,
      date: '2026-11-08',
      periodMonth: '2026-11',
      description: 'BPJS Staf',
      referenceNo: 'KK-001',
      paymentMethod: 'transfer',
      invoiceId: '',
      cadetId: '',
      recordedBy: 'u1',
      recordedByName: 'Bendahara',
      integrityHash: 'abcdef0123456789',
      schoolId: 'SMK-MARITIM-KUPANG',
      createdAt: '2026-11-08T00:00:00Z',
      updatedAt: '2026-11-08T00:00:00Z',
    },
  ];
  const budgets: Budget[] = [
    {
      id: 'b-1',
      periodMonth: '2026-11',
      categoryId: 'cat-bpjs',
      categoryName: 'Iuran BPJS',
      type: 'pengeluaran',
      allocatedAmount: 1000000,
      notes: 'Pagu BPJS',
      schoolId: 'SMK-MARITIM-KUPANG',
      createdBy: 'u1',
      createdAt: '2026-11-01T00:00:00Z',
      updatedAt: '2026-11-01T00:00:00Z',
    },
  ];

  const recap = computeMonthlyRecap(cashflows, budgets, [baseInvoice], '2026-11');
  assert.equal(recap.monthIncome, 5000000);
  assert.equal(recap.monthExpense, 1200000);
  assert.equal(recap.monthNet, 3800000);
  assert.equal(recap.budgetRows[0].absorptionPercent, 120);
  assert.equal(recap.budgetRows[0].statusLabel, 'Melebihi Pagu');
});

test('getRoutineDueReminders flags unpaid routine school bills and overdue cadet invoices', () => {
  const categories: Category[] = [
    {
      id: 'cat-bpjs',
      name: 'Iuran BPJS Pegawai',
      type: 'pengeluaran',
      isRoutine: true,
      dueDay: 10,
      defaultAmount: 2400000,
      active: true,
      description: 'BPJS bulanan',
      schoolId: 'SMK-MARITIM-KUPANG',
      createdBy: 'u1',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
  ];

  const reminders = getRoutineDueReminders(categories, [], [baseInvoice], '2026-11-15');
  assert.equal(reminders.length, 2);
  assert.equal(reminders[0].severity, 'terlambat');
});

test('WhatsApp phone normalization and billing message include school policies', () => {
  assert.equal(normalizeWhatsAppPhone('0812-3456-7890'), '6281234567890');
  const wa = buildWhatsAppBillingMessage({
    cadet: baseCadet,
    guardianPhone: '081234567890',
    invoices: [baseInvoice],
    mode: 'single_invoice',
    targetInvoice: baseInvoice,
  });
  assert.match(wa.waUrl, /^https:\/\/wa\.me\/6281234567890\?text=/);
  assert.match(wa.message, /^Yth\. Bpk\. Markus Bili,/);
  assert.doesNotMatch(wa.message, /Bapak\/Ibu Bpk\./);
  assert.match(wa.message, /Ujian Semester/);
  assert.match(wa.message, /PKL di Kapal/);
  assert.match(wa.message, /Pindah Sekolah/);
});

test('RBAC permission matrix enforces strict segregation between Admin (accounts/master data) and Bendahara (financial input)', () => {
  // Admin: accounts, master data (kelas & taruna), categories — NOT daily financial input
  assert.equal(canPerformAction('admin', 'manage_roles'), true);
  assert.equal(canPerformAction('admin', 'manage_master_data'), true);
  assert.equal(canPerformAction('admin', 'manage_categories'), false); // Kategori kini milik Bendahara
  assert.equal(canPerformAction('admin', 'record_cashflow'), false);
  assert.equal(canPerformAction('admin', 'manage_invoices'), false);
  assert.equal(canPerformAction('admin', 'record_installment'), false);
  assert.equal(canPerformAction('admin', 'manage_budgets'), false);

  // Bendahara: daily financial input (cashflow, invoices, installments, budgets, WA) — NOT accounts/master data
  assert.equal(canPerformAction('bendahara', 'record_cashflow'), true);
  assert.equal(canPerformAction('bendahara', 'manage_invoices'), true);
  assert.equal(canPerformAction('bendahara', 'record_installment'), true);
  assert.equal(canPerformAction('bendahara', 'manage_budgets'), true);
  assert.equal(canPerformAction('bendahara', 'send_wa_reminder'), true);
  assert.equal(canPerformAction('bendahara', 'delete_records'), true);
  assert.equal(canPerformAction('bendahara', 'manage_roles'), false);
  assert.equal(canPerformAction('bendahara', 'manage_master_data'), false);
  assert.equal(canPerformAction('bendahara', 'manage_categories'), true); // Bendahara kelola Kategori & Kantong Kas

  // Auditor
  assert.equal(canPerformAction('auditor', 'record_installment'), false);
  assert.equal(canPerformAction('auditor', 'export_pdf'), true);
});

test('emailToInviteId produces valid deterministic Firestore document IDs', () => {
  const id = emailToInviteId(' Bendahara.Baru+1@SMKMaritimKupang.sch.id ');
  assert.equal(id, 'inv_bendahara_baru_1_smkmaritimkupang_sch_id');
  assert.match(id, /^[a-zA-Z0-9_-]+$/);
});

test('K-2: pemisahan nomor wali tidak lagi memakai enkripsi klien, dan SHA-256 tetap deterministik', async () => {
  // Nomor wali kini disimpan sebagai digit di koleksi `cadetContacts`.
  assert.equal(normalizeGuardianPhone('+62 812-3899-0011'), '6281238990011');
  assert.equal(normalizeGuardianPhone('0812 3899 0011'), '081238990011');
  assert.ok(isValidGuardianPhone('081238990011'));
  assert.equal(isValidGuardianPhone('0812'), false);
  assert.equal(isValidGuardianPhone('+6281238990011'), false, 'tanda + harus sudah dibuang normalizer');
  assert.equal(canReadGuardianContacts('auditor'), false);
  assert.equal(canReadGuardianContacts('bendahara'), true);

  const hashA = await computeIntegrityHash({ amount: 450000, ref: 'KM-01' });
  const hashB = await computeIntegrityHash({ ref: 'KM-01', amount: 450000 });
  assert.equal(hashA, hashB);
  assert.ok(hashA.length >= 32);
});

test('computeFundBalances calculates per-fund balances and reconciles exactly to Saldo Total', () => {
  const funds: FundSource[] = [
    {
      id: 'fund-spp',
      name: 'Kas SPP Bulanan',
      kind: 'rekening_bank',
      accountInfo: 'Bank NTT · 001',
      openingBalance: 1000000,
      active: true,
      description: 'SPP',
      schoolId: 'SMK-MARITIM-KUPANG',
      createdBy: 'u1',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 'fund-pkl',
      name: 'Dana Praktikum & PKL',
      kind: 'rekening_bank',
      accountInfo: 'Bank NTT · 002',
      openingBalance: 2500000,
      active: true,
      description: 'PKL',
      schoolId: 'SMK-MARITIM-KUPANG',
      createdBy: 'u1',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
  ];

  const txs: Cashflow[] = [
    {
      id: 'tx-1',
      type: 'pemasukan',
      categoryId: 'cat-spp',
      categoryName: 'SPP Bulanan',
      amount: 4000000,
      date: '2026-10-10',
      periodMonth: '2026-10',
      description: 'SPP Okt',
      referenceNo: 'KM-1',
      paymentMethod: 'transfer',
      fundSourceId: 'fund-spp',
      fundSourceName: 'Kas SPP Bulanan',
      invoiceId: '',
      cadetId: '',
      recordedBy: 'u1',
      recordedByName: 'Bendahara',
      integrityHash: '0123456789abcdef',
      schoolId: 'SMK-MARITIM-KUPANG',
      createdAt: '2026-10-10T00:00:00Z',
      updatedAt: '2026-10-10T00:00:00Z',
    },
    {
      id: 'tx-2',
      type: 'pengeluaran',
      categoryId: 'cat-kapal',
      categoryName: 'Kapal Latih',
      amount: 1500000,
      date: '2026-11-05',
      periodMonth: '2026-11',
      description: 'Solar kapal',
      referenceNo: 'KK-1',
      paymentMethod: 'transfer',
      fundSourceId: 'fund-pkl',
      fundSourceName: 'Dana Praktikum & PKL',
      invoiceId: '',
      cadetId: '',
      recordedBy: 'u1',
      recordedByName: 'Bendahara',
      integrityHash: 'abcdef0123456789',
      schoolId: 'SMK-MARITIM-KUPANG',
      createdAt: '2026-11-05T00:00:00Z',
      updatedAt: '2026-11-05T00:00:00Z',
    },
    {
      id: 'tx-legacy',
      type: 'pemasukan',
      categoryId: 'cat-spp',
      categoryName: 'SPP Bulanan',
      amount: 500000,
      date: '2026-11-06',
      periodMonth: '2026-11',
      description: 'Transaksi lama tanpa sumber dana',
      referenceNo: 'KM-2',
      paymentMethod: 'tunai',
      invoiceId: '',
      cadetId: '',
      recordedBy: 'u1',
      recordedByName: 'Bendahara',
      integrityHash: '1122334455667788',
      schoolId: 'SMK-MARITIM-KUPANG',
      createdAt: '2026-11-06T00:00:00Z',
      updatedAt: '2026-11-06T00:00:00Z',
    },
  ];

  const balances = computeFundBalances(funds, txs, '2026-11');
  const recap = computeMonthlyRecap(txs, [], [], '2026-11', funds);

  assert.equal(balances.length, 3); // 2 funds + 1 legacy bucket
  assert.equal(balances[0].currentBalance, 5000000); // 1M opening + 4M Okt
  assert.equal(balances[0].monthIncome, 0);
  assert.equal(balances[1].currentBalance, 1000000); // 2.5M opening - 1.5M Nov
  assert.equal(balances[1].monthExpense, 1500000);
  assert.equal(balances[2].currentBalance, 500000); // legacy

  const sumOfFunds = balances.reduce((s, b) => s + b.currentBalance, 0);
  assert.equal(sumOfFunds, recap.cumulativeBalance);
  assert.equal(suggestFundSourceForCategory('cat-pkl', funds), 'fund-pkl');
});

test('invoice scholarship/discount directly reduces arrears, payment target, and clearance requirement', () => {
  const discounted: Invoice = {
    ...baseInvoice,
    totalAmount: 450000,
    discountAmount: 150000,
    discountReason: 'Beasiswa Prestasi',
    paidAmount: 0,
  };
  assert.equal(getInvoiceNetAmount(discounted), 300000);
  assert.equal(getInvoiceRemaining(discounted), 300000);

  const payFullNet = applyInstallmentPayment(discounted, 300000);
  assert.equal(payFullNet.valid, true);
  assert.equal(payFullNet.newStatus, 'lunas');
  assert.equal(payFullNet.remainingAmount, 0);

  const overpayNet = applyInstallmentPayment(discounted, 350000);
  assert.equal(overpayNet.valid, false);

  const cleared = evaluateCadetClearance(
    'cadet-1',
    [{ ...discounted, paidAmount: 300000, status: 'lunas' }],
    '2026-11-20'
  );
  assert.equal(cleared.totalDiscount, 150000);
  assert.equal(cleared.totalArrears, 0);
  assert.equal(cleared.canTakeExam, true);
});

test('classifyArrearsAging and computeArrearsAgingSummary bucket overdue invoices into 1 bln, 2-3 bln, and > 3 bln', () => {
  const inv1m: Invoice = { ...baseInvoice, id: 'a1', dueDate: '2026-11-05', totalAmount: 450000, paidAmount: 0 };
  const inv2m: Invoice = { ...baseInvoice, id: 'a2', dueDate: '2026-09-25', totalAmount: 500000, paidAmount: 100000, status: 'cicilan' };
  const inv4m: Invoice = { ...baseInvoice, id: 'a3', dueDate: '2026-07-10', totalAmount: 600000, discountAmount: 100000, paidAmount: 0 };
  const invFuture: Invoice = { ...baseInvoice, id: 'a4', dueDate: '2026-11-28', totalAmount: 450000, paidAmount: 0 };

  assert.equal(classifyArrearsAging(inv1m, '2026-11-20').bucket, '1_bulan');
  assert.equal(classifyArrearsAging(inv2m, '2026-11-20').bucket, '2_3_bulan');
  assert.equal(classifyArrearsAging(inv4m, '2026-11-20').bucket, 'lebih_3_bulan');
  assert.equal(classifyArrearsAging(invFuture, '2026-11-20').bucket, 'lancar');

  const summary = computeArrearsAgingSummary([inv1m, inv2m, inv4m, invFuture], '2026-11-20');
  assert.equal(summary.bucket1Count, 1);
  assert.equal(summary.bucket1Amount, 450000);
  assert.equal(summary.bucket2to3Count, 1);
  assert.equal(summary.bucket2to3Amount, 400000);
  assert.equal(summary.bucketOver3Count, 1);
  assert.equal(summary.bucketOver3Amount, 500000);
  assert.equal(summary.totalOverdueAmount, 1350000);
});

test('buildGeneralLedger reconciles Buku Kas Umum and Buku Pembantu Bank with computeFundBalances', () => {
  const funds: FundSource[] = [
    {
      id: 'fund-bank',
      name: 'Rekening SPP',
      kind: 'rekening_bank',
      accountInfo: 'Bank NTT',
      openingBalance: 2000000,
      active: true,
      description: '',
      schoolId: 'SMK-MARITIM-KUPANG',
      createdBy: 'u1',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 'fund-tunai',
      name: 'Kas Tunai',
      kind: 'kas_tunai',
      accountInfo: 'Brankas',
      openingBalance: 500000,
      active: true,
      description: '',
      schoolId: 'SMK-MARITIM-KUPANG',
      createdBy: 'u1',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
  ];

  const txs: Cashflow[] = [
    {
      id: 't1',
      type: 'pemasukan',
      categoryId: 'cat-spp',
      categoryName: 'SPP',
      amount: 1000000,
      date: '2026-10-10',
      periodMonth: '2026-10',
      description: 'SPP Okt',
      referenceNo: 'KM-10',
      paymentMethod: 'transfer',
      fundSourceId: 'fund-bank',
      fundSourceName: 'Rekening SPP',
      invoiceId: '',
      cadetId: '',
      recordedBy: 'u1',
      recordedByName: 'Bendahara',
      integrityHash: '0123456789abcdef',
      schoolId: 'SMK-MARITIM-KUPANG',
      createdAt: '2026-10-10T08:00:00Z',
      updatedAt: '2026-10-10T08:00:00Z',
    },
    {
      id: 't2',
      type: 'pengeluaran',
      categoryId: 'cat-utilitas',
      categoryName: 'Utilitas',
      amount: 300000,
      date: '2026-11-05',
      periodMonth: '2026-11',
      description: 'PLN',
      referenceNo: 'KK-11',
      paymentMethod: 'transfer',
      fundSourceId: 'fund-bank',
      fundSourceName: 'Rekening SPP',
      invoiceId: '',
      cadetId: '',
      recordedBy: 'u1',
      recordedByName: 'Bendahara',
      integrityHash: 'abcdef0123456789',
      schoolId: 'SMK-MARITIM-KUPANG',
      createdAt: '2026-11-05T08:00:00Z',
      updatedAt: '2026-11-05T08:00:00Z',
    },
    {
      id: 't3',
      type: 'pemasukan',
      categoryId: 'cat-spp',
      categoryName: 'SPP',
      amount: 200000,
      date: '2026-11-06',
      periodMonth: '2026-11',
      description: 'Tunai SPP',
      referenceNo: 'KM-11',
      paymentMethod: 'tunai',
      fundSourceId: 'fund-tunai',
      fundSourceName: 'Kas Tunai',
      invoiceId: '',
      cadetId: '',
      recordedBy: 'u1',
      recordedByName: 'Bendahara',
      integrityHash: '1122334455667788',
      schoolId: 'SMK-MARITIM-KUPANG',
      createdAt: '2026-11-06T08:00:00Z',
      updatedAt: '2026-11-06T08:00:00Z',
    },
  ];

  const bku = buildGeneralLedger(txs, funds, '2026-11', 'all');
  assert.equal(bku.openingBalance, 3500000); // 2M + 0.5M + 1M Okt
  assert.equal(bku.totalIncome, 200000);
  assert.equal(bku.totalExpense, 300000);
  assert.equal(bku.closingBalance, 3400000);
  assert.equal(bku.rows.length, 2);
  assert.equal(bku.rows[1].runningBalance, 3400000);

  const bankBook = buildGeneralLedger(txs, funds, '2026-11', 'rekening_bank');
  assert.equal(bankBook.openingBalance, 3000000);
  assert.equal(bankBook.rows.length, 1);
  assert.equal(bankBook.closingBalance, 2700000);

  const fundBalances = computeFundBalances(funds, txs, '2026-11');
  const bankSum = fundBalances.filter((f) => f.kind === 'rekening_bank').reduce((s, f) => s + f.currentBalance, 0);
  assert.equal(bankBook.closingBalance, bankSum);
});

test('buildWhatsAppReceiptMessage formats receipt with scholarship discount and wa.me URL', () => {
  const paidInv: Invoice = {
    ...baseInvoice,
    totalAmount: 450000,
    discountAmount: 50000,
    discountReason: 'Keringanan Saudara Kandung',
    paidAmount: 400000,
    status: 'lunas',
  };
  const receipt = buildWhatsAppReceiptMessage({
    cadet: baseCadet,
    guardianPhone: '081234567890',
    invoice: paidInv,
    paymentAmount: 400000,
    referenceNo: 'KWT-202611-009',
    paymentMethod: 'transfer',
    receiverName: 'Yuliana K. Talo, S.Ak.',
    paymentDate: '2026-11-12',
  });
  assert.match(receipt.waUrl, /^https:\/\/wa\.me\/6281234567890\?text=/);
  assert.match(receipt.message, /KWITANSI PEMBAYARAN RESMI/);
  assert.match(receipt.message, /Keringanan Saudara Kandung/);
  assert.match(receipt.message, /LUNAS/);
});

test('calculateAdvanceSettlement and buildDeadlineCalendarItems handle Panjar LPJ and monthly closing schedules', () => {
  const withReturn = calculateAdvanceSettlement(3500000, 3100000);
  assert.equal(withReturn.valid, true);
  assert.equal(withReturn.returnAmount, 400000);
  assert.equal(withReturn.reimburseAmount, 0);

  const withReimburse = calculateAdvanceSettlement(2000000, 2250000);
  assert.equal(withReimburse.valid, true);
  assert.equal(withReimburse.returnAmount, 0);
  assert.equal(withReimburse.reimburseAmount, 250000);

  const openPanjar: CashAdvance = {
    id: 'adv-1',
    activityName: 'Panjar Praktik Laut',
    recipientName: 'Capt. Daniel',
    fundSourceId: 'fund-pkl',
    fundSourceName: 'Dana PKL',
    categoryId: 'cat-kapal',
    categoryName: 'Kapal Latih',
    disbursementDate: '2026-11-05',
    dueDate: '2026-11-22',
    advanceAmount: 3500000,
    realizedAmount: 0,
    returnAmount: 0,
    reimburseAmount: 0,
    status: 'belum_dipertanggungjawabkan',
    disbursementTxId: 'tx-p1',
    settlementTxId: '',
    settlementDate: '',
    settlementNotes: '',
    schoolId: 'SMK-MARITIM-KUPANG',
    createdBy: 'u1',
    createdAt: '2026-11-05T00:00:00Z',
    updatedAt: '2026-11-05T00:00:00Z',
  };

  const customDl: CalendarDeadline = {
    id: 'dl-1',
    title: 'Lapor Keuangan ke Yayasan',
    category: 'lapor_bulanan',
    dueDate: '2026-11-28',
    periodMonth: '2026-11',
    completed: false,
    completedAt: '',
    notes: 'Serahkan rekap BKU',
    schoolId: 'SMK-MARITIM-KUPANG',
    createdBy: 'u1',
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z',
  };

  const closedPrev: MonthlyClosing[] = [];
  const items = buildDeadlineCalendarItems({
    categories: [],
    cashflows: [],
    invoices: [baseInvoice],
    advances: [openPanjar],
    closings: closedPrev,
    customDeadlines: [customDl],
    periodMonth: '2026-11',
    todayIso: '2026-11-20',
  });

  assert.ok(items.some((i) => i.source === 'panjar' && !i.completed));
  assert.ok(items.some((i) => i.source === 'tutup_buku' && !i.completed));
  assert.ok(items.some((i) => i.source === 'custom' && i.customDeadlineId === 'dl-1'));
});

test('UU No. 10/2020 stamp duty rule requires Meterai Rp 10.000 strictly for receipts > Rp 5.000.000', () => {
  assert.equal(requiresStampDuty(4_999_999), false);
  assert.equal(requiresStampDuty(5_000_000), false);
  assert.equal(requiresStampDuty(5_000_001), true);
  assert.equal(requiresStampDuty(5_500_000), true);

  const bigInv: Invoice = {
    ...baseInvoice,
    categoryName: 'Uang Pangkal & Daftar Ulang',
    totalAmount: 5_500_000,
    paidAmount: 5_500_000,
    status: 'lunas',
  };
  const bigReceipt = buildWhatsAppReceiptMessage({
    cadet: baseCadet,
    guardianPhone: '081234567890',
    invoice: bigInv,
    paymentAmount: 5_500_000,
    referenceNo: 'KWT-202611-099',
    paymentMethod: 'transfer',
    receiverName: 'Yuliana K. Talo, S.Ak.',
  });
  assert.match(bigReceipt.message, /UU No\. 10\/2020/);
  assert.match(bigReceipt.message, /Wajib Meterai Rp\s10\.000/);

  const smallReceipt = buildWhatsAppReceiptMessage({
    cadet: baseCadet,
    guardianPhone: '081234567890',
    invoice: { ...baseInvoice, paidAmount: 450_000, status: 'lunas' },
    paymentAmount: 450_000,
    referenceNo: 'KWT-202611-100',
    paymentMethod: 'tunai',
    receiverName: 'Yuliana K. Talo, S.Ak.',
  });
  assert.doesNotMatch(smallReceipt.message, /Wajib Meterai/);
});

test('validateTransactionProof and canVerifyBankTransfer enforce mandatory receipt or explicit tanpa_bukti and require transfer slip before bank verification', () => {
  const sampleImg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';

  assert.equal(
    validateTransactionProof({ paymentMethod: 'tunai', proofStatus: 'ada_bukti', proofDataUrl: '' }).valid,
    false
  );
  assert.equal(
    validateTransactionProof({ paymentMethod: 'tunai', proofStatus: 'ada_bukti', proofDataUrl: sampleImg }).valid,
    true
  );
  assert.equal(
    validateTransactionProof({ paymentMethod: 'tunai', proofStatus: 'tanpa_bukti', proofReason: '' }).valid,
    false
  );
  const tanpaBuktiTransfer = validateTransactionProof({
    paymentMethod: 'transfer',
    proofStatus: 'tanpa_bukti',
    proofReason: 'Wali belum kirim tangkapan layar m-banking',
  });
  assert.equal(tanpaBuktiTransfer.valid, true);
  assert.ok(tanpaBuktiTransfer.warning);

  assert.equal(
    canVerifyBankTransfer({ paymentMethod: 'transfer', proofStatus: 'tanpa_bukti', proofDataUrl: '' }).ok,
    false
  );
  assert.equal(
    canVerifyBankTransfer({ paymentMethod: 'qris', proofStatus: 'ada_bukti', proofDataUrl: '' }).ok,
    false
  );
  assert.equal(
    canVerifyBankTransfer({ paymentMethod: 'transfer', proofStatus: 'ada_bukti', proofDataUrl: sampleImg }).ok,
    true
  );
});

test('nextReferenceNo memakai nomor tertinggi yang ada sehingga nomor kuitansi tidak dipakai ulang', () => {
  assert.equal(
    nextReferenceNo('KWT', '2026-11', ['KWT-202611-001', 'KWT-202611-007', 'KM-202611-099']),
    'KWT-202611-008'
  );
  assert.equal(nextReferenceNo('KWT', '2026-12', ['KWT-202611-009']), 'KWT-202612-001');
});

test('parseBankStatementCsv menolak tanggal mustahil dan tidak membengkakkan nominal gaya Indonesia', () => {
  const invalidDate = parseBankStatementCsv(
    '2026-11-31, IURAN NOVEMBER, 1.500.000,00',
    'fund-pkl',
    'Dana Praktikum & PKL'
  );
  assert.equal(invalidDate.items.length, 0);
  assert.match(invalidDate.errors[0], /tanggal tidak valid/i);

  const parsed = parseBankStatementCsv(
    [
      '2026-11-30, IURAN NOVEMBER, 1.500.000,00',
      '2026-11-30, BIAYA ADMIN, 15.000',
      '2026-11-30, TRANSFER MASUK, 1500000',
    ].join('\n'),
    'fund-pkl',
    'Dana Praktikum & PKL'
  );
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(
    parsed.items.map((item) => item.amount),
    [1_500_000, 15_000, 1_500_000]
  );
});

test('dedupeBankStatementDrafts: tempelan yang sama tidak terimpor dua kali', () => {
  const row = { fundSourceId: 'fund-1', date: '2026-11-30', type: 'pemasukan' as const, amount: 1500000, description: 'IURAN NOVEMBER' };
  const same = { ...row, description: 'iuran november' };
  const differentAmount = { ...row, amount: 999 };
  const result = dedupeBankStatementDrafts([row, same, differentAmount], [row]);
  assert.deepEqual(result.fresh, [differentAmount]);
  assert.equal(result.skipped, 2);
});

test('parseBankStatementCsv and computeWeeklyBankReconciliation detect auto-matches, missing transfer proofs, and bank fee variance', () => {
  const csv = [
    'Tanggal, Keterangan, Nominal, NoRef',
    '2026-11-15, TRF SOLAR KAPAL LATIH, -5400000, BNTT-1501',
    '2026-11-18, BIAYA ADMIN BANK NTT, keluar, 15000, ADM-11',
  ].join('\n');

  const parsed = parseBankStatementCsv(csv, 'fund-pkl', 'Dana Praktikum & PKL');
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.items[0].type, 'pengeluaran');
  assert.equal(parsed.items[0].amount, 5_400_000);
  assert.equal(parsed.items[1].amount, 15_000);

  const bankFunds: FundSource[] = [
    {
      id: 'fund-pkl',
      name: 'Dana Praktikum & PKL',
      kind: 'rekening_bank',
      accountInfo: 'Bank NTT',
      openingBalance: 0,
      active: true,
      description: '',
      schoolId: 'SMK-MARITIM-KUPANG',
      createdBy: 'u1',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
  ];
  const sampleImg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';
  const bookTxs: Cashflow[] = [
    {
      id: 'tx-b1',
      type: 'pengeluaran',
      categoryId: 'cat-kapal',
      categoryName: 'Kapal Latih',
      amount: 5_400_000,
      date: '2026-11-15',
      periodMonth: '2026-11',
      description: 'Solar kapal',
      referenceNo: 'KK-001',
      paymentMethod: 'transfer',
      fundSourceId: 'fund-pkl',
      fundSourceName: 'Dana Praktikum & PKL',
      proofStatus: 'ada_bukti',
      proofDataUrl: sampleImg,
      bankReconciled: false,
      invoiceId: '',
      cadetId: '',
      recordedBy: 'u1',
      recordedByName: 'Bendahara',
      integrityHash: '0123456789abcdef',
      schoolId: 'SMK-MARITIM-KUPANG',
      createdAt: '2026-11-15T00:00:00Z',
      updatedAt: '2026-11-15T00:00:00Z',
    },
    {
      id: 'tx-b2',
      type: 'pemasukan',
      categoryId: 'cat-pkl',
      categoryName: 'PKL',
      amount: 900_000,
      date: '2026-11-12',
      periodMonth: '2026-11',
      description: 'Cicilan PKL',
      referenceNo: 'KM-004',
      paymentMethod: 'transfer',
      fundSourceId: 'fund-pkl',
      fundSourceName: 'Dana Praktikum & PKL',
      proofStatus: 'tanpa_bukti',
      proofReason: 'Menunggu kirim struk transfer',
      bankReconciled: false,
      invoiceId: '',
      cadetId: '',
      recordedBy: 'u1',
      recordedByName: 'Bendahara',
      integrityHash: 'abcdef0123456789',
      schoolId: 'SMK-MARITIM-KUPANG',
      createdAt: '2026-11-12T00:00:00Z',
      updatedAt: '2026-11-12T00:00:00Z',
    },
  ];
  const stmts: BankStatementMutation[] = parsed.items.map((d, idx) => ({
    ...d,
    id: `st-${idx + 1}`,
    matchedCashflowId: '',
    schoolId: 'SMK-MARITIM-KUPANG',
    createdBy: 'u1',
    createdAt: '2026-11-18T00:00:00Z',
    updatedAt: '2026-11-18T00:00:00Z',
  }));

  const recon = computeWeeklyBankReconciliation(bookTxs, stmts, bankFunds, '2026-11', 'fund-pkl');
  assert.equal(recon.totalBookCount, 2);
  assert.equal(recon.transferMissingProofCount, 1);
  assert.equal(recon.unmatchedStatementCount, 2);
  assert.equal(recon.suggestions.length, 1);
  assert.equal(recon.suggestions[0].cashflowId, 'tx-b1');
  assert.equal(recon.suggestions[0].statementId, 'st-1');
});

test('canMatchBankStatement rejects mismatched amount, type, fund, date, and double matching', () => {
  const stmt = {
    date: '2026-11-15',
    fundSourceId: 'fund-pkl',
    type: 'pengeluaran' as const,
    amount: 5_400_000,
    matchedCashflowId: '',
  };
  const tx = {
    id: 'tx-b1',
    date: '2026-11-15',
    fundSourceId: 'fund-pkl',
    type: 'pengeluaran' as const,
    amount: 5_400_000,
    bankReconciled: false,
  };

  assert.equal(canMatchBankStatement(stmt, tx).ok, true);
  assert.equal(canMatchBankStatement(stmt, { ...tx, amount: 5_399_000 }).ok, false);
  assert.equal(canMatchBankStatement(stmt, { ...tx, type: 'pemasukan' }).ok, false);
  assert.equal(canMatchBankStatement(stmt, { ...tx, fundSourceId: 'fund-lain' }).ok, false);
  assert.equal(canMatchBankStatement(stmt, { ...tx, date: '2026-11-25' }).ok, false);
  assert.equal(canMatchBankStatement({ ...stmt, matchedCashflowId: 'tx-lain' }, tx).ok, false);
  assert.equal(canMatchBankStatement(stmt, { ...tx, bankReconciled: true }).ok, false);
});

test('Academic Year (Jul-Jun) range mapping handles July-Dec and Jan-June boundaries accurately', () => {
  const jul2026 = getAcademicYearRange('2026-07');
  assert.equal(jul2026.label, '2026/2027');
  assert.equal(jul2026.startMonth, '2026-07');
  assert.equal(jul2026.endMonth, '2027-06');
  assert.equal(jul2026.openingDateISO, '2026-07-01');
  assert.equal(jul2026.months.length, 12);
  assert.equal(jul2026.months[0], '2026-07');
  assert.equal(jul2026.months[11], '2027-06');

  assert.equal(getAcademicYearLabel('2026-12'), '2026/2027');
  assert.equal(getAcademicYearLabel('2027-01'), '2026/2027');
  assert.equal(getAcademicYearLabel('2027-06'), '2026/2027');
  assert.equal(getAcademicYearLabel('2026-06'), '2025/2026');
  assert.equal(formatAcademicYearPeriod('2026-12'), 'TA 2026/2027 (Jul 2026 – Jun 2027)');
  assert.equal(getAcademicYearRange('2025/2026').startMonth, '2025-07');
  assert.equal(getAcademicYearRange('2025/2026').endMonth, '2026-06');
});

test('computeAcademicYearReport rolls prior-year mutations into Saldo Awal 1 Juli and reconciles with Saldo Total', () => {
  const funds: FundSource[] = [
    {
      id: 'fund-spp',
      name: 'Kas SPP Bulanan',
      kind: 'rekening_bank',
      accountInfo: 'Bank NTT',
      openingBalance: 10_000_000,
      active: true,
      description: '',
      schoolId: 'SMK-MARITIM-KUPANG',
      createdBy: 'u1',
      createdAt: '2025-07-01T00:00:00Z',
      updatedAt: '2025-07-01T00:00:00Z',
    },
    {
      id: 'fund-tunai',
      name: 'Kas Operasional Tunai',
      kind: 'kas_tunai',
      accountInfo: 'Brankas',
      openingBalance: 2_000_000,
      active: true,
      description: '',
      schoolId: 'SMK-MARITIM-KUPANG',
      createdBy: 'u1',
      createdAt: '2025-07-01T00:00:00Z',
      updatedAt: '2025-07-01T00:00:00Z',
    },
  ];

  const txs: Cashflow[] = [
    // Prior academic year (TA 2025/2026 -> June 2026)
    {
      id: 'tx-prev-ay',
      type: 'pemasukan',
      categoryId: 'cat-spp',
      categoryName: 'SPP Bulanan',
      amount: 5_000_000,
      date: '2026-06-15',
      periodMonth: '2026-06',
      description: 'SPP Juni TA 2025/2026',
      referenceNo: 'KM-202606-01',
      paymentMethod: 'transfer',
      fundSourceId: 'fund-spp',
      fundSourceName: 'Kas SPP Bulanan',
      invoiceId: '',
      cadetId: '',
      recordedBy: 'u1',
      recordedByName: 'Bendahara',
      integrityHash: '0123456789abcdef',
      schoolId: 'SMK-MARITIM-KUPANG',
      createdAt: '2026-06-15T00:00:00Z',
      updatedAt: '2026-06-15T00:00:00Z',
    },
    // Active academic year (TA 2026/2027 -> July & Dec 2026)
    {
      id: 'tx-ay-jul',
      type: 'pemasukan',
      categoryId: 'cat-spp',
      categoryName: 'SPP Bulanan',
      amount: 8_000_000,
      date: '2026-07-10',
      periodMonth: '2026-07',
      description: 'SPP Juli TA 2026/2027',
      referenceNo: 'KM-202607-01',
      paymentMethod: 'transfer',
      fundSourceId: 'fund-spp',
      fundSourceName: 'Kas SPP Bulanan',
      invoiceId: '',
      cadetId: '',
      recordedBy: 'u1',
      recordedByName: 'Bendahara',
      integrityHash: 'abcdef0123456789',
      schoolId: 'SMK-MARITIM-KUPANG',
      createdAt: '2026-07-10T00:00:00Z',
      updatedAt: '2026-07-10T00:00:00Z',
    },
    {
      id: 'tx-ay-dec',
      type: 'pengeluaran',
      categoryId: 'cat-utilitas',
      categoryName: 'Utilitas',
      amount: 1_500_000,
      date: '2026-12-05',
      periodMonth: '2026-12',
      description: 'Listrik Desember',
      referenceNo: 'KK-202612-01',
      paymentMethod: 'tunai',
      fundSourceId: 'fund-tunai',
      fundSourceName: 'Kas Operasional Tunai',
      invoiceId: '',
      cadetId: '',
      recordedBy: 'u1',
      recordedByName: 'Bendahara',
      integrityHash: '1122334455667788',
      schoolId: 'SMK-MARITIM-KUPANG',
      createdAt: '2026-12-05T00:00:00Z',
      updatedAt: '2026-12-05T00:00:00Z',
    },
  ];

  const availableYears = listAvailableAcademicYears(txs, '2026-12');
  assert.deepEqual(availableYears, ['2026/2027', '2025/2026']);

  // TA 2025/2026 closing balance MUST equal TA 2026/2027 opening balance (per 1 Juli 2026)
  const report2526 = computeAcademicYearReport(txs, funds, '2025/2026');
  const report2627 = computeAcademicYearReport(txs, funds, '2026/2027');

  assert.equal(report2526.openingBalance, 12_000_000);
  assert.equal(report2526.closingBalance, 17_000_000);
  assert.equal(report2627.openingBalance, 17_000_000);
  assert.equal(report2627.totalIncome, 8_000_000);
  assert.equal(report2627.totalExpense, 1_500_000);
  assert.equal(report2627.closingBalance, 23_500_000);
  assert.equal(report2627.monthRows.length, 12);
  assert.equal(report2627.monthRows[0].periodMonth, '2026-07');
  assert.equal(report2627.monthRows[0].runningBalance, 25_000_000);
  assert.equal(report2627.monthRows[5].periodMonth, '2026-12');
  assert.equal(report2627.monthRows[5].runningBalance, 23_500_000);

  // Per-fund sum and monthly recap cumulativeBalance reconcile to the exact Rupiah
  const fundClosingSum = report2627.fundRows.reduce((s, f) => s + f.closingBalanceAY, 0);
  const decRecap = computeMonthlyRecap(txs, [], [], '2026-12', funds);
  assert.equal(fundClosingSum, report2627.closingBalance);
  assert.equal(decRecap.cumulativeBalance, report2627.closingBalance);

  // 12-month Jul-Jun chart series
  const ayTrend = buildAcademicYearTrend(txs, '2026-12');
  assert.equal(ayTrend.length, 12);
  assert.equal(ayTrend[0].periodMonth, '2026-07');
  assert.equal(ayTrend[0].pemasukan, 8_000_000);
  assert.equal(ayTrend[11].periodMonth, '2027-06');

  // RBAC check for manage_opening_balance (kini eksklusif Admin Sistem)
  assert.equal(canPerformAction('admin', 'manage_opening_balance'), true);
  assert.equal(canPerformAction('bendahara', 'manage_opening_balance'), false); // Saldo Awal pindah ke Admin
  assert.equal(canPerformAction('auditor', 'manage_opening_balance'), false);
});

test('Official cadet fee structure defines exact tariffs, cycles, fund mapping, and period formatting', () => {
  const byId = new Map(STANDARD_CADET_FEE_PRESETS.map((p) => [p.id, p]));
  assert.equal(STANDARD_CADET_FEE_PRESETS.length, 5);
  assert.equal(byId.get('cat-spp')?.defaultAmount, 250_000);
  assert.equal(byId.get('cat-spp')?.billingCycle, 'bulanan');
  assert.equal(byId.get('cat-sarpras')?.defaultAmount, 450_000);
  assert.equal(byId.get('cat-sarpras')?.billingCycle, 'tahunan');
  assert.equal(byId.get('cat-komite')?.defaultAmount, 300_000);
  assert.equal(byId.get('cat-komite')?.billingCycle, 'tahunan');
  assert.equal(byId.get('cat-osis')?.defaultAmount, 100_000);
  assert.equal(byId.get('cat-osis')?.billingCycle, 'tahunan');
  assert.equal(byId.get('cat-asuransi-pkl')?.defaultAmount, 75_000);
  assert.equal(byId.get('cat-asuransi-pkl')?.billingCycle, 'saat_pkl');

  const funds: FundSource[] = [
    {
      id: 'fund-spp',
      name: 'Kas SPP & Komite',
      kind: 'rekening_bank',
      accountInfo: 'Bank NTT',
      openingBalance: 0,
      active: true,
      description: '',
      schoolId: 'SMK-MARITIM-KUPANG',
      createdBy: 'u1',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 'fund-pangkal',
      name: 'Kas Sarana & Prasarana',
      kind: 'pos_dana',
      accountInfo: 'Bank NTT',
      openingBalance: 0,
      active: true,
      description: '',
      schoolId: 'SMK-MARITIM-KUPANG',
      createdBy: 'u1',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 'fund-pkl',
      name: 'Dana PKL & Asuransi',
      kind: 'rekening_bank',
      accountInfo: 'Bank NTT',
      openingBalance: 0,
      active: true,
      description: '',
      schoolId: 'SMK-MARITIM-KUPANG',
      createdBy: 'u1',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 'fund-tunai',
      name: 'Kas Operasional & OSIS (Tunai)',
      kind: 'kas_tunai',
      accountInfo: 'Brankas',
      openingBalance: 0,
      active: true,
      description: '',
      schoolId: 'SMK-MARITIM-KUPANG',
      createdBy: 'u1',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
  ];

  assert.equal(suggestFundSourceForCategory('cat-spp', funds), 'fund-spp');
  assert.equal(suggestFundSourceForCategory('cat-komite', funds), 'fund-spp');
  assert.equal(suggestFundSourceForCategory('cat-sarpras', funds), 'fund-pangkal');
  assert.equal(suggestFundSourceForCategory('cat-osis', funds), 'fund-tunai');
  assert.equal(suggestFundSourceForCategory('cat-asuransi-pkl', funds), 'fund-pkl');

  const sppCat = { id: 'cat-spp', isRoutine: true, dueDay: 10, billingCycle: 'bulanan' as const };
  const sarprasCat = { id: 'cat-sarpras', isRoutine: false, dueDay: 0, billingCycle: 'tahunan' as const };
  const pklCat = { id: 'cat-asuransi-pkl', isRoutine: false, dueDay: 0, billingCycle: 'saat_pkl' as const };

  assert.equal(getCategoryBillingCycle(sarprasCat), 'tahunan');
  assert.equal(formatCategorySchedule(sppCat), 'Per Bulan · Jatuh tempo tgl 10');
  assert.equal(formatCategorySchedule(sarprasCat), 'Per Tahun (TA Jul–Jun)');
  assert.equal(formatCategorySchedule(pklCat), 'Saat PKL Kapal/Darat');

  assert.equal(
    formatInvoicePeriodLabel({ periodMonth: '2026-12', categoryId: 'cat-spp' }, sppCat),
    'Desember 2026'
  );
  assert.equal(
    formatInvoicePeriodLabel({ periodMonth: '2026-07', categoryId: 'cat-sarpras' }, sarprasCat),
    'TA 2026/2027'
  );
  assert.equal(
    formatInvoicePeriodLabel({ periodMonth: '2026-12', categoryId: 'cat-asuransi-pkl' }, pklCat),
    'PKL · Desember 2026'
  );
});

test('cadetCohortLabel follows school numbering and handles invalid years', () => {
  assert.equal(cadetCohortLabel(2024), 'Angkatan ke-3');
  assert.equal(cadetCohortLabel(2025), 'Angkatan ke-4');
  assert.equal(cadetCohortLabel(2026), 'Angkatan ke-5');
  assert.equal(cadetCohortLabel(1999), 'Angkatan 1999');
});

test('getCadetCategoryAmount freezes the cohort rate choice at invoice creation', () => {
  const category: Category = {
    id: 'cat-spp', name: 'SPP', type: 'pemasukan', isRoutine: true, dueDay: 10,
    defaultAmount: 250_000, cohortAmounts: { '2024': 275_000, '2025': 0 }, active: true,
    description: '', schoolId: 'SMK-MARITIM-KUPANG', createdBy: 'u1',
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  };
  assert.equal(getCadetCategoryAmount(category, 2024), 275_000);
  assert.equal(getCadetCategoryAmount(category, 2025), 0);
  assert.equal(getCadetCategoryAmount(category, 2026), 250_000);
});

test('buildAnnualFeeInvoiceDrafts generates Sarpras/Komite/OSIS for active cadets and prevents duplicates across Jul–Jun AY', () => {
  const categories: Category[] = STANDARD_CADET_FEE_PRESETS.map((p) => ({
    ...p,
    type: 'pemasukan',
    active: true,
    schoolId: 'SMK-MARITIM-KUPANG',
    createdBy: 'u1',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  }));

  const cadets: Cadet[] = [
    baseCadet,
    { ...baseCadet, id: 'cadet-2', nisn: '1234567891', fullName: 'Maria Lopo', entryYear: 2025, status: 'aktif' },
    { ...baseCadet, id: 'cadet-3', nisn: '1234567892', fullName: 'Rizal Neno', status: 'lulus' },
  ];

  // cadet-1 already billed for Sarpras in Aug 2026 (within TA 2026/2027) and Komite in previous TA 2025/2026
  const existing: Invoice[] = [
    {
      ...baseInvoice,
      id: 'inv-sarpras-existing',
      cadetId: 'cadet-1',
      categoryId: 'cat-sarpras',
      categoryName: 'Sarana & Prasarana (Sarpras)',
      periodMonth: '2026-08',
      totalAmount: 450_000,
    },
    {
      ...baseInvoice,
      id: 'inv-komite-old-ay',
      cadetId: 'cadet-1',
      categoryId: 'cat-komite',
      categoryName: 'Iuran Komite Sekolah',
      periodMonth: '2025-07',
      totalAmount: 300_000,
    },
  ];

  const drafts = buildAnnualFeeInvoiceDrafts(cadets, categories, existing, '2026-12');
  // cadet-1 needs Komite + OSIS (2); cadet-2 needs Sarpras + Komite + OSIS (3); cadet-3 is lulus (0)
  assert.equal(drafts.length, 5);
  assert.equal(drafts.every((d) => d.periodMonth === '2026-07'), true);
  assert.equal(drafts.some((d) => d.cadetId === 'cadet-3'), false);
  assert.equal(drafts.some((d) => d.categoryId === 'cat-spp' || d.categoryId === 'cat-asuransi-pkl'), false);
  assert.equal(drafts.some((d) => d.cadetId === 'cadet-1' && d.categoryId === 'cat-sarpras'), false);
  assert.equal(drafts.some((d) => d.cadetId === 'cadet-1' && d.categoryId === 'cat-komite'), true);
  assert.equal(drafts.find((d) => d.cadetId === 'cadet-2' && d.categoryId === 'cat-sarpras')?.totalAmount, 450_000);
  assert.equal(drafts.find((d) => d.cadetId === 'cadet-2' && d.categoryId === 'cat-komite')?.totalAmount, 300_000);
  assert.equal(drafts.find((d) => d.cadetId === 'cadet-2' && d.categoryId === 'cat-osis')?.totalAmount, 100_000);

  const cohortCategories = categories.map((category) => category.id === 'cat-sarpras'
    ? { ...category, cohortAmounts: { '2024': 500_000, '2025': 0 } }
    : category);
  const cohortDrafts = buildAnnualFeeInvoiceDrafts(cadets, cohortCategories, [], '2026-12');
  assert.equal(cohortDrafts.find((draft) => draft.cadetId === 'cadet-1' && draft.categoryId === 'cat-sarpras')?.totalAmount, 500_000);
  assert.equal(cohortDrafts.some((draft) => draft.cadetId === 'cadet-2' && draft.categoryId === 'cat-sarpras'), false);

  // Re-running after creating those drafts must yield 0 duplicates
  const allInvoices: Invoice[] = [
    ...existing,
    ...drafts.map((d, idx) => ({
      ...baseInvoice,
      id: `inv-new-${idx}`,
      cadetId: d.cadetId,
      categoryId: d.categoryId,
      categoryName: d.categoryName,
      periodMonth: d.periodMonth,
      totalAmount: d.totalAmount,
    })),
  ];
  assert.equal(buildAnnualFeeInvoiceDrafts(cadets, categories, allInvoices, '2027-05').length, 0);
});

test('isAcceptableProofUrl menerima data URL dan rujukan proofFiles, menolak tautan asing', () => {
  const dataUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';

  assert.equal(isAcceptableProofUrl(dataUrl), true);
  assert.equal(isAcceptableProofUrl('proofFiles/tx-mf3k2a-abc123'), true);
  // Tautan bebas tidak boleh dianggap bukti sah.
  assert.equal(isAcceptableProofUrl('https://evil.example.com/bukti.jpg'), false);
  assert.equal(isAcceptableProofUrl('https://firebasestorage.googleapis.com/v0/b/x/o/y'), false);
  assert.equal(isAcceptableProofUrl('proofs/SMK/tx/x.jpg'), false);
  assert.equal(isAcceptableProofUrl(''), false);
  assert.equal(isAcceptableProofUrl(undefined), false);
  // Batas atas sama dengan rules (300.000): data URL raksasa ditolak di
  // klien, bukan membunuh batch dengan error permission mentah.
  const atLimit = 'data:image/jpeg;base64,' + 'A'.repeat(300000 - 'data:image/jpeg;base64,'.length);
  const overLimit = atLimit + 'A';
  assert.equal(isAcceptableProofUrl(atLimit), true);
  assert.equal(isAcceptableProofUrl(overLimit), false);
});

test('hasProofAttachment mensyaratkan status ada_bukti DAN rujukan bukti yang bisa dijangkau', () => {
  const base = { proofStatus: 'ada_bukti' as const, proofDataUrl: '', proofRefPath: '' };

  // Rujukan dokumen proofFiles dianggap lampiran sah.
  assert.equal(hasProofAttachment({ ...base, proofRefPath: 'proofFiles/tx-1' }), true);
  // Data URL (mode demo) juga sah.
  assert.equal(
    hasProofAttachment({ ...base, proofDataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/' }),
    true
  );
  // Status bilang ada bukti tapi rujukannya kosong → tidak sah.
  assert.equal(hasProofAttachment(base), false);
  // Rujukan ada tapi status bukan ada_bukti → tidak sah.
  assert.equal(
    hasProofAttachment({ proofStatus: 'tanpa_bukti', proofDataUrl: '', proofRefPath: 'proofFiles/tx-1' }),
    false
  );

  // Verifikasi bank mengikuti aturan yang sama.
  assert.equal(
    canVerifyBankTransfer({ paymentMethod: 'transfer', ...base, proofRefPath: 'proofFiles/tx-1' }).ok,
    true
  );
  assert.equal(canVerifyBankTransfer({ paymentMethod: 'transfer', ...base }).ok, false);
});

test('tanggal dan jam aplikasi selalu memakai Asia/Makassar (WITA)', () => {
  assert.equal(getTodayISO(new Date('2026-12-31T15:59:00.000Z')), '2026-12-31');
  assert.equal(getTodayISO(new Date('2026-12-31T16:00:00.000Z')), '2027-01-01');
  assert.equal(formatDateID('2026-12-31'), '31 Des 2026');
  assert.equal(formatDateID('2026-12-31T16:30:00.000Z'), '1 Jan 2027');
  // Datetime tanpa zona tidak boleh dianggap instant.
  assert.equal(formatDateID('2026-12-31T00:00:00'), '31 Des 2026');
  assert.equal(formatTimeID('2026-12-31T08:30:00.000Z'), '16:30');
  assert.equal(formatTimeID('2026-12-31T16:30:00.000Z'), '00:30');
  assert.equal(formatTimeID('2026-12-31'), '--:--');
  assert.equal(formatTimeID('bukan-jam'), '--:--');
  assert.equal(addDaysISO('2026-12-31', 1), '2027-01-01');
  assert.equal(addDaysISO('2024-02-28', 1), '2024-02-29');
  assert.equal(addDaysISO('2026-01-31', 1), '2026-02-01');
  // Tanggal mustahil tidak boleh dinormalkan diam-diam.
  assert.equal(addDaysISO('2026-02-31', 0), '2026-02-31');
  assert.equal(addDaysISO('2026-13-01', 0), '2026-13-01');
});

test('tidak ada format tanggal/jam lokal browser di src (wajib lewat helper WITA)', () => {
  const srcDir = join(dirname(fileURLToPath(import.meta.url)), '..');
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
        files.push(full);
      }
    }
  };
  walk(srcDir);

  // Format bawaan browser memakai zona perangkat, bukan Asia/Makassar.
  const localFormatters = [
    /\.toLocaleString\s*\(/,
    /\.toLocaleDateString\s*\(/,
    /\.toLocaleTimeString\s*\(/,
    /\.toDateString\s*\(/,
    /\.toTimeString\s*\(/,
  ];
  const offenders: string[] = [];
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    const rel = file.slice(srcDir.length + 1).replace(/\\/g, '/');
    for (const pattern of localFormatters) {
      if (pattern.test(source)) offenders.push(`${rel} (${pattern})`);
    }
    for (const match of source.matchAll(/Intl\.DateTimeFormat\s*\([^)]*\)/g)) {
      if (!/timeZone\s*:/.test(match[0])) offenders.push(`${rel} (Intl.DateTimeFormat tanpa timeZone)`);
    }
  }
  assert.deepEqual(offenders, [], `Format tanggal/jam lokal ditemukan: ${offenders.join(', ')}`);
});

test('buildDataWindowState menandai total keuangan sebagai tidak lengkap hanya bila koleksi berdampak terpotong', () => {
  const aman = buildDataWindowState({ auditLogs: true }, { auditLogs: 400 });
  assert.deepEqual(aman.truncated, ['auditLogs']);
  // Jejak audit terpotong tidak mengubah saldo, jadi total masih dianggap lengkap.
  assert.equal(aman.totalsIncomplete, false);

  const berisiko = buildDataWindowState({ cashflows: true, invoices: false }, { cashflows: 3000 });
  assert.deepEqual(berisiko.truncated, ['cashflows']);
  assert.equal(berisiko.totalsIncomplete, true);

  const bersih = buildDataWindowState({}, {});
  assert.equal(bersih.truncated.length, 0);
  assert.equal(bersih.totalsIncomplete, false);

  assert.equal(initialWindowLimits().cashflows, LISTENER_WINDOW.cashflows.limit);
  assert.equal(LISTENER_WINDOW.cadets.limit, 1000);
  assert.equal(LISTENER_WINDOW.cadetContacts.limit, 1000);
  assert.equal(PAGE_STEP, 1000);
  assert.equal(MAX_WINDOW_SIZE, 9999); // batas keras server 10.000 dikurangi sentinel +1
  assert.equal(
    Math.min(initialWindowLimits().cadets + PAGE_STEP, MAX_WINDOW_SIZE),
    2000,
    'load more should expand the cadet listener beyond its initial window'
  );
  assert.equal(describeTruncation(['cashflows', 'invoices']), 'transaksi arus kas, tagihan taruna');
});

test('splitFundAccountInfo memisahkan nama bank dan nomor rekening, termasuk data lama', () => {
  assert.deepEqual(splitFundAccountInfo('Bank NTT · 20902832382038'), {
    bankName: 'Bank NTT',
    accountNumber: '20902832382038',
  });
  assert.deepEqual(splitFundAccountInfo('Bank NTT · 001-220-4811'), {
    bankName: 'Bank NTT',
    accountNumber: '001-220-4811',
  });
  assert.deepEqual(splitFundAccountInfo('Brankas Loket Bendahara'), {
    bankName: 'Brankas Loket Bendahara',
    accountNumber: '',
  });
  assert.equal(composeFundAccountInfo('Bank NTT', '20902832382038'), 'Bank NTT · 20902832382038');
  assert.equal(composeFundAccountInfo('Brankas Loket Bendahara', ''), 'Brankas Loket Bendahara');
});

test('isCadetFeeCategory memisahkan iuran taruna dari pemasukan umum', () => {
  assert.equal(isCadetFeeCategory('cat-spp'), true);
  assert.equal(isCadetFeeCategory('cat-asuransi-pkl'), true);
  assert.equal(isCadetFeeCategory('cat-bantuan'), false);
  assert.equal(isCadetFeeCategory('cat-pendapatan-lain'), false);
});




test('planMultiPayment: multi-bulan FIFO + sisa menjadi titipan', () => {
  const inv = (id: string, periodMonth: string, paidAmount: number, categoryId = 'cat-spp'): Invoice => ({
    id,
    cadetId: 'cadet-01',
    cadetName: 'Yohanes Gabriel Bili',
    cadetNis: '2024.1001',
    className: 'XII NKN-A',
    categoryId,
    categoryName: categoryId === 'cat-spp' ? 'SPP Bulanan Taruna' : 'Iuran Komite Sekolah',
    periodMonth,
    totalAmount: 250000,
    paidAmount,
    dueDate: `${periodMonth}-10`,
    status: paidAmount >= 250000 ? 'lunas' : paidAmount > 0 ? 'cicilan' : 'belum_bayar',
    allowInstallment: true,
    waSentCount: 0,
    lastWaSentAt: '',
    notes: '',
    schoolId: 'SMK-MARITIM-KUPANG',
    createdBy: 'u1',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  });

  // Tunggakan 4 bulan SPP (Nov-Feb) = 1.000.000 + Komite 300.000; bayar 2.000.000
  const invoices = [
    inv('inv-nov', '2026-11', 0),
    inv('inv-des', '2026-12', 100000),
    inv('inv-jan', '2027-01', 0),
    inv('inv-feb', '2027-02', 0),
    inv('inv-kom', '2026-07', 0, 'cat-komite'),
    inv('inv-lunas', '2026-06', 250000),
  ];
  const plan = planMultiPayment({
    invoices,
    cadetId: 'cadet-01',
    categoryIds: ['cat-spp', 'cat-komite'],
    totalAmount: 2000000,
  });
  assert.equal(plan.valid, true);
  // FIFO SPP: Nov 250k, Des 150k (sisa), Jan 250k, Feb 250k = 900k
  // Komite 250k (helper fixture) = 1.150.000 teralokasi, sisa 850.000 titipan
  assert.equal(plan.allocatedTotal, 1150000);
  assert.equal(plan.titipanAmount, 850000);
  assert.equal(plan.titipanCategoryId, 'cat-spp');
  assert.equal(plan.allocations.length, 5);
  assert.equal(plan.allocations[0].periodMonth, '2026-11');
  assert.equal(plan.allocations[0].amount, 250000);
  assert.equal(plan.allocations[1].amount, 150000);
  // invoice lunas dilewati
  assert.equal(plan.allocations.some((a) => a.invoiceId === 'inv-lunas'), false);

  // Sisa persis habis -> titipan 0
  const exact = planMultiPayment({
    invoices,
    cadetId: 'cadet-01',
    categoryIds: ['cat-spp'],
    totalAmount: 900000,
  });
  assert.equal(exact.titipanAmount, 0);
  assert.equal(exact.valid, true);

  // Hanya titipan (tidak ada tunggakan untuk kategori terpilih)
  const onlyTitipan = planMultiPayment({
    invoices,
    cadetId: 'cadet-01',
    categoryIds: ['cat-osis'],
    totalAmount: 500000,
  });
  assert.equal(onlyTitipan.valid, true);
  assert.equal(onlyTitipan.allocations.length, 0);
  assert.equal(onlyTitipan.titipanAmount, 500000);
  assert.equal(onlyTitipan.titipanCategoryId, 'cat-osis');

  // Invalid inputs
  assert.equal(planMultiPayment({ invoices, cadetId: 'cadet-01', categoryIds: [], totalAmount: 1000 }).valid, false);
  assert.equal(planMultiPayment({ invoices, cadetId: 'cadet-01', categoryIds: ['cat-spp'], totalAmount: 0 }).valid, false);
});

test('titipanForInvoice + statusAfterTitipan: saldo titipan dipakai untuk invoice baru', () => {
  const base = { totalAmount: 250000, paidAmount: 0 };
  assert.equal(titipanForInvoice(500000, base), 250000);
  assert.equal(titipanForInvoice(100000, base), 100000);
  assert.equal(titipanForInvoice(-500, base), 0);
  assert.equal(titipanForInvoice(0, base), 0);

  assert.equal(statusAfterTitipan(base, 250000), 'lunas');
  assert.equal(statusAfterTitipan(base, 100000), 'cicilan');
  assert.equal(statusAfterTitipan(base, 0), 'belum_bayar');
});

test('validateTitipanRefund: refund tidak melebihi saldo, tidak boleh negatif/ nol', () => {
  assert.deepEqual(validateTitipanRefund(850000, 850000), { valid: true });
  assert.deepEqual(validateTitipanRefund(850000, 1), { valid: true });
  assert.equal(validateTitipanRefund(850000, 850001).valid, false);
  assert.equal(validateTitipanRefund(850000, 0).valid, false);
  assert.equal(validateTitipanRefund(850000, -1000).valid, false);
  assert.equal(validateTitipanRefund(0, 1).valid, false);
});

test('effectiveMajorNames: registry ∪ default ∪ major terpakai kelas/taruna (grandfathered)', () => {
  const names = effectiveMajorNames(
    [{ name: 'Kompetensi Baru' }],
    [{ major: 'Teknika Kapal Niaga' }, { major: 'Kompetensi Lama' }],
    [{ major: 'Kompetensi Lama' }]
  );
  assert.ok(names.includes('Kompetensi Baru')); // terdaftar, belum dipakai kelas mana pun
  assert.ok(names.includes('Teknika Kapal Niaga')); // terpakai kelas → sah meski registry terisi
  assert.ok(names.includes('Kompetensi Lama')); // legacy terpakai, tetap sah
  assert.equal(names.includes('Agribisnis Perikanan'), false); // bawaan tak terpakai gugur begitu registry terisi
  assert.equal(new Set(names).size, names.length); // tanpa duplikat
  assert.equal(isKnownMajor('Kompetensi Baru', [{ name: 'Kompetensi Baru' }], [], []), true);
  assert.equal(isKnownMajor('Belum Terdaftar', [], [], []), false);
  assert.equal(isKnownMajor('  Kompetensi Baru  ', [{ name: 'Kompetensi Baru' }], [], []), true);
  // Registry masih kosong (produksi belum seed/tambah): semua bawaan tampil sebagai saran.
  const defaultsOnly = effectiveMajorNames([], [], []);
  assert.ok(defaultsOnly.includes('Nautika Kapal Niaga'));
  assert.ok(defaultsOnly.includes('Teknika Kapal Niaga'));
  assert.ok(defaultsOnly.includes('Agribisnis Perikanan'));
  assert.equal(isKnownMajor('Nautika Kapal Niaga', [], [], []), true);
});

test('chunkArray: memecah daftar jadi potongan <= ukuran, sisa di potongan terakhir', () => {
  assert.deepEqual(chunkArray([], 450), []);
  assert.deepEqual(chunkArray([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(chunkArray([1, 2], 450), [[1, 2]]);
  assert.deepEqual(chunkArray(['a', 'b'], 0), [['a'], ['b']]);
});

test('isValidNisn: tepat 10 digit angka (format Dapodik)', () => {
  assert.equal(isValidNisn('1234567890'), true);
  assert.equal(isValidNisn(' 1234567890 '), true);
  assert.equal(isValidNisn('123456789'), false);
  assert.equal(isValidNisn('12345678901'), false);
  assert.equal(isValidNisn('12345.67890'), false);
  assert.equal(isValidNisn('123456789a'), false);
  assert.equal(isValidNisn(''), false);
});
