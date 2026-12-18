import { useCallback } from 'react';

import {
  doc,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  AuditAction,
  AuditLog,
  BankStatementMutation,
  Cashflow,
  SCHOOL_ID,
  UserProfile,
} from '../types/finance';
import {
  db,
  handleFirestoreError,
  OperationType,
} from '../services/firebase';

import {
  buildProofDoc,
  isDataUrl,
  isProofRefPath,
  PROOF_COLLECTION,
  proofRefPath,
} from '../services/proofStore';

import {
  canPerformAction,
  canMatchBankStatement,
  canVerifyBankTransfer,
  chunkByWrites,
  dedupeBankStatementDrafts,
  formatIDR,
  getTodayISO,
  ParsedBankStatementDraft,
  validateTransactionProof,
} from '../utils/financeRules';
import { SeedBundle } from '../data/seedData';
import {
  AppMode,
  UpdateTransactionProofInput,
} from './financeContextTypes';
import { makeDocId } from './financeContextUtils';
import { buildAuditLogEntries, buildAuditLogEntry, confirmAuditLogEntries, confirmAuditLogEntry, rollbackAuditChainHead, stageAuditLog } from './auditLogWriter';

import type { Dispatch, SetStateAction } from 'react';

/**
 * Mutasi lampiran bukti transaksi & rekening bank: ubah/hapus bukti,
 * toggle rekonsiliasi, tambah mutasi bank, cocokkan (tunggal/semua),
 * dan batalkan kecocokan. Dipindah dari FinanceContext.tsx (slice
 * refactor langkah 6: mutasi domain proof/bank); isi identik byte
 * dengan aslinya.
 */
type Props = {
  mode: AppMode;
  currentUser: UserProfile | null;
  cashflows: Cashflow[];
  bankStatements: BankStatementMutation[];
  auditLogs: AuditLog[];
  isMonthClosed: (periodMonth: string) => boolean;
  setCashflows: Dispatch<SetStateAction<Cashflow[]>>;
  setBankStatements: Dispatch<SetStateAction<BankStatementMutation[]>>;
  setAuditLogs: Dispatch<SetStateAction<AuditLog[]>>;
  notify: (msg: string) => void;
  notifyError: (msg: string) => void;
  persistDemo: (partial: Partial<SeedBundle>) => void;
  appendDemoAudit: (
    prevLogs: AuditLog[],
    action: AuditAction,
    entityType: string,
    entityId: string,
    summary: string,
    amount: number
  ) => Promise<AuditLog[]>;
};

export function useProofBankMutations({
  mode,
  currentUser,
  cashflows,
  bankStatements,
  auditLogs,
  isMonthClosed,
  setCashflows,
  setBankStatements,
  setAuditLogs,
  notify,
  notifyError,
  persistDemo,
  appendDemoAudit,
}: Props) {
  const updateTransactionProof = useCallback(
    async (txId: string, input: UpdateTransactionProofInput): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang memperbarui lampiran bukti transaksi.');
        return false;
      }
      const target = cashflows.find((t) => t.id === txId);
      if (!target) return false;
      if (isMonthClosed(target.periodMonth)) {
        notifyError(`Periode ${target.periodMonth} sudah ditutup buku (locked). Bukti transaksi periode tertutup tidak dapat diubah.`);
        return false;
      }

      if (
        target.bankReconciled &&
        (target.paymentMethod === 'transfer' || target.paymentMethod === 'qris') &&
        input.proofStatus !== 'ada_bukti'
      ) {
        notifyError(
          'Transaksi transfer ini sudah diverifikasi bank. Lepas verifikasi bank terlebih dahulu sebelum menghapus bukti transfer.'
        );
        return false;
      }

      const proofCheck = validateTransactionProof({
        paymentMethod: target.paymentMethod,
        proofStatus: input.proofStatus,
        // Bila pengguna menyimpan ulang tanpa mengganti gambar, rujukan bukti
        // yang sudah tersimpan dipakai sebagai dasar validasi.
        proofDataUrl: input.proofDataUrl || target.proofRefPath || target.proofDataUrl,
        proofReason: input.proofReason,
      });
      if (!proofCheck.valid) {
        notifyError(proofCheck.error ?? 'Lampiran bukti tidak valid.');
        return false;
      }

      const proofInputUrl = input.proofDataUrl.trim();
      // Bukti baru (data URL dari form) disimpan ke dokumen terpisah. Kalau
      // pengguna hanya menyimpan ulang tanpa mengganti gambar, rujukan lama
      // dipertahankan supaya tidak perlu menulis ulang.
      const storeProofInCloud =
        mode === 'cloud' && input.proofStatus === 'ada_bukti' && isDataUrl(proofInputUrl);
      const keepExistingRef =
        input.proofStatus === 'ada_bukti' && !storeProofInCloud && isProofRefPath(target.proofRefPath);

      const proofDataUrl =
        input.proofStatus === 'ada_bukti' && !storeProofInCloud ? proofInputUrl : '';
      const proofFileName = input.proofStatus === 'ada_bukti' ? input.proofFileName.trim().slice(0, 120) : '';
      const proofReason = input.proofStatus === 'tanpa_bukti' ? input.proofReason.trim().slice(0, 200) : '';
      const proofRefPathValue = storeProofInCloud
        ? proofRefPath(txId)
        : keepExistingRef
          ? (target.proofRefPath ?? '')
          : '';
      const dropExistingProof =
        mode === 'cloud' && input.proofStatus !== 'ada_bukti' && isProofRefPath(target.proofRefPath);
      const nowIso = new Date().toISOString();

      const summaryText =
        input.proofStatus === 'ada_bukti'
          ? `Melampirkan bukti kuitansi/transfer (${proofFileName || 'foto'}) pada ${target.referenceNo}`
          : `Menandai ${target.referenceNo} sebagai Tanpa Bukti (SPJ): ${proofReason}`;

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'cashflows', txId), {
            proofStatus: input.proofStatus,
            proofDataUrl,
            proofRefPath: proofRefPathValue,
            proofFileName,
            proofReason,
            updatedAt: serverTimestamp(),
          });
          if (storeProofInCloud) {
            batch.set(doc(db, PROOF_COLLECTION, txId), {
              ...buildProofDoc({
                dataUrl: proofInputUrl,
                fileName: proofFileName,
                uploadedBy: currentUser.uid,
              }),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } else if (dropExistingProof) {
            batch.delete(doc(db, PROOF_COLLECTION, txId));
          }
          const proofLog = await buildAuditLogEntry(
            currentUser,
            'unggah_bukti',
            'cashflow',
            txId,
            summaryText,
            target.amount
          );
          stageAuditLog(batch, proofLog);
          await batch.commit();
          confirmAuditLogEntry(proofLog);
        } catch (err) {
          rollbackAuditChainHead();
          // Batch atomik: dokumen transaksi dan dokumen bukti tersimpan
          // atau gagal bersama-sama, tidak ada keadaan setengah jadi.
          handleFirestoreError(err, OperationType.UPDATE, `cashflows/${txId}`);
        }
      } else {
        const nextCashflows = cashflows.map((t) =>
          t.id === txId
            ? { ...t, proofStatus: input.proofStatus, proofDataUrl, proofRefPath: '', proofFileName, proofReason, updatedAt: nowIso }
            : t
        );
        const nextLogs = await appendDemoAudit(auditLogs, 'unggah_bukti', 'cashflow', txId, summaryText, target.amount);
        setCashflows(nextCashflows);
        setAuditLogs(nextLogs);
        persistDemo({ cashflows: nextCashflows, auditLogs: nextLogs });
      }

      notify(
        input.proofStatus === 'ada_bukti'
          ? `Bukti transaksi ${target.referenceNo} berhasil dilampirkan.`
          : `Transaksi ${target.referenceNo} ditandai Tanpa Bukti (terpantau di SPJ).`
      );
      return true;
    },
    [currentUser, cashflows, mode, auditLogs, isMonthClosed, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const toggleBankReconciled = useCallback(
    async (txId: string, reconciled: boolean, bankStatementRef?: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang memverifikasi mutasi transfer bank.');
        return false;
      }
      const target = cashflows.find((t) => t.id === txId);
      if (!target) return false;
      if (isMonthClosed(target.periodMonth)) {
        notifyError(`Periode ${target.periodMonth} sudah ditutup buku (locked). Status verifikasi bank transaksi periode tertutup tidak dapat diubah.`);
        return false;
      }

      if (reconciled) {
        const check = canVerifyBankTransfer(target);
        if (!check.ok) {
          notifyError(check.error ?? 'Bukti transfer wajib dilampirkan sebelum verifikasi bank.');
          return false;
        }
        const linkedStatement = bankStatements.find((s) => s.matchedCashflowId === txId);
        if (linkedStatement) {
          const matchCheck = canMatchBankStatement(linkedStatement, target);
          if (!matchCheck.ok) {
            notifyError(matchCheck.error ?? 'Mutasi bank dan transaksi tidak dapat dicocokkan.');
            return false;
          }
        }
      }

      const today = getTodayISO();
      const nowIso = new Date().toISOString();
      const refVal = reconciled ? (bankStatementRef?.trim() || target.bankStatementRef || `VER-${target.referenceNo}`).slice(0, 80) : '';
      const reconAt = reconciled ? today : '';
      const reconBy = reconciled ? currentUser.displayName : '';
      const summaryText = reconciled
        ? `Memverifikasi transfer ${target.referenceNo} sesuai mutasi bank (${refVal})`
        : `Melepas status verifikasi bank pada ${target.referenceNo}`;

      // Also unlink any bankStatement pointing to this tx if unreconciling
      const linkedStmts = !reconciled ? bankStatements.filter((s) => s.matchedCashflowId === txId) : [];

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'cashflows', txId), {
            bankReconciled: reconciled,
            bankStatementRef: refVal,
            bankReconciledAt: reconAt,
            bankReconciledBy: reconBy,
            updatedAt: serverTimestamp(),
          });
          for (const st of linkedStmts) {
            batch.update(doc(db, 'bankStatements', st.id), {
              matchedCashflowId: '',
              updatedAt: serverTimestamp(),
            });
          }
          const reconLog = await buildAuditLogEntry(
            currentUser,
            'rekonsiliasi_bank',
            'cashflow',
            txId,
            summaryText,
            target.amount
          );
          stageAuditLog(batch, reconLog);
          await batch.commit();
          confirmAuditLogEntry(reconLog);
        } catch (err) {
          rollbackAuditChainHead();
          handleFirestoreError(err, OperationType.UPDATE, `cashflows/${txId}`);
        }
      } else {
        const nextCashflows = cashflows.map((t) =>
          t.id === txId
            ? {
                ...t,
                bankReconciled: reconciled,
                bankStatementRef: refVal,
                bankReconciledAt: reconAt,
                bankReconciledBy: reconBy,
                updatedAt: nowIso,
              }
            : t
        );
        const nextStatements =
          linkedStmts.length > 0
            ? bankStatements.map((s) =>
                s.matchedCashflowId === txId ? { ...s, matchedCashflowId: '', updatedAt: nowIso } : s
              )
            : bankStatements;
        const nextLogs = await appendDemoAudit(auditLogs, 'rekonsiliasi_bank', 'cashflow', txId, summaryText, target.amount);
        setCashflows(nextCashflows);
        if (linkedStmts.length > 0) setBankStatements(nextStatements);
        setAuditLogs(nextLogs);
        persistDemo({ cashflows: nextCashflows, bankStatements: nextStatements, auditLogs: nextLogs });
      }

      notify(
        reconciled
          ? `Transfer ${target.referenceNo} berhasil diverifikasi cocok dengan mutasi bank.`
          : `Status verifikasi bank untuk ${target.referenceNo} dilepas.`
      );
      return true;
    },
    [currentUser, cashflows, bankStatements, mode, auditLogs, isMonthClosed, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const addBankStatementMutations = useCallback(
    async (items: ParsedBankStatementDraft[]): Promise<number> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang menginput mutasi rekening koran bank.');
        return 0;
      }
      if (items.length === 0) return 0;
      const closedItem = items.find((i) => isMonthClosed(i.periodMonth || i.date.slice(0, 7)));
      if (closedItem) {
        notifyError(`Periode ${closedItem.periodMonth || closedItem.date.slice(0, 7)} sudah ditutup buku (locked). Impor mutasi untuk periode tertutup ditolak.`);
        return 0;
      }

      const { fresh, skipped } = dedupeBankStatementDrafts(items, bankStatements);
      if (fresh.length === 0) {
        notify(`Seluruh ${items.length} baris mutasi sudah pernah diimpor (dilewati ${skipped}).`);
        return 0;
      }
      if (skipped > 0) {
        notify(`${skipped} baris dilewati karena sudah pernah diimpor.`);
      }
      const nowIso = new Date().toISOString();
      const created: BankStatementMutation[] = fresh.map((item) => ({
        id: makeDocId('stmt'),
        date: item.date,
        periodMonth: item.periodMonth || item.date.slice(0, 7),
        fundSourceId: item.fundSourceId,
        fundSourceName: item.fundSourceName,
        type: item.type,
        amount: Math.round(item.amount),
        description: item.description.trim().slice(0, 240),
        statementRef: item.statementRef.trim().slice(0, 80),
        matchedCashflowId: '',
        schoolId: SCHOOL_ID,
        createdBy: currentUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      }));

      const totalNominal = created.reduce((sum, s) => sum + s.amount, 0);
      const summaryText = `Mengimpor ${created.length} baris mutasi rekening koran bank (${created[0].fundSourceName}) untuk rekonsiliasi mingguan`;

      if (mode === 'cloud') {
        // 1 tulisan per baris; tiap potongan <=449 baris + 1 entri audit sendiri
        // agar CSV rekening koran besar tidak menabrak batas 500 tulis/batch.
        const chunks = chunkByWrites(created, () => 1);
        let saved = 0;
        try {
          for (let i = 0; i < chunks.length; i += 1) {
            const chunk = chunks[i];
            const batch = writeBatch(db);
            for (const st of chunk) {
              const { id: stId, ...payload } = st;
              batch.set(doc(db, 'bankStatements', stId), {
                ...payload,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }
            const importLog = await buildAuditLogEntry(
              currentUser,
              'rekonsiliasi_bank',
              'bankStatement',
              chunk[0].id,
              chunks.length > 1 ? `${summaryText} (batch ${i + 1}/${chunks.length}, ${chunk.length} baris)` : summaryText,
              chunk.reduce((sum, s) => sum + s.amount, 0)
            );
            stageAuditLog(batch, importLog);
            await batch.commit();
            confirmAuditLogEntry(importLog);
            saved += chunk.length;
          }
        } catch (err) {
          rollbackAuditChainHead();
          // handleFirestoreError melempar (never): info parsial harus ikut di pesannya.
          handleFirestoreError(err, OperationType.CREATE, `bankStatements (${saved}/${created.length} baris sudah tersimpan sebelum gagal)`);
        }
      } else {
        const nextStatements = [...created, ...bankStatements];
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'rekonsiliasi_bank',
          'bankStatement',
          created[0].id,
          summaryText,
          totalNominal
        );
        setBankStatements(nextStatements);
        setAuditLogs(nextLogs);
        persistDemo({ bankStatements: nextStatements, auditLogs: nextLogs });
      }

      notify(`${created.length} baris mutasi rekening koran berhasil ditambahkan.`);
      return created.length;
    },
    [currentUser, bankStatements, mode, auditLogs, isMonthClosed, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const matchBankStatementToCashflow = useCallback(
    async (statementId: string, cashflowId: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang mencocokkan mutasi rekening koran.');
        return false;
      }
      const stmt = bankStatements.find((s) => s.id === statementId);
      const tx = cashflows.find((t) => t.id === cashflowId);
      if (!stmt || !tx) {
        notifyError('Data mutasi rekening koran atau transaksi buku bank tidak ditemukan.');
        return false;
      }
      if (isMonthClosed(tx.periodMonth)) {
        notifyError(`Periode ${tx.periodMonth} sudah ditutup buku (locked). Pencocokan rekening koran untuk transaksi periode tertutup tidak dapat diubah.`);
        return false;
      }
      const check = canVerifyBankTransfer(tx);
      if (!check.ok) {
        notifyError(check.error ?? 'Bukti transfer wajib dilampirkan terlebih dahulu sebelum pencocokan rekening koran.');
        return false;
      }
      const matchCheck = canMatchBankStatement(stmt, tx);
      if (!matchCheck.ok) {
        notifyError(matchCheck.error ?? 'Mutasi bank dan transaksi tidak dapat dicocokkan.');
        return false;
      }

      const today = getTodayISO();
      const nowIso = new Date().toISOString();
      const summaryText = `Mencocokkan mutasi rek. koran ${stmt.statementRef} (${formatIDR(stmt.amount)}) dengan buku bank ${tx.referenceNo}`;

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'bankStatements', statementId), {
            matchedCashflowId: cashflowId,
            updatedAt: serverTimestamp(),
          });
          batch.update(doc(db, 'cashflows', cashflowId), {
            bankReconciled: true,
            bankStatementRef: stmt.statementRef,
            bankReconciledAt: today,
            bankReconciledBy: currentUser.displayName,
            updatedAt: serverTimestamp(),
          });
          const matchLog = await buildAuditLogEntry(
            currentUser,
            'rekonsiliasi_bank',
            'bankStatement',
            statementId,
            summaryText,
            stmt.amount
          );
          stageAuditLog(batch, matchLog);
          await batch.commit();
          confirmAuditLogEntry(matchLog);
        } catch (err) {
          rollbackAuditChainHead();
          handleFirestoreError(err, OperationType.UPDATE, `bankStatements/${statementId}`);
        }
      } else {
        const nextStatements = bankStatements.map((s) =>
          s.id === statementId ? { ...s, matchedCashflowId: cashflowId, updatedAt: nowIso } : s
        );
        const nextCashflows = cashflows.map((t) =>
          t.id === cashflowId
            ? {
                ...t,
                bankReconciled: true,
                bankStatementRef: stmt.statementRef,
                bankReconciledAt: today,
                bankReconciledBy: currentUser.displayName,
                updatedAt: nowIso,
              }
            : t
        );
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'rekonsiliasi_bank',
          'bankStatement',
          statementId,
          summaryText,
          stmt.amount
        );
        setBankStatements(nextStatements);
        setCashflows(nextCashflows);
        setAuditLogs(nextLogs);
        persistDemo({ bankStatements: nextStatements, cashflows: nextCashflows, auditLogs: nextLogs });
      }

      notify(`Mutasi ${stmt.statementRef} berhasil dicocokkan dengan ${tx.referenceNo}.`);
      return true;
    },
    [currentUser, bankStatements, cashflows, mode, auditLogs, isMonthClosed, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const matchAllBankSuggestions = useCallback(
    async (pairs: Array<{ statementId: string; cashflowId: string }>): Promise<number> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang mencocokkan mutasi rekening koran.');
        return 0;
      }
      const validated: Array<{ stmt: BankStatementMutation; tx: Cashflow }> = [];
      const seenStatements = new Set<string>();
      const seenCashflows = new Set<string>();
      for (const pair of pairs) {
        const stmt = bankStatements.find((s) => s.id === pair.statementId);
        const tx = cashflows.find((t) => t.id === pair.cashflowId);
        if (!stmt || !tx) {
          notifyError('Data mutasi rekening koran atau transaksi buku bank tidak ditemukan.');
          return 0;
        }
        if (seenStatements.has(stmt.id) || seenCashflows.has(tx.id)) {
          notifyError('Saran pencocokan berisi mutasi atau transaksi yang sama lebih dari sekali.');
          return 0;
        }
        if (isMonthClosed(tx.periodMonth)) {
          notifyError(`Periode ${tx.periodMonth} sudah ditutup buku (locked). Pencocokan massal untuk transaksi periode tertutup ditolak.`);
          return 0;
        }
        const proof = canVerifyBankTransfer(tx);
        if (!proof.ok) {
          notifyError(
            proof.error ??
              'Bukti transfer wajib dilampirkan terlebih dahulu sebelum pencocokan rekening koran.'
          );
          return 0;
        }
        const matchCheck = canMatchBankStatement(stmt, tx);
        if (!matchCheck.ok) {
          notifyError(matchCheck.error ?? 'Mutasi bank dan transaksi tidak dapat dicocokkan.');
          return 0;
        }
        seenStatements.add(stmt.id);
        seenCashflows.add(tx.id);
        validated.push({ stmt, tx });
      }
      if (validated.length === 0) return 0;

      const today = getTodayISO();
      const nowIso = new Date().toISOString();

      if (mode === 'cloud') {
        // 3 tulisan per pasangan (mutasi + kas + entri audit sendiri): >166
        // pasangan dalam satu batch melewati batas 500 — potong per tulisan.
        const chunks = chunkByWrites(validated, () => 3);
        let matched = 0;
        try {
          for (const chunk of chunks) {
            const batch = writeBatch(db);
            const logDetails: Parameters<typeof buildAuditLogEntries>[0] = [];
            for (const { stmt, tx } of chunk) {
              batch.update(doc(db, 'bankStatements', stmt.id), {
                matchedCashflowId: tx.id,
                updatedAt: serverTimestamp(),
              });
              batch.update(doc(db, 'cashflows', tx.id), {
                bankReconciled: true,
                bankStatementRef: stmt.statementRef,
                bankReconciledAt: today,
                bankReconciledBy: currentUser.displayName,
                updatedAt: serverTimestamp(),
              });
              logDetails.push({
                actor: currentUser,
                action: 'rekonsiliasi_bank',
                entityType: 'bankStatement',
                entityId: stmt.id,
                summary: `Mencocokkan mutasi rek. koran ${stmt.statementRef} (${formatIDR(stmt.amount)}) dengan buku bank ${tx.referenceNo}`,
                amount: stmt.amount,
              });
            }
            const matchLogs = await buildAuditLogEntries(logDetails);
            for (const matchLog of matchLogs) {
              stageAuditLog(batch, matchLog);
            }
            await batch.commit();
            confirmAuditLogEntries(matchLogs);
            matched += chunk.length;
          }
        } catch (err) {
          rollbackAuditChainHead();
          // handleFirestoreError melempar (never): info parsial harus ikut di pesannya.
          handleFirestoreError(err, OperationType.UPDATE, `bankStatements (${matched}/${validated.length} pasangan sudah dicocokkan sebelum gagal)`);
        }
      } else {
        const statementById = new Map(validated.map((v) => [v.stmt.id, v]));
        const cashflowById = new Map(validated.map((v) => [v.tx.id, v]));
        const nextStatements = bankStatements.map((s) => {
          const match = statementById.get(s.id);
          return match ? { ...s, matchedCashflowId: match.tx.id, updatedAt: nowIso } : s;
        });
        const nextCashflows = cashflows.map((t) => {
          const match = cashflowById.get(t.id);
          return match
            ? {
                ...t,
                bankReconciled: true,
                bankStatementRef: match.stmt.statementRef,
                bankReconciledAt: today,
                bankReconciledBy: currentUser.displayName,
                updatedAt: nowIso,
              }
            : t;
        });
        let nextLogs = auditLogs;
        for (const { stmt, tx } of validated) {
          nextLogs = await appendDemoAudit(
            nextLogs,
            'rekonsiliasi_bank',
            'bankStatement',
            stmt.id,
            `Mencocokkan mutasi rek. koran ${stmt.statementRef} (${formatIDR(stmt.amount)}) dengan buku bank ${tx.referenceNo}`,
            stmt.amount
          );
        }
        setBankStatements(nextStatements);
        setCashflows(nextCashflows);
        setAuditLogs(nextLogs);
        persistDemo({ bankStatements: nextStatements, cashflows: nextCashflows, auditLogs: nextLogs });
      }

      notify(`${validated.length} mutasi berhasil dicocokkan.`);
      return validated.length;
    },
    [currentUser, bankStatements, cashflows, mode, auditLogs, isMonthClosed, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const unmatchBankStatement = useCallback(
    async (statementId: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang melepas pencocokan mutasi bank.');
        return false;
      }
      const stmt = bankStatements.find((s) => s.id === statementId);
      if (!stmt || !stmt.matchedCashflowId) return false;
      const linkedTxId = stmt.matchedCashflowId;
      const linkedTx = cashflows.find((t) => t.id === linkedTxId);
      if ((linkedTx && isMonthClosed(linkedTx.periodMonth)) || isMonthClosed(stmt.periodMonth)) {
        notifyError(`Periode ${linkedTx?.periodMonth ?? stmt.periodMonth} sudah ditutup buku (locked). Pencocokan mutasi untuk periode tertutup tidak dapat dilepas.`);
        return false;
      }
      const nowIso = new Date().toISOString();
      const summaryText = `Melepas pencocokan mutasi rek. koran ${stmt.statementRef} dari buku bank ${linkedTx?.referenceNo || linkedTxId}`;

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'bankStatements', statementId), {
            matchedCashflowId: '',
            updatedAt: serverTimestamp(),
          });
          if (linkedTx) {
            batch.update(doc(db, 'cashflows', linkedTxId), {
              bankReconciled: false,
              bankStatementRef: '',
              bankReconciledAt: '',
              bankReconciledBy: '',
              updatedAt: serverTimestamp(),
            });
          }
          const unmatchLog = await buildAuditLogEntry(
            currentUser,
            'rekonsiliasi_bank',
            'bankStatement',
            statementId,
            summaryText,
            stmt.amount
          );
          stageAuditLog(batch, unmatchLog);
          await batch.commit();
          confirmAuditLogEntry(unmatchLog);
        } catch (err) {
          rollbackAuditChainHead();
          handleFirestoreError(err, OperationType.UPDATE, `bankStatements/${statementId}`);
        }
      } else {
        const nextStatements = bankStatements.map((s) =>
          s.id === statementId ? { ...s, matchedCashflowId: '', updatedAt: nowIso } : s
        );
        const nextCashflows = linkedTx
          ? cashflows.map((t) =>
              t.id === linkedTxId
                ? {
                    ...t,
                    bankReconciled: false,
                    bankStatementRef: '',
                    bankReconciledAt: '',
                    bankReconciledBy: '',
                    updatedAt: nowIso,
                  }
                : t
            )
          : cashflows;
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'rekonsiliasi_bank',
          'bankStatement',
          statementId,
          summaryText,
          stmt.amount
        );
        setBankStatements(nextStatements);
        setCashflows(nextCashflows);
        setAuditLogs(nextLogs);
        persistDemo({ bankStatements: nextStatements, cashflows: nextCashflows, auditLogs: nextLogs });
      }

      notify(`Pencocokan mutasi ${stmt.statementRef} dilepas.`);
      return true;
    },
    [currentUser, bankStatements, cashflows, mode, auditLogs, isMonthClosed, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const deleteBankStatementMutation = useCallback(
    async (statementId: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang menghapus baris mutasi rekening koran.');
        return false;
      }
      const stmt = bankStatements.find((s) => s.id === statementId);
      if (!stmt) return false;
      const linkedTx = stmt.matchedCashflowId ? cashflows.find((t) => t.id === stmt.matchedCashflowId) : undefined;
      if ((linkedTx && isMonthClosed(linkedTx.periodMonth)) || isMonthClosed(stmt.periodMonth)) {
        notifyError(`Periode ${linkedTx?.periodMonth ?? stmt.periodMonth} sudah ditutup buku (locked). Baris mutasi periode tertutup tidak dapat dihapus.`);
        return false;
      }
      const nowIso = new Date().toISOString();

      if (mode === 'cloud') {
        try {
          const entry = await buildAuditLogEntry(
            currentUser,
            'rekonsiliasi_bank',
            'bankStatement',
            statementId,
            linkedTx
              ? `Menghapus baris mutasi ${stmt.statementRef} dan melepas verifikasi bank transaksi ${linkedTx.referenceNo}`
              : `Menghapus baris mutasi rekening koran ${stmt.statementRef}`,
            stmt.amount
          );
          const batch = writeBatch(db);
          if (linkedTx) {
            batch.update(doc(db, 'cashflows', linkedTx.id), {
              bankReconciled: false,
              bankStatementRef: '',
              bankReconciledAt: '',
              bankReconciledBy: '',
              updatedAt: serverTimestamp(),
            });
          }
          batch.delete(doc(db, 'bankStatements', statementId));
          stageAuditLog(batch, entry);
          await batch.commit();
          confirmAuditLogEntry(entry);
        } catch (err) {
          rollbackAuditChainHead();
          handleFirestoreError(err, OperationType.DELETE, `bankStatements/${statementId}`);
        }
      } else {
        const nextStatements = bankStatements.filter((s) => s.id !== statementId);
        const nextCashflows = linkedTx
          ? cashflows.map((t) =>
              t.id === linkedTx.id
                ? {
                    ...t,
                    bankReconciled: false,
                    bankStatementRef: '',
                    bankReconciledAt: '',
                    bankReconciledBy: '',
                    updatedAt: nowIso,
                  }
                : t
            )
          : cashflows;
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'rekonsiliasi_bank',
          'bankStatement',
          statementId,
          linkedTx
            ? `Menghapus baris mutasi ${stmt.statementRef} dan melepas verifikasi bank transaksi ${linkedTx.referenceNo}`
            : `Menghapus baris mutasi rekening koran ${stmt.statementRef}`,
          stmt.amount
        );
        setBankStatements(nextStatements);
        setCashflows(nextCashflows);
        setAuditLogs(nextLogs);
        persistDemo({ bankStatements: nextStatements, cashflows: nextCashflows, auditLogs: nextLogs });
      }

      notify(`Baris mutasi rekening koran ${stmt.statementRef} dihapus.`);
      return true;
    },
    [currentUser, bankStatements, cashflows, mode, auditLogs, isMonthClosed, appendDemoAudit, persistDemo, notify, notifyError]
  );

  return { updateTransactionProof, toggleBankReconciled, addBankStatementMutations, matchBankStatementToCashflow, matchAllBankSuggestions, unmatchBankStatement, deleteBankStatementMutation };
}
