import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyInstallmentPayment,
  buildAcademicYearTrend,
  buildAnnualFeeInvoiceDrafts,
  buildDeadlineCalendarItems,
  buildGeneralLedger,
  buildWhatsAppBillingMessage,
  buildWhatsAppReceiptMessage,
  calculateAdvanceSettlement,
  canPerformAction,
  canVerifyBankTransfer,
  classifyArrearsAging,
  computeAcademicYearReport,
  computeArrearsAgingSummary,
  computeFundBalances,
  computeMonthlyRecap,
  computeWeeklyBankReconciliation,
  emailToInviteId,
  evaluateCadetClearance,
  formatAcademicYearPeriod,
  formatCategorySchedule,
  formatIDR,
  formatInvoicePeriodLabel,
  getAcademicYearLabel,
  getAcademicYearRange,
  getCategoryBillingCycle,
  getInvoiceNetAmount,
  getInvoiceRemaining,
  getRoutineDueReminders,
  getStampDutyLabel,
  listAvailableAcademicYears,
  normalizeWhatsAppPhone,
  parseBankStatementCsv,
  requiresStampDuty,
  suggestFundSourceForCategory,
  validateTransactionProof,
} from './financeRules';
import { computeIntegrityHash, decryptSensitiveField, encryptSensitiveField } from './crypto';
import {
  STANDARD_CADET_FEE_PRESETS,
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
  nis: '2024.0101',
  fullName: 'Yohanes Bili',
  className: 'XI NKN-A',
  major: 'Nautika Kapal Niaga',
  guardianName: 'Bpk. Markus Bili',
  guardianPhoneEnc: '081234567890',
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
  assert.equal(formatIDR(450000), 'Rp 450.000');
  assert.equal(formatIDR(12500000), 'Rp 12.500.000');
  assert.equal(formatIDR(-250000), '-Rp 250.000');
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
  assert.equal(canPerformAction('admin', 'manage_categories'), true);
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
  assert.equal(canPerformAction('bendahara', 'manage_categories'), false);

  // Staf & Auditor
  assert.equal(canPerformAction('staf', 'record_installment'), true);
  assert.equal(canPerformAction('staf', 'record_cashflow'), false);
  assert.equal(canPerformAction('auditor', 'record_installment'), false);
  assert.equal(canPerformAction('auditor', 'export_pdf'), true);
});

test('emailToInviteId produces valid deterministic Firestore document IDs', () => {
  const id = emailToInviteId(' Bendahara.Baru+1@SMKMaritimKupang.sch.id ');
  assert.equal(id, 'inv_bendahara_baru_1_smkmaritimkupang_sch_id');
  assert.match(id, /^[a-zA-Z0-9_-]+$/);
});

test('AES-GCM encryption round-trip and SHA-256 integrity hash work deterministically', async () => {
  const secret = '081238990011';
  const encrypted = await encryptSensitiveField(secret);
  assert.ok(encrypted.startsWith('enc:v1:'));
  assert.notEqual(encrypted, secret);
  const decrypted = await decryptSensitiveField(encrypted);
  assert.equal(decrypted, secret);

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
  assert.match(getStampDutyLabel(5_500_000), /Meterai Rp 10\.000/);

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
  assert.match(bigReceipt.message, /Wajib Meterai Rp 10\.000/);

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

  // RBAC check for manage_opening_balance
  assert.equal(canPerformAction('admin', 'manage_opening_balance'), true);
  assert.equal(canPerformAction('bendahara', 'manage_opening_balance'), true);
  assert.equal(canPerformAction('staf', 'manage_opening_balance'), false);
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
    { ...baseCadet, id: 'cadet-2', nis: '2024.0102', fullName: 'Maria Lopo', status: 'aktif' },
    { ...baseCadet, id: 'cadet-3', nis: '2023.0055', fullName: 'Rizal Neno', status: 'lulus' },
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



