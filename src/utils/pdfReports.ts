import type { jsPDF as JsPdfClass } from 'jspdf';

type JsPdfDocument = InstanceType<typeof JsPdfClass>;
type AutoTableFn = typeof import('jspdf-autotable').default;

let pdfLibPromise: Promise<{ jsPDF: typeof JsPdfClass; autoTable: AutoTableFn }> | null = null;

/**
 * M-4 — jspdf dan jspdf-autotable dimuat hanya saat pengguna benar-benar
 * mencetak. Hasilnya di-cache supaya cetak berikutnya tidak mengunduh ulang.
 */
async function loadPdfLibs() {
  if (!pdfLibPromise) {
    pdfLibPromise = Promise.all([import('jspdf'), import('jspdf-autotable')])
      .then(([jspdf, autotable]) => ({
        jsPDF: jspdf.jsPDF,
        autoTable: autotable.default,
      }))
      .catch((err) => {
        // Kegagalan jaringan bersifat sementara; jangan simpan cache negatif.
        pdfLibPromise = null;
        throw err;
      });
  }
  return pdfLibPromise;
}
import {
  AcademicYearReport,
  AuditLog,
  BankStatementMutation,
  Cadet,
  CadetClearance,
  Cashflow,
  FUND_KIND_LABELS,
  FundBalanceSummary,
  GeneralLedgerResult,
  Invoice,
  MonthlyClosing,
  SCHOOL_ADDRESS,
  SCHOOL_NAME,
  STAMP_DUTY_AMOUNT_IDR,
  WeeklyBankReconciliationSummary,
} from '../types/finance';
import {
  classifyArrearsAging,
  computeArrearsAgingSummary,
  formatAcademicYearPeriod,
  formatDateID,
  formatIDR,
  formatMonthLabel,
  formatTimeID,
  getInvoiceDiscount,
  getInvoiceNetAmount,
  getInvoiceRemaining,
  getTodayISO,
  MonthlyRecap,
  requiresStampDuty,
} from './financeRules';
import { buildAuditAnchor } from '../services/integrity';

function renderLetterhead(doc: JsPdfDocument, title: string, subtitle: string): number {
  const pageWidth = doc.internal.pageSize.getWidth();

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(11, 31, 58);
  doc.text(SCHOOL_NAME.toUpperCase(), pageWidth / 2, 16, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(SCHOOL_ADDRESS, pageWidth / 2, 21.5, { align: 'center' });
  doc.text('Bidang Administrasi & Keuangan Sekolah · Sistem Informasi Keuangan (SiKeu Maritim)', pageWidth / 2, 26, {
    align: 'center',
  });

  doc.setDrawColor(11, 31, 58);
  doc.setLineWidth(0.7);
  doc.line(14, 29.5, pageWidth - 14, 29.5);
  doc.setLineWidth(0.2);
  doc.line(14, 30.8, pageWidth - 14, 30.8);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(15, 23, 42);
  doc.text(title, pageWidth / 2, 38, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text(subtitle, pageWidth / 2, 43.5, { align: 'center' });

  return 49;
}

function renderSignatureBlock(doc: JsPdfDocument, startY: number, signerName: string) {
  const pageHeight = doc.internal.pageSize.getHeight();
  const pageWidth = doc.internal.pageSize.getWidth();
  let y = startY + 12;
  if (y + 34 > pageHeight) {
    doc.addPage();
    y = 22;
  }

  const todayLabel = formatDateID(getTodayISO());
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(30, 41, 59);

  doc.text('Mengetahui,', 24, y);
  doc.text('Kepala SMK Maritim Nusantara Kupang', 24, y + 5);
  doc.line(24, y + 25, 86, y + 25);
  doc.setFont('helvetica', 'bold');
  doc.text('Capt. Hendra L. Ndoen, M.Mar', 24, y + 30);

  doc.setFont('helvetica', 'normal');
  doc.text(`Kupang, ${todayLabel}`, pageWidth - 82, y);
  doc.text('Bendahara Sekolah', pageWidth - 82, y + 5);
  doc.line(pageWidth - 82, y + 25, pageWidth - 20, y + 25);
  doc.setFont('helvetica', 'bold');
  doc.text(signerName || 'Bendahara Sekolah', pageWidth - 82, y + 30);
}

export async function exportCashflowRecapPDF(
  periodMonth: string,
  recap: MonthlyRecap,
  cashflows: Cashflow[],
  signerName: string,
  fundBalances: FundBalanceSummary[] = []
) {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const startY = renderLetterhead(
    doc,
    'LAPORAN REKAPITULASI ARUS KAS BULANAN',
    `Periode: ${formatMonthLabel(periodMonth)} · ${formatAcademicYearPeriod(periodMonth)} · Dicetak: ${formatDateID(getTodayISO())}`
  );

  autoTable(doc, {
    startY,
    theme: 'grid',
    headStyles: { fillColor: [11, 31, 58], textColor: 255, fontSize: 9 },
    bodyStyles: { fontSize: 9 },
    head: [['Ringkasan Arus Kas', 'Nominal']],
    body: [
      ['Total Pemasukan Bulan Ini', formatIDR(recap.monthIncome)],
      ['Total Pengeluaran Bulan Ini', formatIDR(recap.monthExpense)],
      ['Surplus / (Defisit) Bulan Ini', formatIDR(recap.monthNet)],
      ['Saldo Total s.d. Akhir Periode', formatIDR(recap.cumulativeBalance)],
    ],
    columnStyles: { 1: { halign: 'right', fontStyle: 'bold' } },
  });

  if (fundBalances.length > 0) {
    const fundStartY =
      ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 85) + 6;
    const totalFundBalance = fundBalances.reduce((sum, f) => sum + f.currentBalance, 0);

    autoTable(doc, {
      startY: fundStartY,
      theme: 'grid',
      headStyles: { fillColor: [15, 61, 115], textColor: 255, fontSize: 8.5 },
      bodyStyles: { fontSize: 8 },
      footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 8.5 },
      head: [
        [
          'Sumber Dana / Kantong Kas',
          'Jenis & Rekening',
          'Saldo Awal',
          'Masuk (Bln Ini)',
          'Keluar (Bln Ini)',
          'Saldo Akhir',
        ],
      ],
      body: fundBalances.map((f) => [
        f.fundName,
        `${FUND_KIND_LABELS[f.kind]}${f.accountInfo ? ` · ${f.accountInfo}` : ''}`,
        formatIDR(f.openingBalance),
        formatIDR(f.monthIncome),
        formatIDR(f.monthExpense),
        formatIDR(f.currentBalance),
      ]),
      foot: [
        [
          'TOTAL SALDO SELURUH SUMBER DANA',
          '',
          '',
          formatIDR(recap.monthIncome),
          formatIDR(recap.monthExpense),
          formatIDR(totalFundBalance),
        ],
      ],
      columnStyles: {
        2: { halign: 'right' },
        3: { halign: 'right' },
        4: { halign: 'right' },
        5: { halign: 'right', fontStyle: 'bold' },
      },
    });
  }

  const monthRows = cashflows
    .filter((tx) => tx.periodMonth === periodMonth)
    .sort((a, b) => a.date.localeCompare(b.date));

  const tableStartY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 85) + 7;

  autoTable(doc, {
    startY: tableStartY,
    theme: 'striped',
    headStyles: { fillColor: [11, 31, 58], textColor: 255, fontSize: 8 },
    bodyStyles: { fontSize: 7.5 },
    head: [['Tanggal', 'No. Ref', 'Sumber Dana', 'Kategori & Uraian', 'Metode', 'Pemasukan', 'Pengeluaran']],
    body:
      monthRows.length > 0
        ? monthRows.map((tx) => [
            formatDateID(tx.date),
            tx.referenceNo,
            tx.fundSourceName || 'Kas Umum',
            `${tx.categoryName}\n${tx.description}${tx.proofStatus === 'tanpa_bukti' ? `\n[TANPA BUKTI SPJ: ${tx.proofReason || 'Belum dilampirkan'}]` : ''}`,
            tx.paymentMethod.toUpperCase(),
            tx.type === 'pemasukan' ? formatIDR(tx.amount) : '-',
            tx.type === 'pengeluaran' ? formatIDR(tx.amount) : '-',
          ])
        : [['-', '-', '-', 'Belum ada transaksi pada periode ini', '-', '-', '-']],
    columnStyles: {
      5: { halign: 'right' },
      6: { halign: 'right' },
    },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 150;
  renderSignatureBlock(doc, finalY, signerName);
  doc.save(`Rekap_Arus_Kas_${periodMonth}_SMK_Maritim_Kupang.pdf`);
}

export async function exportBudgetReportPDF(
  periodMonth: string,
  recap: MonthlyRecap,
  signerName: string
) {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const startY = renderLetterhead(
    doc,
    'LAPORAN REALISASI ANGGARAN SEKOLAH',
    `Periode: ${formatMonthLabel(periodMonth)} · ${formatAcademicYearPeriod(periodMonth)} · Dicetak: ${formatDateID(getTodayISO())}`
  );

  autoTable(doc, {
    startY,
    theme: 'striped',
    headStyles: { fillColor: [11, 31, 58], textColor: 255, fontSize: 8.5 },
    bodyStyles: { fontSize: 8.5 },
    head: [['Kategori', 'Jenis', 'Pagu Anggaran', 'Realisasi', 'Selisih', 'Serapan', 'Status']],
    body:
      recap.budgetRows.length > 0
        ? recap.budgetRows.map((row) => [
            row.categoryName,
            row.type === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran',
            formatIDR(row.allocatedAmount),
            formatIDR(row.realizedAmount),
            formatIDR(row.varianceAmount),
            `${row.absorptionPercent}%`,
            row.statusLabel,
          ])
        : [['Belum ada alokasi anggaran untuk periode ini', '-', '-', '-', '-', '-', '-']],
    columnStyles: {
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right' },
    },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 130;
  renderSignatureBlock(doc, finalY, signerName);
  doc.save(`Laporan_Anggaran_${periodMonth}_SMK_Maritim_Kupang.pdf`);
}

export async function exportArrearsReportPDF(
  cadets: Cadet[],
  invoices: Invoice[],
  clearances: Map<string, CadetClearance>,
  signerName: string
) {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const today = getTodayISO();
  const startY = renderLetterhead(
    doc,
    'LAPORAN UMUR TUNGGAKAN & STATUS KELAYAKAN AKADEMIK TARUNA',
    `Syarat Wajib Ujian Semester, PKL di Kapal, dan Pindah Sekolah · Per ${formatDateID(today)}`
  );

  const aging = computeArrearsAgingSummary(invoices, today);

  autoTable(doc, {
    startY,
    theme: 'grid',
    headStyles: { fillColor: [15, 61, 115], textColor: 255, fontSize: 8.5 },
    bodyStyles: { fontSize: 8.5 },
    head: [['Umur Tunggakan 1 Bulan (1–30 hr)', 'Umur Tunggakan 2–3 Bulan (31–90 hr)', 'Umur Tunggakan > 3 Bulan (> 90 hr)', 'Total Tunggakan Jatuh Tempo']],
    body: [[
      `${aging.bucket1Count} tagihan · ${formatIDR(aging.bucket1Amount)}`,
      `${aging.bucket2to3Count} tagihan · ${formatIDR(aging.bucket2to3Amount)}`,
      `${aging.bucketOver3Count} tagihan · ${formatIDR(aging.bucketOver3Amount)}`,
      `${aging.totalOverdueCount} tagihan · ${formatIDR(aging.totalOverdueAmount)}`,
    ]],
  });

  const rows = cadets
    .map((cadet) => {
      const cl = clearances.get(cadet.id);
      const cadetInv = invoices.filter((i) => i.cadetId === cadet.id && getInvoiceRemaining(i) > 0);
      const details =
        cadetInv
          .map((i) => {
            const ag = classifyArrearsAging(i, today);
            return `${i.categoryName} (${i.periodMonth} · ${ag.label})`;
          })
          .join('; ') || 'Lunas';
      return {
        nisn: cadet.nisn,
        name: cadet.fullName,
        className: cadet.className,
        guardian: cadet.guardianName,
        details,
        discount: cl?.totalDiscount ?? 0,
        arrears: cl?.totalArrears ?? 0,
        status: cl?.statusLabel ?? 'Memenuhi Syarat',
      };
    })
    .sort((a, b) => b.arrears - a.arrears);

  const tableStartY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 72) + 5;

  autoTable(doc, {
    startY: tableStartY,
    theme: 'striped',
    headStyles: { fillColor: [11, 31, 58], textColor: 255, fontSize: 8 },
    bodyStyles: { fontSize: 7.5 },
    head: [
      [
        'NISN',
        'Nama Taruna',
        'Kelas',
        'Wali Murid',
        'Rincian & Umur Tunggakan',
        'Keringanan',
        'Total Tunggakan',
        'Kelayakan Ujian / PKL / Pindah',
      ],
    ],
    body: rows.map((r) => [
      r.nisn,
      r.name,
      r.className,
      r.guardian,
      r.details,
      r.discount > 0 ? formatIDR(r.discount) : '-',
      formatIDR(r.arrears),
      r.status,
    ]),
    columnStyles: {
      5: { halign: 'right' },
      6: { halign: 'right', fontStyle: 'bold' },
    },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 140;
  renderSignatureBlock(doc, finalY, signerName);
  doc.save(`Laporan_Tunggakan_Taruna_${today}_SMK_Maritim_Kupang.pdf`);
}

export async function exportPaymentReceiptPDF(params: {
  invoice: Invoice;
  cadet?: Cadet;
  paymentAmount: number;
  referenceNo: string;
  paymentMethod: string;
  receiverName: string;
}) {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const { invoice, cadet, paymentAmount, referenceNo, paymentMethod, receiverName } = params;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a5' });
  const startY = renderLetterhead(
    doc,
    'KWITANSI PEMBAYARAN IURAN TARUNA',
    `No. Bukti: ${referenceNo} · Tanggal: ${formatDateID(getTodayISO())}`
  );

  const disc = getInvoiceDiscount(invoice);
  const net = getInvoiceNetAmount(invoice);
  const remaining = getInvoiceRemaining(invoice);

  const bodyRows: string[][] = [
    ['Nama Taruna / NISN', `${invoice.cadetName} (${invoice.cadetNis})`],
    ['Kelas / Jurusan', `${invoice.className}${cadet ? ` · ${cadet.major}` : ''}`],
    ['Nama Wali Murid', cadet?.guardianName ?? '-'],
    ['Jenis Iuran & Periode', `${invoice.categoryName} (${formatMonthLabel(invoice.periodMonth)})`],
    ['Tagihan Pokok', formatIDR(invoice.totalAmount)],
  ];

  if (disc > 0) {
    bodyRows.push([
      'Beasiswa / Keringanan',
      `-${formatIDR(disc)}${invoice.discountReason ? ` (${invoice.discountReason})` : ''}`,
    ]);
    bodyRows.push(['Tagihan Bersih', formatIDR(net)]);
  }

  const stampDutyRequired = requiresStampDuty(paymentAmount);

  bodyRows.push(
    ['Nominal Dibayar Saat Ini', formatIDR(paymentAmount)],
    ['Total Terbayar (Akumulasi)', formatIDR(invoice.paidAmount)],
    ['Sisa Tagihan', formatIDR(remaining)],
    ['Status & Metode', `${invoice.status === 'lunas' ? 'LUNAS' : 'CICILAN'} · ${paymentMethod.toUpperCase()}`]
  );

  if (stampDutyRequired) {
    bodyRows.push([
      'Bea Meterai (UU No. 10/2020)',
      `Wajib Meterai ${formatIDR(STAMP_DUTY_AMOUNT_IDR)} (nilai penerimaan > Rp 5.000.000)`,
    ]);
  }

  autoTable(doc, {
    startY,
    theme: 'grid',
    headStyles: { fillColor: [11, 31, 58], textColor: 255, fontSize: 8.5 },
    bodyStyles: { fontSize: 8.5 },
    head: [['Keterangan', 'Rincian']],
    body: bodyRows,
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 120;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  let sigY = finalY + 8;
  if (sigY + 34 > pageHeight) {
    doc.addPage();
    sigY = 20;
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  const noteText = stampDutyRequired
    ? 'Catatan: Simpan kwitansi bermaterai ini sebagai bukti sah pembayaran administrasi sekolah (UU No. 10 Tahun 2020 tentang Bea Meterai).'
    : 'Catatan: Simpan kwitansi ini sebagai bukti sah pembayaran administrasi sekolah.';
  doc.text(doc.splitTextToSize(noteText, pageWidth - 28), 14, sigY);

  const boxTop = sigY + 10;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(30, 41, 59);
  doc.text(`Kupang, ${formatDateID(getTodayISO())}`, pageWidth - 62, boxTop);
  doc.text('Bendahara Sekolah,', pageWidth - 62, boxTop + 4.5);

  if (stampDutyRequired) {
    // Official dashed Meterai Rp 10.000 placement box per UU No. 10/2020
    const boxX = pageWidth - 62;
    const boxY = boxTop + 7;
    doc.setDrawColor(180, 83, 9);
    doc.setLineDashPattern([1.5, 1.5], 0);
    doc.rect(boxX, boxY, 34, 15);
    doc.setLineDashPattern([], 0);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(180, 83, 9);
    doc.text('METERAI TEMPEL', boxX + 17, boxY + 5.5, { align: 'center' });
    doc.setFontSize(8);
    doc.text('Rp 10.000', boxX + 17, boxY + 10, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6);
    doc.text('UU No. 10/2020', boxX + 17, boxY + 13.5, { align: 'center' });

    doc.setDrawColor(30, 41, 59);
    doc.line(boxX, boxY + 19, pageWidth - 14, boxY + 19);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    doc.text(receiverName, boxX, boxY + 23.5);
  } else {
    doc.setDrawColor(30, 41, 59);
    doc.line(pageWidth - 62, boxTop + 20, pageWidth - 14, boxTop + 20);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    doc.text(receiverName, pageWidth - 62, boxTop + 24.5);
  }

  doc.save(`Kwitansi_${referenceNo}_${invoice.cadetNis}.pdf`);
}

export async function exportGeneralLedgerPDF(
  title: string,
  subtitleDetail: string,
  ledger: GeneralLedgerResult,
  signerName: string
) {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const startY = renderLetterhead(
    doc,
    title.toUpperCase(),
    `Periode: ${formatMonthLabel(ledger.periodMonth)} · ${formatAcademicYearPeriod(ledger.periodMonth)} · ${subtitleDetail}`
  );

  autoTable(doc, {
    startY,
    theme: 'grid',
    headStyles: { fillColor: [11, 31, 58], textColor: 255, fontSize: 8 },
    bodyStyles: { fontSize: 7.5 },
    footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 8 },
    head: [
      [
        'Tanggal',
        'No. Bukti',
        'Sumber Dana',
        'Uraian Transaksi / Koreksi',
        'Penerimaan (Debit)',
        'Pengeluaran (Kredit)',
        'Saldo Berjalan',
      ],
    ],
    body: [
      [
        '-',
        'SALDO-AWAL',
        '-',
        `Saldo Awal Periode ${formatMonthLabel(ledger.periodMonth)}`,
        '-',
        '-',
        formatIDR(ledger.openingBalance),
      ],
      ...ledger.rows.map((r) => [
        formatDateID(r.tx.date),
        r.tx.referenceNo,
        r.tx.fundSourceName || 'Kas Umum',
        `${r.tx.categoryName} — ${r.tx.description}${r.tx.correctionReason ? ` [Koreksi: ${r.tx.correctionReason}]` : ''}${r.tx.proofStatus === 'tanpa_bukti' ? ' [TANPA BUKTI SPJ]' : ''}`,
        r.debit > 0 ? formatIDR(r.debit) : '-',
        r.credit > 0 ? formatIDR(r.credit) : '-',
        formatIDR(r.runningBalance),
      ]),
    ],
    foot: [
      [
        '',
        '',
        '',
        `JUMLAH MUTASI & SALDO AKHIR (${formatMonthLabel(ledger.periodMonth)})`,
        formatIDR(ledger.totalIncome),
        formatIDR(ledger.totalExpense),
        formatIDR(ledger.closingBalance),
      ],
    ],
    columnStyles: {
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right', fontStyle: 'bold' },
    },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 140;
  renderSignatureBlock(doc, finalY, signerName);
  const safeName = title.replace(/[^a-zA-Z0-9]+/g, '_');
  doc.save(`${safeName}_${ledger.periodMonth}_SMK_Maritim_Kupang.pdf`);
}

export async function exportCashInspectionMinutesPDF(
  closing: MonthlyClosing,
  fundBalances: FundBalanceSummary[],
  signerName: string
) {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const startY = renderLetterhead(
    doc,
    'BERITA ACARA PEMERIKSAAN KAS & REKONSILIASI BANK',
    `Periode: ${formatMonthLabel(closing.periodMonth)} · ${formatAcademicYearPeriod(closing.periodMonth)} · Tgl Pemeriksaan: ${formatDateID(closing.closingDate)}`
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  const intro = doc.splitTextToSize(
    `Pada hari ini, tanggal ${formatDateID(closing.closingDate)}, bertempat di ${SCHOOL_NAME}, telah dilaksanakan pemeriksaan fisik kas brankas bendahara dan pencocokan saldo Buku Pembantu Bank terhadap Rekening Koran resmi bank untuk periode ${formatMonthLabel(closing.periodMonth)}, dengan hasil sebagai berikut:`,
    180
  );
  doc.text(intro, 14, startY + 2);

  autoTable(doc, {
    startY: startY + 18,
    theme: 'grid',
    headStyles: { fillColor: [11, 31, 58], textColor: 255, fontSize: 8.5 },
    bodyStyles: { fontSize: 8.5 },
    head: [['Pos Pemeriksaan Kas & Bank', 'Saldo Menurut Buku', 'Saldo Fisik / Rek. Koran', 'Selisih']],
    body: [
      [
        '1. Kas Tunai (Brankas Bendahara)',
        formatIDR(closing.bookCashBalance),
        formatIDR(closing.physicalCashCount),
        formatIDR(closing.cashVariance),
      ],
      [
        '2. Rekening Bank (Buku Pembantu Bank vs Rek. Koran)',
        formatIDR(closing.bookBankBalance),
        formatIDR(closing.bankStatementBalance),
        formatIDR(closing.bankVariance),
      ],
      [
        'TOTAL KAS TUNAI + REKENING BANK',
        formatIDR(closing.bookCashBalance + closing.bookBankBalance),
        formatIDR(closing.physicalCashCount + closing.bankStatementBalance),
        formatIDR(closing.cashVariance + closing.bankVariance),
      ],
    ],
    columnStyles: {
      1: { halign: 'right' },
      2: { halign: 'right' },
      3: { halign: 'right', fontStyle: 'bold' },
    },
  });

  const afterMainY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 110) + 6;

  if (fundBalances.length > 0) {
    autoTable(doc, {
      startY: afterMainY,
      theme: 'striped',
      headStyles: { fillColor: [15, 61, 115], textColor: 255, fontSize: 8 },
      bodyStyles: { fontSize: 8 },
      head: [['Rincian Saldo per Sumber Dana / Kantong Kas', 'Jenis', 'Rekening / Lokasi', 'Saldo Akhir Buku']],
      body: fundBalances.map((f) => [
        f.fundName,
        FUND_KIND_LABELS[f.kind],
        f.accountInfo || '-',
        formatIDR(f.currentBalance),
      ]),
      columnStyles: { 3: { halign: 'right', fontStyle: 'bold' } },
    });
  }

  const afterFundY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 145) + 7;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text('Catatan & Penjelasan Selisih / Rekonsiliasi:', 14, afterFundY);
  doc.setFont('helvetica', 'normal');
  const noteLines = doc.splitTextToSize(
    closing.varianceNotes || 'Tidak terdapat selisih antara saldo pembukuan dengan kas fisik maupun rekening koran bank.',
    180
  );
  doc.text(noteLines, 14, afterFundY + 5);

  const closingY = afterFundY + 5 + noteLines.length * 4.5 + 4;
  const closingText = doc.splitTextToSize(
    `Demikian Berita Acara Pemeriksaan Kas dan Rekonsiliasi Bank ini dibuat dengan sebenar-benarnya untuk dipergunakan sebagaimana mestinya. Status pembukuan periode ${formatMonthLabel(closing.periodMonth)}: ${closing.status === 'closed' ? 'DITUTUP RESMI (LOCKED)' : 'DRAFT'}.`,
    180
  );
  doc.text(closingText, 14, closingY);

  // Opsi 2: sidik isi + jangkar rantai dicetak pada dokumen bertanda tangan,
  // sehingga arsip kertas membawa bukti yang bisa diverifikasi ulang di aplikasi.
  const anchorY = closingY + 8;
  if (closing.contentDigest || closing.auditChainHeadId) {
    autoTable(doc, {
      startY: anchorY,
      theme: 'grid',
      headStyles: { fillColor: [15, 61, 115], textColor: 255, fontSize: 7.5 },
      bodyStyles: { fontSize: 7 },
      head: [['Jangkar Integritas Digital', 'Nilai']],
      body: [
        ['Sidik isi berita acara (SHA-256)', closing.contentDigest || '—'],
        ['Jangkar rantai audit (ID entri)', closing.auditChainHeadId || 'Akar rantai (belum ada entri audit sebelumnya)'],
        ['Hash entri jangkar', closing.auditChainHeadHash || '—'],
      ],
      columnStyles: {
        0: { cellWidth: 58, fontStyle: 'bold' },
        1: { cellWidth: 'auto', font: 'courier', fontSize: 6.5 },
      },
    });
  }
  const afterAnchorY =
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? anchorY) + 4;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  const integrityNote = doc.splitTextToSize(
    closing.contentDigest
      ? 'Bandingkan sidik di atas dengan nilai pada halaman Tutup Buku di aplikasi. Perbedaan berarti isi berita acara telah diubah setelah periode ditutup. Sidik adalah checksum SHA-256, bukan tanda tangan digital server.'
      : 'Berita acara ini dibuat sebelum jangkar integritas digital diterapkan, sehingga belum memiliki sidik isi.',
    180
  );
  doc.text(integrityNote, 14, afterAnchorY + 4);

  renderSignatureBlock(doc, afterAnchorY + 16, closing.treasurerName || signerName);
  doc.save(`Berita_Acara_Pemeriksaan_Kas_${closing.periodMonth}_SMK_Maritim_Kupang.pdf`);
}

export async function exportCadetPaymentCardPDF(
  cadet: Cadet,
  invoices: Invoice[],
  payments: Cashflow[],
  clearance: CadetClearance,
  signerName: string
) {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const today = getTodayISO();
  const startY = renderLetterhead(
    doc,
    'KARTU PEMBAYARAN IURAN TARUNA',
    `${formatAcademicYearPeriod(today.slice(0, 7))} · Dicetak: ${formatDateID(today)}`
  );

  autoTable(doc, {
    startY,
    theme: 'grid',
    bodyStyles: { fontSize: 8.5 },
    body: [
      ['Nama Taruna', cadet.fullName, 'NISN', cadet.nisn],
      ['Kelas', cadet.className, 'Jurusan', cadet.major],
      ['Orang Tua / Wali', cadet.guardianName, 'Status Kelayakan', clearance.statusLabel],
      ['Total Tagihan Bersih', formatIDR(clearance.totalBilled), 'Total Beasiswa/Keringanan', formatIDR(clearance.totalDiscount)],
      ['Total Sudah Dibayar', formatIDR(clearance.totalPaid), 'Sisa Tunggakan', formatIDR(clearance.totalArrears)],
    ],
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 38 },
      2: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 42 },
    },
  });

  const invStartY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 90) + 6;
  const sortedInvoices = [...invoices].sort((a, b) => a.periodMonth.localeCompare(b.periodMonth));

  autoTable(doc, {
    startY: invStartY,
    theme: 'striped',
    headStyles: { fillColor: [11, 31, 58], textColor: 255, fontSize: 8 },
    bodyStyles: { fontSize: 7.5 },
    head: [['Periode', 'Jenis Tagihan', 'Pokok', 'Keringanan', 'Tagihan Bersih', 'Terbayar', 'Sisa', 'Status / Umur']],
    body:
      sortedInvoices.length > 0
        ? sortedInvoices.map((inv) => {
            const disc = getInvoiceDiscount(inv);
            const net = getInvoiceNetAmount(inv);
            const rem = getInvoiceRemaining(inv);
            const ag = classifyArrearsAging(inv, today);
            return [
              formatMonthLabel(inv.periodMonth),
              inv.categoryName,
              formatIDR(inv.totalAmount),
              disc > 0 ? `-${formatIDR(disc)}` : '-',
              formatIDR(net),
              formatIDR(inv.paidAmount),
              formatIDR(rem),
              rem === 0 ? 'LUNAS' : ag.label,
            ];
          })
        : [['-', 'Belum ada tagihan', '-', '-', '-', '-', '-', '-']],
    columnStyles: {
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right', fontStyle: 'bold' },
    },
  });

  const payStartY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 140) + 6;
  const sortedPayments = [...payments].sort((a, b) => a.date.localeCompare(b.date));

  autoTable(doc, {
    startY: payStartY,
    theme: 'grid',
    headStyles: { fillColor: [15, 61, 115], textColor: 255, fontSize: 8 },
    bodyStyles: { fontSize: 7.5 },
    head: [['Tanggal Bayar', 'No. Kwitansi', 'Uraian Pembayaran', 'Metode', 'Nominal Diterima']],
    body:
      sortedPayments.length > 0
        ? sortedPayments.map((tx) => [
            formatDateID(tx.date),
            tx.referenceNo,
            tx.description,
            tx.paymentMethod.toUpperCase(),
            formatIDR(tx.amount),
          ])
        : [['-', '-', 'Belum ada riwayat transaksi pembayaran', '-', '-']],
    columnStyles: { 4: { halign: 'right', fontStyle: 'bold' } },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 190;
  renderSignatureBlock(doc, finalY, signerName);
  doc.save(`Kartu_Pembayaran_${cadet.nisn}_${cadet.fullName.replace(/\s+/g, '_')}.pdf`);
}

export async function exportClearanceCertificatePDF(
  cadet: Cadet,
  clearance: CadetClearance,
  purpose: 'Ujian Semester' | 'PKL di Kapal' | 'Pindah Sekolah',
  signerName: string
) {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const startY = renderLetterhead(
    doc,
    'SURAT KETERANGAN STATUS ADMINISTRASI KEUANGAN',
    `Keperluan: Syarat ${purpose} · Tanggal: ${formatDateID(getTodayISO())}`
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text(
    'Yang bertanda tangan di bawah ini, Bendahara SMK Maritim Nusantara Kupang menerangkan bahwa:',
    14,
    startY + 6
  );

  autoTable(doc, {
    startY: startY + 12,
    theme: 'plain',
    bodyStyles: { fontSize: 10, cellPadding: 2.5 },
    body: [
      ['Nama Taruna', `: ${cadet.fullName}`],
      ['NISN', `: ${cadet.nisn}`],
      ['Kelas / Kompetensi Keahlian', `: ${cadet.className} / ${cadet.major}`],
      ['Nama Orang Tua / Wali', `: ${cadet.guardianName}`],
      ['Total Tunggakan Aktif', `: ${formatIDR(clearance.totalArrears)}`],
      [
        'Status Kelayakan',
        `: ${clearance.canTakeExam ? 'BEBAS TUNGGAKAN — MEMENUHI SYARAT' : 'BELUM LUNAS — TERTAHAN'}`,
      ],
    ],
    columnStyles: { 0: { cellWidth: 55, fontStyle: 'bold' } },
  });

  const afterTable = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 110;
  const statement = clearance.canTakeExam
    ? `Berdasarkan pencatatan real-time Bagian Keuangan sekolah, taruna tersebut di atas telah melunasi seluruh kewajiban iuran dan DINYATAKAN MEMENUHI SYARAT administrasi keuangan untuk keperluan ${purpose}.`
    : `Berdasarkan pencatatan real-time Bagian Keuangan sekolah, taruna tersebut di atas masih memiliki tunggakan sebesar ${formatIDR(clearance.totalArrears)} sehingga BELUM MEMENUHI SYARAT untuk keperluan ${purpose} sampai seluruh tagihan dilunasi.`;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  const split = doc.splitTextToSize(statement, 180);
  doc.text(split, 14, afterTable + 8);

  renderSignatureBlock(doc, afterTable + 24, signerName);
  doc.save(`Surat_Kelayakan_${purpose.replace(/\s+/g, '_')}_${cadet.nisn}.pdf`);
}

/** Baris tabel buku bank laporan rekonsiliasi (murni, untuk diuji). */
export function buildBankBookRows(bookTxs: Cashflow[]): string[][] {
  return bookTxs.length > 0
    ? bookTxs.map((tx) => [
        formatDateID(tx.date),
        tx.referenceNo,
        `${tx.categoryName} — ${tx.description}`,
        tx.proofStatus === 'ada_bukti' ? 'Ada Bukti' : 'TANPA BUKTI',
        tx.bankReconciled ? `Cocok (${tx.bankStatementRef || 'Terverifikasi'})` : 'Belum Cocok',
        tx.type === 'pemasukan' ? formatIDR(tx.amount) : '-',
        tx.type === 'pengeluaran' ? formatIDR(tx.amount) : '-',
      ])
    : [['-', '-', 'Tidak ada mutasi buku bank pada periode ini', '-', '-', '-', '-']];
}

/** Baris tabel rekening koran laporan rekonsiliasi (murni, untuk diuji). */
export function buildBankStatementRows(statements: BankStatementMutation[]): string[][] {
  return statements.length > 0
    ? statements.map((st) => [
        formatDateID(st.date),
        st.statementRef,
        st.fundSourceName,
        st.description,
        st.matchedCashflowId ? 'Sudah Cocok Buku' : 'Belum Tercatat di Buku',
        `${st.type === 'pemasukan' ? '+' : '-'}${formatIDR(st.amount)}`,
      ])
    : [['-', '-', '-', 'Belum ada baris mutasi rekening koran diinput', '-', '-']];
}

export async function exportWeeklyBankReconciliationPDF(
  periodMonth: string,
  bankLabel: string,
  summary: WeeklyBankReconciliationSummary,
  bookTxs: Cashflow[],
  statements: BankStatementMutation[],
  signerName: string
) {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const startY = renderLetterhead(
    doc,
    'LAPORAN REKONSILIASI MINGGUAN MUTASI BANK VS BUKU PEMBANTU BANK',
    `Periode: ${formatMonthLabel(periodMonth)} · ${formatAcademicYearPeriod(periodMonth)} · Rekening: ${bankLabel}`
  );

  autoTable(doc, {
    startY,
    theme: 'grid',
    headStyles: { fillColor: [11, 31, 58], textColor: 255, fontSize: 8.5 },
    bodyStyles: { fontSize: 8.5 },
    head: [
      [
        'Mutasi Buku Bank',
        'Sudah Cocok Rek. Koran',
        'Transfer Tanpa Bukti',
        'Mutasi Rek. Koran',
        'Rek. Koran Belum Cocok',
        'Selisih Mutasi Bersih',
      ],
    ],
    body: [
      [
        `${summary.totalBookCount} trx · ${formatIDR(summary.totalBookNet)}`,
        `${summary.reconciledBookCount} dari ${summary.totalBookCount} trx`,
        `${summary.transferMissingProofCount} trx`,
        `${summary.totalStatementCount} baris · ${formatIDR(summary.totalStatementNet)}`,
        `${summary.unmatchedStatementCount} baris · ${formatIDR(summary.unmatchedStatementNet)}`,
        formatIDR(summary.netDifference),
      ],
    ],
  });

  const bookY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 72) + 6;
  autoTable(doc, {
    startY: bookY,
    theme: 'striped',
    headStyles: { fillColor: [15, 61, 115], textColor: 255, fontSize: 8 },
    bodyStyles: { fontSize: 7.5 },
    head: [['Tanggal', 'No. Bukti', 'Uraian Buku Bank', 'Bukti Transfer', 'Status Rekonsiliasi', 'Masuk', 'Keluar']],
    body: buildBankBookRows(bookTxs),
    columnStyles: {
      5: { halign: 'right' },
      6: { halign: 'right' },
    },
  });

  const stmtY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 120) + 6;
  autoTable(doc, {
    startY: stmtY,
    theme: 'grid',
    headStyles: { fillColor: [11, 31, 58], textColor: 255, fontSize: 8 },
    bodyStyles: { fontSize: 7.5 },
    head: [['Tanggal Rek. Koran', 'No. Ref Bank', 'Rekening', 'Uraian Rekening Koran', 'Status Pencocokan', 'Nominal']],
    body: buildBankStatementRows(statements),
    columnStyles: {
      5: { halign: 'right', fontStyle: 'bold' },
    },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 160;
  renderSignatureBlock(doc, finalY, signerName);
  doc.save(`Rekonsiliasi_Mingguan_Bank_${periodMonth}_SMK_Maritim_Kupang.pdf`);
}

export async function exportAuditChainAnchorPDF(params: {
  logs: AuditLog[];
  chainStatus: string;
  chainDetail: string;
  windowTruncated: boolean;
  signerName: string;
}) {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const anchor = buildAuditAnchor(params.logs);
  const generatedAt = new Date().toISOString();
  const startY = renderLetterhead(
    doc,
    'BUKTI RANTAI AUDIT',
    `Dicetak ${formatDateID(generatedAt)} ${formatTimeID(generatedAt)} · jangkar eksternal`
  );

  autoTable(doc, {
    startY,
    theme: 'grid',
    headStyles: { fillColor: [11, 31, 58], textColor: 255, fontSize: 8 },
    bodyStyles: { fontSize: 8 },
    head: [['Ringkasan', 'Nilai']],
    body: [
      ['Jumlah entri audit dimuat', String(anchor.entryCount)],
      ['Entri dengan hash terverifikasi', String(anchor.verifiableCount)],
      ['Status rantai', params.chainStatus.replace('_', ' ')],
      ['Keterangan rantai', params.chainDetail],
      ['Kepala rantai (ID)', anchor.headId || '—'],
      [
        'Waktu entri kepala',
        anchor.headCreatedAt
          ? `${formatDateID(anchor.headCreatedAt)} ${formatTimeID(anchor.headCreatedAt)}`
          : '—',
      ],
      ['Hash kepala (SHA-256)', anchor.headHash || '—'],
      [
        'Cakupan',
        params.windowTruncated
          ? 'Jendela 400 entri terbaru; entri lama di luar jendela tidak tercakup.'
          : 'Seluruh entri audit yang dimuat aplikasi.',
      ],
    ],
    columnStyles: {
      0: { cellWidth: 55, fontStyle: 'bold' },
      1: { cellWidth: 'auto' },
    },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 140;
  const note =
    'Simpan dokumen ini di luar SiKeu Maritim (cetak, tanda tangan, arsip sekolah/auditor). ' +
    'Saat audit berikutnya, bandingkan hash kepala di aplikasi dengan hash pada dokumen ini. ' +
    'Perbedaan berarti riwayat audit telah ditulis ulang. Dokumen ini adalah jangkar eksternal, ' +
    'bukan tanda tangan kriptografis server.';
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  const noteLines = doc.splitTextToSize(note, doc.internal.pageSize.getWidth() - 28);
  doc.text(noteLines, 14, finalY + 8);
  renderSignatureBlock(doc, finalY + 8 + noteLines.length * 4, params.signerName);
  doc.save(`Bukti_Rantai_Audit_${generatedAt.slice(0, 10)}.pdf`);
}

export async function exportAcademicYearReportPDF(
  report: AcademicYearReport,
  signerName: string
) {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const { range } = report;
  const startY = renderLetterhead(
    doc,
    `LAPORAN KEUANGAN TAHUN AJARAN ${range.label}`,
    `Periode Tahun Ajaran: 1 Juli ${range.startYear} – 30 Juni ${range.endYear} · Dicetak: ${formatDateID(getTodayISO())}`
  );

  // Summary block
  autoTable(doc, {
    startY,
    theme: 'grid',
    headStyles: { fillColor: [11, 31, 58], textColor: 255, fontSize: 9 },
    bodyStyles: { fontSize: 9 },
    head: [[`Ikhtisar Keuangan TA ${range.label} (Juli ${range.startYear} – Juni ${range.endYear})`, 'Nominal']],
    body: [
      [`Saldo Awal Tahun Ajaran (per 1 Juli ${range.startYear})`, formatIDR(report.openingBalance)],
      [`Total Pemasukan Tahun Ajaran (Jul ${range.startYear} – Jun ${range.endYear})`, formatIDR(report.totalIncome)],
      [`Total Pengeluaran Tahun Ajaran (Jul ${range.startYear} – Jun ${range.endYear})`, formatIDR(report.totalExpense)],
      ['Surplus / (Defisit) Tahun Ajaran', formatIDR(report.netMutation)],
      [`Saldo Akhir Tahun Ajaran (s.d. ${formatMonthLabel(report.asOfMonth)})`, formatIDR(report.closingBalance)],
    ],
    columnStyles: { 1: { halign: 'right', fontStyle: 'bold' } },
  });

  // Per-fund summary
  const fundStartY =
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 95) + 6;
  autoTable(doc, {
    startY: fundStartY,
    theme: 'grid',
    headStyles: { fillColor: [15, 61, 115], textColor: 255, fontSize: 8 },
    bodyStyles: { fontSize: 7.5 },
    footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 8 },
    head: [
      [
        'Sumber Dana / Kantong Kas',
        'Saldo Awal (1 Jul)',
        'Pemasukan TA',
        'Pengeluaran TA',
        'Saldo Akhir TA',
      ],
    ],
    body: report.fundRows.map((f) => [
      `${f.fundName}${f.accountInfo ? `\n${f.accountInfo}` : ''}`,
      formatIDR(f.openingBalanceAY),
      formatIDR(f.incomeAY),
      formatIDR(f.expenseAY),
      formatIDR(f.closingBalanceAY),
    ]),
    foot: [
      [
        'TOTAL SELURUH SUMBER DANA',
        formatIDR(report.openingBalance),
        formatIDR(report.totalIncome),
        formatIDR(report.totalExpense),
        formatIDR(report.closingBalance),
      ],
    ],
    columnStyles: {
      1: { halign: 'right' },
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right', fontStyle: 'bold' },
    },
  });

  // 12-month Jul..Jun breakdown
  const monthlyStartY =
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 145) + 6;
  autoTable(doc, {
    startY: monthlyStartY,
    theme: 'striped',
    headStyles: { fillColor: [11, 31, 58], textColor: 255, fontSize: 8 },
    bodyStyles: { fontSize: 7.5 },
    footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 8 },
    head: [['Bulan (Jul – Jun)', 'Jml Trx', 'Pemasukan', 'Pengeluaran', 'Surplus / (Defisit)', 'Saldo Berjalan']],
    body: [
      [
        `Saldo Awal (1 Jul ${range.startYear})`,
        '-',
        '-',
        '-',
        '-',
        formatIDR(report.openingBalance),
      ],
      ...report.monthRows.map((m) => [
        m.monthLabel,
        String(m.transactionCount),
        m.income > 0 ? formatIDR(m.income) : '-',
        m.expense > 0 ? formatIDR(m.expense) : '-',
        m.net !== 0 ? formatIDR(m.net) : '-',
        formatIDR(m.runningBalance),
      ]),
    ],
    foot: [
      [
        `TOTAL TA ${range.label}`,
        String(report.monthRows.reduce((s, m) => s + m.transactionCount, 0)),
        formatIDR(report.totalIncome),
        formatIDR(report.totalExpense),
        formatIDR(report.netMutation),
        formatIDR(report.closingBalance),
      ],
    ],
    columnStyles: {
      1: { halign: 'center' },
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right', fontStyle: 'bold' },
    },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 220;
  renderSignatureBlock(doc, finalY, signerName);
  doc.save(`Laporan_Tahun_Ajaran_${range.startYear}_${range.endYear}_SMK_Maritim_Kupang.pdf`);
}


