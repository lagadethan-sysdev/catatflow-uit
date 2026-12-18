import type { Dispatch, SetStateAction } from 'react';
import { CheckCircle2, Eye, ImagePlus, Link2, Link2Off, Plus, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import type { FinanceContextValue } from '../context/financeContextTypes';
import type {
  BankStatementMutation,
  Cashflow,
  PaymentMethod,
  TransactionType,
  WeeklyBankReconciliationSummary,
} from '../types/finance';
import { canVerifyBankTransfer, formatDateID, formatIDR, formatMonthLabel, hasProofAttachment } from '../utils/financeRules';
import { TableScrollHint } from './TableScrollHint';

/**
 * Tab Rekonsiliasi & Verifikasi Bank: 4 KPI mingguan, panel verifikasi buku bank,
 * dan panel mutasi rekening koran. Dipindah dari CashflowView.tsx (slice refactor
 * presentasional); state pencocokan manual dan seluruh aksi tetap di CashflowView.
 */

type Props = Pick<
  FinanceContextValue,
  'toggleBankReconciled' | 'matchBankStatementToCashflow' | 'unmatchBankStatement' | 'deleteBankStatementMutation'
> & {
  weeklyRecon: WeeklyBankReconciliationSummary;
  canRecord: boolean;
  bankBookTxs: Cashflow[];
  periodBankStatements: BankStatementMutation[];
  cashflowById: Map<string, Cashflow>;
  suggestionByStmtId: Map<string, { cashflowId: string; dateDiffDays: number }>;
  manualMatchPick: Record<string, string>;
  setManualMatchPick: Dispatch<SetStateAction<Record<string, string>>>;
  unreconciledVerifiedBookTxs: Cashflow[];
  monthLocked: boolean;
  selectedMonth: string;
  onPreviewProof: (tx: Cashflow) => void;
  onAttachProof: (tx: Cashflow) => void;
  onAutoMatchAll: () => void;
  openAddModal: (
    defaultType: TransactionType,
    prefill?: {
      amount?: number;
      date?: string;
      fundSourceId?: string;
      description?: string;
      referenceNo?: string;
      paymentMethod?: PaymentMethod;
    }
  ) => void;
};

export function CashflowBankReconTab({
  weeklyRecon,
  canRecord,
  bankBookTxs,
  periodBankStatements,
  cashflowById,
  suggestionByStmtId,
  manualMatchPick,
  setManualMatchPick,
  unreconciledVerifiedBookTxs,
  monthLocked,
  selectedMonth,
  onPreviewProof,
  onAttachProof,
  onAutoMatchAll,
  toggleBankReconciled,
  matchBankStatementToCashflow,
  unmatchBankStatement,
  deleteBankStatementMutation,
  openAddModal,
}: Props) {
  return (
    <div className="space-y-6">
      {/* 4 KPI Weekly Bank Recon Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
          <p className="text-[11px] text-slate-500">Mutasi Buku Bank ({weeklyRecon.totalBookCount} trx)</p>
          <p className="text-sm num-amount font-bold text-slate-900 mt-1">
            {formatIDR(weeklyRecon.totalBookNet)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Sudah cocok: {weeklyRecon.reconciledBookCount} dari {weeklyRecon.totalBookCount}
          </p>
        </div>

        <div
          className={`p-3.5 rounded-lg border ${
            weeklyRecon.transferMissingProofCount > 0
              ? 'bg-amber-50 border-amber-200'
              : 'bg-emerald-50 border-emerald-200'
          }`}
        >
          <p
            className={`text-[11px] font-semibold ${
              weeklyRecon.transferMissingProofCount > 0 ? 'text-amber-800' : 'text-emerald-800'
            }`}
          >
            Transfer Tanpa Bukti
          </p>
          <p
            className={`text-sm num-amount font-bold mt-1 ${
              weeklyRecon.transferMissingProofCount > 0 ? 'text-amber-900' : 'text-emerald-800'
            }`}
          >
            {weeklyRecon.transferMissingProofCount} Transaksi
          </p>
          <p className="text-[11px] text-slate-600 mt-0.5">
            {weeklyRecon.transferMissingProofCount > 0
              ? 'Verifikasi ditahan sampai bukti transfer diunggah'
              : 'Seluruh transfer memiliki lampiran bukti'}
          </p>
        </div>

        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
          <p className="text-[11px] text-slate-500">
            Mutasi Rek. Koran ({weeklyRecon.totalStatementCount} baris)
          </p>
          <p className="text-sm num-amount font-bold text-slate-900 mt-1">
            {formatIDR(weeklyRecon.totalStatementNet)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Belum tercatat di buku: {weeklyRecon.unmatchedStatementCount} baris
          </p>
        </div>

        <div
          className={`p-3.5 rounded-lg border ${
            weeklyRecon.netDifference !== 0
              ? 'bg-red-50 border-red-200'
              : 'bg-[#0B1F3A] border-[#0B1F3A] text-white'
          }`}
        >
          <p
            className={`text-[11px] font-semibold ${
              weeklyRecon.netDifference !== 0 ? 'text-red-800' : 'text-slate-300'
            }`}
          >
            Selisih Rek. Koran vs Buku
          </p>
          <p
            className={`text-sm num-amount font-bold mt-1 ${
              weeklyRecon.netDifference !== 0 ? 'text-red-700' : 'text-white'
            }`}
          >
            {formatIDR(weeklyRecon.netDifference)}
          </p>
          <p
            className={`text-[11px] mt-0.5 ${
              weeklyRecon.netDifference !== 0 ? 'text-red-700' : 'text-slate-300'
            }`}
          >
            {weeklyRecon.netDifference !== 0
              ? 'Cek mutasi belum cocok / biaya admin bank'
              : 'Mutasi buku & rekening koran seimbang'}
          </p>
        </div>
      </div>

      {/* Auto-Match Suggestion Callout (hanya bulan terbuka: pencocokan
          menyentuh transaksi, dan periode tertutup terkunci) */}
      {canRecord && !monthLocked && weeklyRecon.suggestions.length > 0 && (
        <div className="px-4 py-3 rounded-lg bg-blue-50 border border-blue-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-800">
          <div className="flex items-start gap-2">
            <Sparkles className="w-4 h-4 text-[#0F3D73] shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Sistem menemukan <strong>{weeklyRecon.suggestions.length} pasangan mutasi</strong> dengan nominal
              dan tanggal identik antara Rekening Koran dan Buku Bank.
            </span>
          </div>
          <button
            type="button"
            onClick={() => void onAutoMatchAll()}
            className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0F3D73] hover:bg-[#0B2D56] rounded-md whitespace-nowrap shrink-0"
          >
            Cocokkan Semua Saran ({weeklyRecon.suggestions.length})
          </button>
        </div>
      )}

      {/* Panel 1: Verifikasi Transfer & Buku Bank */}
      <div className="space-y-2.5">
        <div>
          <h4 className="text-sm font-bold text-slate-900">
            1. Verifikasi Bukti Transfer &amp; Mutasi Buku Bank ({bankBookTxs.length})
          </h4>

        </div>
        <div className="hidden xl:block overflow-x-auto border border-slate-200 rounded-lg">
          <TableScrollHint hideFrom="xl" className="px-2.5 pt-2" />
          <table className="w-full min-w-[760px] text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-2.5 px-2.5 whitespace-nowrap">Tanggal &amp; Ref</th>
                <th className="py-2.5 px-2.5">Uraian &amp; Rekening</th>
                <th className="py-2.5 px-2.5 whitespace-nowrap">Bukti Transfer</th>
                <th className="py-2.5 px-2.5 whitespace-nowrap">Status Rekonsiliasi</th>
                <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Nominal</th>
                {canRecord && <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Verifikasi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {bankBookTxs.map((tx) => {
                const hasProof = hasProofAttachment(tx);
                const verifyCheck = canVerifyBankTransfer(tx);
                return (
                  <tr key={tx.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-2.5 font-mono whitespace-nowrap">
                      <p className="text-slate-700">{formatDateID(tx.date)}</p>
                      <p className="text-[11px] text-slate-500 num-ref">{tx.referenceNo}</p>
                    </td>
                    <td className="py-2.5 px-2.5 min-w-[200px]">
                      <p className="font-semibold text-slate-900">{tx.categoryName}</p>
                      <p className="text-slate-600 leading-snug">{tx.description}</p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        {tx.fundSourceName || 'Rekening Bank'} · {tx.paymentMethod.toUpperCase()}
                      </p>
                    </td>
                    <td className="py-2.5 px-2.5 whitespace-nowrap">
                      {hasProof ? (
                        <button
                          type="button"
                          onClick={() => onPreviewProof(tx)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#0F3D73] bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded"
                        >
                          <Eye className="w-3 h-3" aria-hidden="true" />
                          Lihat Bukti
                        </button>
                      ) : (
                        <div className="flex flex-col items-start gap-1">
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded">
                            Belum Ada Bukti
                          </span>
                          {canRecord && (
                            <button
                              type="button"
                              onClick={() => onAttachProof(tx)}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0F3D73] hover:underline"
                            >
                              <ImagePlus className="w-3 h-3" aria-hidden="true" />
                              Lampirkan Bukti Transfer
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-2.5 whitespace-nowrap">
                      {tx.bankReconciled ? (
                        <div>
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            Cocok Rek. Koran
                          </span>
                          {tx.bankStatementRef && (
                            <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                              Ref: {tx.bankStatementRef}
                            </p>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-500">Belum Dicocokkan</span>
                      )}
                    </td>
                    <td
                      className={`py-2.5 px-2.5 text-right num-amount font-semibold whitespace-nowrap ${
                        tx.type === 'pemasukan' ? 'text-emerald-700' : 'text-slate-700'
                      }`}
                    >
                      {tx.type === 'pemasukan' ? '+' : '-'}
                      {formatIDR(tx.amount)}
                    </td>
                    {canRecord && (
                      <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                        {tx.bankReconciled ? (
                          <button
                            type="button"
                            onClick={() => void toggleBankReconciled(tx.id, false)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 bg-white hover:bg-slate-50 border border-slate-300 rounded"
                          >
                            <Link2Off className="w-3 h-3" aria-hidden="true" />
                            Lepas
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void toggleBankReconciled(tx.id, true)}
                            title={
                              verifyCheck.ok
                                ? 'Tandai cocok dengan mutasi bank'
                                : verifyCheck.error
                            }
                            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded transition-colors ${
                              verifyCheck.ok
                                ? 'text-white bg-[#0B1F3A] hover:bg-[#142F54]'
                                : 'text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-300'
                            }`}
                          >
                            <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                            {verifyCheck.ok ? 'Verifikasi' : 'Butuh Bukti'}
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
              {bankBookTxs.length === 0 && (
                <tr>
                  <td colSpan={canRecord ? 6 : 5} className="py-8 text-center text-slate-500">
                    Belum ada transaksi transfer/rekening bank pada {formatMonthLabel(selectedMonth)}.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="xl:hidden space-y-2">
          {bankBookTxs.map((tx) => {
            const hasProof = hasProofAttachment(tx);
            const verifyCheck = canVerifyBankTransfer(tx);
            return (
              <div key={tx.id} className="rounded-lg border border-slate-200 bg-white p-3 space-y-2 min-w-0">
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="min-w-0">
                    <p className="font-semibold text-xs text-slate-900 truncate">{tx.categoryName}</p>
                    <p className="text-[11px] text-slate-600 leading-snug">{tx.description}</p>
                    <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                      {formatDateID(tx.date)} · {tx.referenceNo}
                    </p>
                    <p className="text-[11px] text-slate-400">{tx.fundSourceName || 'Rekening Bank'} · {tx.paymentMethod.toUpperCase()}</p>
                  </div>
                  <p className={'num-amount text-sm font-bold whitespace-nowrap ' + (tx.type === 'pemasukan' ? 'text-emerald-700' : 'text-slate-700')}>
                    {tx.type === 'pemasukan' ? '+' : '-'}{formatIDR(tx.amount)}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {tx.bankReconciled ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />Cocok Rek. Koran
                    </span>
                  ) : (
                    <span className="text-[11px] text-slate-500">Belum Dicocokkan</span>
                  )}
                  {hasProof ? (
                    <button type="button" onClick={() => onPreviewProof(tx)} className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium text-[#0F3D73] bg-slate-50 border border-slate-200 rounded min-h-[36px]">
                      <Eye className="w-3 h-3" aria-hidden="true" />Lihat Bukti
                    </button>
                  ) : (
                    canRecord && <button type="button" onClick={() => onAttachProof(tx)} className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold text-[#0F3D73] min-h-[36px]">
                      <ImagePlus className="w-3 h-3" aria-hidden="true" />Lampirkan Bukti
                    </button>
                  )}
                  {canRecord && (
                    tx.bankReconciled ? (
                      <button type="button" onClick={() => void toggleBankReconciled(tx.id, false)} className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium text-slate-600 border border-slate-300 rounded min-h-[36px]">
                        <Link2Off className="w-3 h-3" aria-hidden="true" />Lepas
                      </button>
                    ) : (
                      <button type="button" onClick={() => void toggleBankReconciled(tx.id, true)} className={'inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold rounded min-h-[36px] ' + (verifyCheck.ok ? 'text-white bg-[#0B1F3A]' : 'text-amber-900 bg-amber-100 border border-amber-300')}>
                        <ShieldCheck className="w-3 h-3" aria-hidden="true" />{verifyCheck.ok ? 'Verifikasi' : 'Butuh Bukti'}
                      </button>
                    )
                  )}
                </div>
              </div>
            );
          })}
          {bankBookTxs.length === 0 && (
            <p className="py-6 text-center text-xs text-slate-500">
              Belum ada transaksi transfer/rekening bank pada {formatMonthLabel(selectedMonth)}.
            </p>
          )}
        </div>
      </div>

      {/* Panel 2: Mutasi Rekening Koran Bank */}
      <div className="space-y-2.5">
        <div>
          <h4 className="text-sm font-bold text-slate-900">
            2. Mutasi Rekening Koran Bank vs Buku Pembantu Bank ({periodBankStatements.length})
          </h4>
          <p className="text-xs text-slate-500">
            Impor atau input baris mutasi dari e-Banking / rekening koran mingguan untuk menemukan transfer
            yang belum dicatat atau biaya administrasi bank.
          </p>
        </div>
        <div className="hidden xl:block overflow-x-auto border border-slate-200 rounded-lg">
          <TableScrollHint hideFrom="xl" className="px-2.5 pt-2" />
          <table className="w-full min-w-[760px] text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-2.5 px-2.5 whitespace-nowrap">Tanggal &amp; Ref Bank</th>
                <th className="py-2.5 px-2.5">Rekening &amp; Uraian Rek. Koran</th>
                <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Nominal</th>
                <th className="py-2.5 px-2.5 whitespace-nowrap">Status Pencocokan</th>
                {canRecord && <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Tindakan</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {periodBankStatements.map((st) => {
                const matchedTx = st.matchedCashflowId ? cashflowById.get(st.matchedCashflowId) : undefined;
                const sug = suggestionByStmtId.get(st.id);
                const sugTx = sug ? cashflowById.get(sug.cashflowId) : undefined;
                const pickedTxId = manualMatchPick[st.id] ?? '';
                return (
                  <tr key={st.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-2.5 font-mono whitespace-nowrap">
                      <p className="text-slate-700">{formatDateID(st.date)}</p>
                      <p className="text-[11px] text-slate-500 num-ref">{st.statementRef}</p>
                    </td>
                    <td className="py-2.5 px-2.5 min-w-[200px]">
                      <p className="font-semibold text-slate-900">{st.description}</p>
                      <p className="text-[11px] text-slate-500 mt-0.5">{st.fundSourceName}</p>
                    </td>
                    <td
                      className={`py-2.5 px-2.5 text-right num-amount font-semibold whitespace-nowrap ${
                        st.type === 'pemasukan' ? 'text-emerald-700' : 'text-slate-700'
                      }`}
                    >
                      {st.type === 'pemasukan' ? '+' : '-'}
                      {formatIDR(st.amount)}
                    </td>
                    <td className="py-2.5 px-2.5 whitespace-nowrap">
                      {matchedTx ? (
                        <div>
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            Cocok: {matchedTx.referenceNo}
                          </span>
                          <p className="text-[11px] text-slate-500 truncate max-w-[180px]">
                            {matchedTx.categoryName}
                          </p>
                        </div>
                      ) : sugTx ? (
                        <div className="text-[#0F3D73]">
                          <span className="font-semibold">Saran: {sugTx.referenceNo}</span>
                          <p className="text-[11px] text-slate-500">
                            Nominal sama · selisih {sug?.dateDiffDays ?? 0} hr
                          </p>
                        </div>
                      ) : (
                        <span className="font-semibold text-red-700">Belum Tercatat di Buku</span>
                      )}
                    </td>
                    {canRecord && (
                      <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          {matchedTx ? (
                            <button
                              type="button"
                              onClick={() => void unmatchBankStatement(st.id)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 bg-white hover:bg-slate-50 border border-slate-300 rounded"
                            >
                              <Link2Off className="w-3 h-3" aria-hidden="true" />
                              Lepas
                            </button>
                          ) : (
                            <>
                              {sugTx ? (
                                <button
                                  type="button"
                                  onClick={() => void matchBankStatementToCashflow(st.id, sugTx.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded"
                                >
                                  <Link2 className="w-3 h-3" aria-hidden="true" />
                                  Cocokkan Saran
                                </button>
                              ) : (
                                <>
                                  {unreconciledVerifiedBookTxs.length > 0 && (
                                    <div className="inline-flex items-center gap-1">
                                      <select
                                        aria-label={`Pilih transaksi buku untuk ${st.statementRef}`}
                                        value={pickedTxId}
                                        onChange={(e) =>
                                          setManualMatchPick((prev) => ({
                                            ...prev,
                                            [st.id]: e.target.value,
                                          }))
                                        }
                                        className="px-2 py-1 text-[11px] bg-white border border-slate-300 rounded max-w-[140px]"
                                      >
                                        <option value="">Pilih buku...</option>
                                        {unreconciledVerifiedBookTxs.map((btx) => (
                                          <option key={btx.id} value={btx.id}>
                                            {btx.referenceNo} ({formatIDR(btx.amount)})
                                          </option>
                                        ))}
                                      </select>
                                      {pickedTxId && (
                                        <button
                                          type="button"
                                          onClick={() => void matchBankStatementToCashflow(st.id, pickedTxId)}
                                          className="px-2 py-1 text-[11px] font-semibold text-white bg-[#0B1F3A] rounded"
                                        >
                                          Cocokkan
                                        </button>
                                      )}
                                    </div>
                                  )}
                                  {!monthLocked && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        openAddModal(st.type, {
                                          amount: st.amount,
                                          date: st.date,
                                          fundSourceId: st.fundSourceId,
                                          description: st.description,
                                          referenceNo: st.statementRef,
                                          paymentMethod: 'transfer',
                                        })
                                      }
                                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-[#0F3D73] bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded"
                                    >
                                      <Plus className="w-3 h-3" aria-hidden="true" />
                                      Catat ke Buku
                                    </button>
                                  )}
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() => void deleteBankStatementMutation(st.id)}
                                aria-label={`Hapus mutasi rekening koran ${st.statementRef}`}
                                className="p-1 text-slate-400 hover:text-red-700 rounded"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
              {periodBankStatements.length === 0 && (
                <tr>
                  <td colSpan={canRecord ? 5 : 4} className="py-8 text-center text-slate-500">
                    Belum ada baris mutasi rekening koran untuk {formatMonthLabel(selectedMonth)}. Klik{' '}
                    <strong>Input / Impor Rek. Koran</strong> untuk memulai pencocokan mingguan.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="xl:hidden space-y-2">
          {periodBankStatements.map((st) => {
            const matchedTx = st.matchedCashflowId ? cashflowById.get(st.matchedCashflowId) : undefined;
            const sug = suggestionByStmtId.get(st.id);
            const sugTx = sug ? cashflowById.get(sug.cashflowId) : undefined;
            const pickedTxId = manualMatchPick[st.id] ?? '';
            return (
              <div key={st.id} className="rounded-lg border border-slate-200 bg-white p-3 space-y-2 min-w-0">
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="min-w-0">
                    <p className="font-semibold text-xs text-slate-900 truncate">{st.description}</p>
                    <p className="text-[11px] font-mono text-slate-400">
                      {formatDateID(st.date)} · {st.statementRef}
                    </p>
                    <p className="text-[11px] text-slate-400">{st.fundSourceName}</p>
                  </div>
                  <p className={'num-amount text-sm font-bold whitespace-nowrap ' + (st.type === 'pemasukan' ? 'text-emerald-700' : 'text-slate-700')}>
                    {st.type === 'pemasukan' ? '+' : '-'}{formatIDR(st.amount)}
                  </p>
                </div>
                <p className="text-[11px]">
                  {matchedTx ? (
                    <span className="font-semibold text-emerald-700">Cocok: {matchedTx.referenceNo}</span>
                  ) : sugTx ? (
                    <span className="text-[#0F3D73] font-semibold">Saran: {sugTx.referenceNo} ({sug?.dateDiffDays ?? 0} hr)</span>
                  ) : (
                    <span className="font-semibold text-red-700">Belum Tercatat di Buku</span>
                  )}
                </p>
                {canRecord && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {matchedTx ? (
                      <button type="button" onClick={() => void unmatchBankStatement(st.id)} className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium text-slate-600 border border-slate-300 rounded min-h-[36px]">
                        <Link2Off className="w-3 h-3" aria-hidden="true" />Lepas
                      </button>
                    ) : (
                      <>
                        {sugTx ? (
                          <button type="button" onClick={() => void matchBankStatementToCashflow(st.id, sugTx.id)} className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-emerald-700 rounded min-h-[36px]">
                            <Link2 className="w-3 h-3" aria-hidden="true" />Cocokkan Saran
                          </button>
                        ) : (
                          <>
                            {unreconciledVerifiedBookTxs.length > 0 && (
                              <>
                                <select
                                  aria-label={"Pilih transaksi buku untuk " + st.statementRef}
                                  value={pickedTxId}
                                  onChange={(e) => setManualMatchPick((prev) => ({ ...prev, [st.id]: e.target.value }))}
                                  className="px-2 py-1.5 text-[11px] bg-white border border-slate-300 rounded max-w-[170px] min-h-[36px]"
                                >
                                  <option value="">Pilih buku...</option>
                                  {unreconciledVerifiedBookTxs.map((btx) => (
                                    <option key={btx.id} value={btx.id}>
                                      {btx.referenceNo} ({formatIDR(btx.amount)})
                                    </option>
                                  ))}
                                </select>
                                {pickedTxId && (
                                  <button type="button" onClick={() => void matchBankStatementToCashflow(st.id, pickedTxId)} className="px-2.5 py-1.5 text-[11px] font-semibold text-white bg-[#0B1F3A] rounded min-h-[36px]">
                                    Cocokkan
                                  </button>
                                )}
                              </>
                            )}
                            {!monthLocked && (
                              <button
                                type="button"
                                onClick={() => openAddModal(st.type, { amount: st.amount, date: st.date, fundSourceId: st.fundSourceId, description: st.description, referenceNo: st.statementRef, paymentMethod: 'transfer' })}
                                className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold text-[#0F3D73] bg-slate-50 border border-slate-300 rounded min-h-[36px]"
                              >
                                <Plus className="w-3 h-3" aria-hidden="true" />Catat ke Buku
                              </button>
                            )}
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => void deleteBankStatementMutation(st.id)}
                          aria-label={"Hapus mutasi rekening koran " + st.statementRef}
                          className="p-2 text-slate-400 hover:text-red-700 rounded min-h-[36px] min-w-[36px]"
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {periodBankStatements.length === 0 && (
            <p className="py-6 text-center text-xs text-slate-500">
              Belum ada baris mutasi rekening koran untuk {formatMonthLabel(selectedMonth)}.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
