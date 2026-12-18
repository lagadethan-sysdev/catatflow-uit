import React, { useMemo, useState } from 'react';

import { useFinance } from '../context/FinanceContext';
import { Cashflow, Category, PaymentMethod, ProofStatus, TransactionType } from '../types/finance';
import {
  canVerifyBankTransfer,
  computeWeeklyBankReconciliation,
  getTodayISO,
  hasProofAttachment,
  isCadetFeeCategory,
  parseBankStatementCsv,
  suggestFundSourceForCategory,
  validateTransactionProof,
} from '../utils/financeRules';
import { compressProofImage } from '../utils/imageProof';














/** Kategori pemasukan yang boleh dicatat sebagai arus kas bebas (bukan iuran taruna). */
function isSelectableCategory(category: Category, type: TransactionType): boolean {
  return category.active && category.type === type && !(type === 'pemasukan' && isCadetFeeCategory(category.id));
}

/**
 * State & handler modal CashflowView: tambah transaksi, lampiran bukti,
 * mutasi bank (manual/CSV), dan koreksi/contra. Dipindah dari
 * CashflowView.tsx (refactor langkah 6: region modal); isi identik byte
 * dengan aslinya.
 */
type Props = Pick<
  ReturnType<typeof useFinance>,
  | 'addCashflow'
  | 'correctCashflow'
  | 'createContraCashflow'
  | 'updateTransactionProof'
  | 'addBankStatementMutations'
  | 'matchAllBankSuggestions'
  | 'categories'
  | 'fundSources'
  | 'isMonthClosed'
> & {
  activeFundSources: ReturnType<typeof useFinance>['fundSources'];
  bankFundSources: ReturnType<typeof useFinance>['fundSources'];
  bankStatements: ReturnType<typeof useFinance>['bankStatements'];
  cashflowById: Map<string, Cashflow>;
  selectedBankFundId: string;
  weeklyRecon: ReturnType<typeof computeWeeklyBankReconciliation>;
};

export function useCashflowModals({
  activeFundSources,
  addBankStatementMutations,
  addCashflow,
  bankFundSources,
  bankStatements,
  cashflowById,
  categories,
  correctCashflow,
  createContraCashflow,
  fundSources,
  isMonthClosed,
  matchAllBankSuggestions,
  selectedBankFundId,
  updateTransactionProof,
  weeklyRecon,
}: Props) {
  const [showModal, setShowModal] = useState(false);

  // Proof preview & attach modals
  const [previewProofTx, setPreviewProofTx] = useState<Cashflow | null>(null);
  const [attachProofTarget, setAttachProofTarget] = useState<Cashflow | null>(null);
  const [attProofStatus, setAttProofStatus] = useState<ProofStatus>('ada_bukti');
  const [attProofDataUrl, setAttProofDataUrl] = useState('');
  const [attHasExistingProof, setAttHasExistingProof] = useState(false);
  const [attProofFileName, setAttProofFileName] = useState('');
  const [attProofReason, setAttProofReason] = useState('');
  const [attUploading, setAttUploading] = useState(false);
  const [attError, setAttError] = useState<string | null>(null);
  const [attSubmitting, setAttSubmitting] = useState(false);

  // Bank statement input / CSV import modal
  const [showStmtModal, setShowStmtModal] = useState(false);
  const [stmtMode, setStmtMode] = useState<'manual' | 'csv'>('manual');
  const [stmtFundId, setStmtFundId] = useState('');
  const [stmtDate, setStmtDate] = useState(getTodayISO());
  const [stmtType, setStmtType] = useState<TransactionType>('pemasukan');
  const [stmtAmount, setStmtAmount] = useState('');
  const [stmtDesc, setStmtDesc] = useState('');
  const [stmtRef, setStmtRef] = useState('');
  const [stmtCsvText, setStmtCsvText] = useState('');
  const [stmtError, setStmtError] = useState<string | null>(null);
  const [stmtSubmitting, setStmtSubmitting] = useState(false);
  const [manualMatchPick, setManualMatchPick] = useState<Record<string, string>>({});

  // Correction modal state
  const [correctTarget, setCorrectTarget] = useState<Cashflow | null>(null);
  const [correctMode, setCorrectMode] = useState<'edit' | 'contra'>('edit');
  const [corrDesc, setCorrDesc] = useState('');
  const [corrRef, setCorrRef] = useState('');
  const [corrMethod, setCorrMethod] = useState<PaymentMethod>('transfer');
  const [corrReason, setCorrReason] = useState('');
  const [contraDate, setContraDate] = useState(getTodayISO());
  const [corrError, setCorrError] = useState<string | null>(null);
  const [corrSubmitting, setCorrSubmitting] = useState(false);

  // Form state
  const [formType, setFormType] = useState<TransactionType>('pengeluaran');
  const [formCategoryId, setFormCategoryId] = useState('');
  const [formFundSourceId, setFormFundSourceId] = useState('');
  const [formAmount, setFormAmount] = useState('');
  const [formDate, setFormDate] = useState(getTodayISO());
  const [formMethod, setFormMethod] = useState<PaymentMethod>('transfer');
  const [formDesc, setFormDesc] = useState('');
  const [formRef, setFormRef] = useState('');
  const [formProofStatus, setFormProofStatus] = useState<ProofStatus>('ada_bukti');
  const [formProofDataUrl, setFormProofDataUrl] = useState('');
  const [formProofFileName, setFormProofFileName] = useState('');
  const [formProofReason, setFormProofReason] = useState('');
  const [formProofUploading, setFormProofUploading] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const activeCategoriesForType = useMemo(
    () => categories.filter((c) => isSelectableCategory(c, formType)),
    [categories, formType]
  );

  const openAddModal = (
    defaultType: TransactionType,
    prefill?: {
      amount?: number;
      date?: string;
      fundSourceId?: string;
      description?: string;
      referenceNo?: string;
      paymentMethod?: PaymentMethod;
    }
  ) => {
    setFormType(defaultType);
    const firstCat = categories.find((c) => isSelectableCategory(c, defaultType));
    // Pemasukan tidak dipilih otomatis: hindari salah klasifikasi pemasukan umum.
    const catId = defaultType === 'pemasukan' ? '' : firstCat?.id ?? '';
    setFormCategoryId(catId);
    setFormFundSourceId(prefill?.fundSourceId || suggestFundSourceForCategory(catId, fundSources));
    setFormAmount(
      prefill?.amount
        ? String(prefill.amount)
        : defaultType !== 'pemasukan' && firstCat && firstCat.defaultAmount > 0
          ? String(firstCat.defaultAmount)
          : ''
    );
    setFormDate(prefill?.date || getTodayISO());
    setFormMethod(prefill?.paymentMethod || 'transfer');
    setFormDesc(prefill?.description || '');
    setFormRef(prefill?.referenceNo || '');
    setFormProofStatus('ada_bukti');
    setFormProofDataUrl('');
    setFormProofFileName('');
    setFormProofReason('');
    setFormError(null);
    setShowModal(true);
  };

  const handleTypeSwitch = (nextType: TransactionType) => {
    setFormType(nextType);
    const firstCat = categories.find((c) => isSelectableCategory(c, nextType));
    const catId = nextType === 'pemasukan' ? '' : firstCat?.id ?? '';
    setFormCategoryId(catId);
    setFormFundSourceId(suggestFundSourceForCategory(catId, fundSources));
    if (nextType !== 'pemasukan' && firstCat && firstCat.defaultAmount > 0) {
      setFormAmount(String(firstCat.defaultAmount));
    }
  };

  const handleCategoryChange = (catId: string) => {
    setFormCategoryId(catId);
    const suggestedFund = suggestFundSourceForCategory(catId, fundSources);
    if (suggestedFund) {
      setFormFundSourceId(suggestedFund);
    }
    const cat = categories.find((c) => c.id === catId);
    if (cat && cat.defaultAmount > 0 && !formAmount) {
      setFormAmount(String(cat.defaultAmount));
    }
  };

  const handleFormProofFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFormError(null);
    setFormProofUploading(true);
    try {
      const result = await compressProofImage(file);
      setFormProofStatus('ada_bukti');
      setFormProofDataUrl(result.dataUrl);
      setFormProofFileName(result.fileName);
      setFormProofReason('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Gagal memproses gambar lampiran bukti.');
    } finally {
      setFormProofUploading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const numericAmount = Number(formAmount);
    if (!formCategoryId) {
      setFormError('Pilih kategori transaksi terlebih dahulu.');
      return;
    }
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setFormError('Masukkan nominal transaksi lebih besar dari Rp 0.');
      return;
    }
    if (formDesc.trim().length < 2) {
      setFormError('Uraian transaksi wajib diisi minimal 2 karakter.');
      return;
    }

    const proofCheck = validateTransactionProof({
      paymentMethod: formMethod,
      proofStatus: formProofStatus,
      proofDataUrl: formProofDataUrl,
      proofReason: formProofReason,
    });
    if (!proofCheck.valid) {
      setFormError(proofCheck.error ?? 'Lampiran bukti transaksi belum dilengkapi.');
      return;
    }

    setSubmitting(true);
    try {
      const ok = await addCashflow({
        type: formType,
        categoryId: formCategoryId,
        amount: numericAmount,
        date: formDate,
        description: formDesc,
        paymentMethod: formMethod,
        fundSourceId: formFundSourceId || undefined,
        referenceNo: formRef,
        proofStatus: formProofStatus,
        proofDataUrl: formProofStatus === 'ada_bukti' ? formProofDataUrl : '',
        proofFileName: formProofStatus === 'ada_bukti' ? formProofFileName : '',
        proofReason: formProofStatus === 'tanpa_bukti' ? formProofReason.trim() : '',
      });
      if (ok) {
        setShowModal(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const openAttachProofModal = (tx: Cashflow) => {
    setAttachProofTarget(tx);
    // Bukti di mode cloud tersimpan di dokumen terpisah, jadi `proofDataUrl`
    // kosong. Yang menentukan "sudah ada bukti" adalah hasProofAttachment.
    const hasExisting = hasProofAttachment(tx);
    setAttHasExistingProof(hasExisting);
    setAttProofStatus(hasExisting ? 'ada_bukti' : 'ada_bukti');
    setAttProofDataUrl(tx.proofDataUrl ?? '');
    setAttProofFileName(hasExisting ? tx.proofFileName ?? '' : '');
    setAttProofReason(tx.proofReason ?? '');
    setAttError(null);
  };

  const handleAttachProofFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAttError(null);
    setAttUploading(true);
    try {
      const result = await compressProofImage(file);
      setAttProofStatus('ada_bukti');
      setAttProofDataUrl(result.dataUrl);
      setAttProofFileName(result.fileName);
      setAttProofReason('');
    } catch (err) {
      setAttError(err instanceof Error ? err.message : 'Gagal memproses foto bukti.');
    } finally {
      setAttUploading(false);
    }
  };

  const handleAttachProofSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!attachProofTarget) return;
    setAttError(null);
    const check = validateTransactionProof({
      paymentMethod: attachProofTarget.paymentMethod,
      proofStatus: attProofStatus,
      proofDataUrl: attProofDataUrl,
      proofReason: attProofReason,
    });
    if (!check.valid) {
      setAttError(check.error ?? 'Lampiran bukti belum valid.');
      return;
    }
    setAttSubmitting(true);
    try {
      const ok = await updateTransactionProof(attachProofTarget.id, {
        proofStatus: attProofStatus,
        proofDataUrl: attProofStatus === 'ada_bukti' ? attProofDataUrl : '',
        proofFileName: attProofStatus === 'ada_bukti' ? attProofFileName : '',
        proofReason: attProofStatus === 'tanpa_bukti' ? attProofReason.trim() : '',
      });
      if (ok) {
        setAttachProofTarget(null);
      }
    } finally {
      setAttSubmitting(false);
    }
  };

  const openStmtModal = () => {
    setStmtMode('manual');
    setStmtFundId(selectedBankFundId || bankFundSources[0]?.id || activeFundSources[0]?.id || '');
    setStmtDate(getTodayISO());
    setStmtType('pemasukan');
    setStmtAmount('');
    setStmtDesc('');
    setStmtRef('');
    setStmtCsvText('');
    setStmtError(null);
    setShowStmtModal(true);
  };

  const handleStmtSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStmtError(null);
    const targetFund = fundSources.find((f) => f.id === stmtFundId) ?? bankFundSources[0] ?? fundSources[0];
    if (!targetFund) {
      setStmtError('Pilih rekening bank terlebih dahulu.');
      return;
    }

    setStmtSubmitting(true);
    try {
      if (stmtMode === 'manual') {
        const amt = Number(stmtAmount);
        if (!Number.isFinite(amt) || amt <= 0) {
          setStmtError('Masukkan nominal mutasi bank lebih besar dari Rp 0.');
          return;
        }
        if (stmtDesc.trim().length < 2) {
          setStmtError('Keterangan mutasi rekening koran wajib diisi.');
          return;
        }
        const ref = stmtRef.trim() || `RK-${stmtDate.replace(/-/g, '')}-${String(bankStatements.length + 1).padStart(2, '0')}`;
        const added = await addBankStatementMutations([
          {
            date: stmtDate,
            periodMonth: stmtDate.slice(0, 7),
            fundSourceId: targetFund.id,
            fundSourceName: targetFund.name,
            type: stmtType,
            amount: Math.round(amt),
            description: stmtDesc.trim(),
            statementRef: ref,
          },
        ]);
        if (added > 0) setShowStmtModal(false);
      } else {
        const parsed = parseBankStatementCsv(stmtCsvText, targetFund.id, targetFund.name);
        if (parsed.errors.length > 0) {
          setStmtError(parsed.errors.slice(0, 3).join(' '));
          return;
        }
        if (parsed.items.length === 0) {
          setStmtError('Tempel minimal 1 baris mutasi rekening koran (Format: YYYY-MM-DD, Keterangan, Nominal, NoRef).');
          return;
        }
        const added = await addBankStatementMutations(parsed.items);
        if (added > 0) setShowStmtModal(false);
      }
    } finally {
      setStmtSubmitting(false);
    }
  };

  const handleAutoMatchAllSuggestions = async () => {
    const pairs = weeklyRecon.suggestions
      .filter((sug) => {
        const tx = cashflowById.get(sug.cashflowId);
        // Periode tertutup dikeluarkan di sini juga (hook menolak seluruh
        // batch bila satu saja tertutup) agar cocokan lain tetap jalan.
        return Boolean(tx) && !isMonthClosed(tx!.periodMonth) && canVerifyBankTransfer(tx!).ok;
      })
      .map((sug) => ({ statementId: sug.statementId, cashflowId: sug.cashflowId }));
    if (pairs.length === 0) return;
    await matchAllBankSuggestions(pairs);
  };

  const openCorrectionModal = (tx: Cashflow) => {
    const locked = isMonthClosed(tx.periodMonth);
    setCorrectTarget(tx);
    setCorrectMode(locked ? 'contra' : 'edit');
    setCorrDesc(tx.description);
    setCorrRef(tx.referenceNo);
    setCorrMethod(tx.paymentMethod);
    setCorrReason('');
    setContraDate(getTodayISO());
    setCorrError(null);
  };

  const handleCorrectionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!correctTarget) return;
    setCorrError(null);
    if (corrReason.trim().length < 5) {
      setCorrError('Alasan koreksi wajib diisi minimal 5 karakter untuk jejak audit.');
      return;
    }
    setCorrSubmitting(true);
    try {
      let ok = false;
      if (correctMode === 'edit') {
        ok = await correctCashflow(correctTarget.id, {
          description: corrDesc,
          referenceNo: corrRef,
          paymentMethod: corrMethod,
          correctionReason: corrReason.trim(),
        });
      } else {
        ok = await createContraCashflow(correctTarget.id, corrReason.trim(), contraDate);
      }
      if (ok) {
        setCorrectTarget(null);
      }
    } finally {
      setCorrSubmitting(false);
    }
  };

  return { attError, attHasExistingProof, attProofDataUrl, attProofFileName, attProofReason, attProofStatus, attSubmitting, attUploading, attachProofTarget, contraDate, corrDesc, corrError, corrMethod, corrReason, corrRef, corrSubmitting, correctMode, correctTarget, formAmount, formCategoryId, formDate, formDesc, formError, formFundSourceId, formMethod, formProofDataUrl, formProofFileName, formProofReason, formProofStatus, formProofUploading, formRef, formType, handleAttachProofFile, handleAttachProofSubmit, handleAutoMatchAllSuggestions, handleCategoryChange, handleCorrectionSubmit, handleFormProofFile, handleStmtSubmit, handleSubmit, handleTypeSwitch, manualMatchPick, openAddModal, openAttachProofModal, openCorrectionModal, openStmtModal, previewProofTx, setAttProofReason, setAttProofStatus, setAttachProofTarget, setContraDate, setCorrDesc, setCorrMethod, setCorrReason, setCorrRef, setCorrectMode, setCorrectTarget, setFormAmount, setFormDate, setFormDesc, setFormFundSourceId, setFormMethod, setFormProofDataUrl, setFormProofFileName, setFormProofReason, setFormProofStatus, setFormRef, setManualMatchPick, setPreviewProofTx, setShowModal, setShowStmtModal, setStmtAmount, setStmtCsvText, setStmtDate, setStmtDesc, setStmtFundId, setStmtMode, setStmtRef, setStmtType, showModal, showStmtModal, stmtAmount, stmtCsvText, stmtDate, stmtDesc, stmtError, stmtFundId, stmtMode, stmtRef, stmtSubmitting, stmtType, submitting, activeCategoriesForType };
}
