import React, { useMemo, useState } from 'react';
import { Building2, Download, Pencil, Plus, Search, Trash2, Upload, UserPlus, X } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import {
  Cadet,
  CadetMajor,
  CadetStatus,
  DEFAULT_CADET_MAJORS,
  GradeLevel,
  SchoolClass,
  cadetCohortLabel,
} from '../types/finance';
import { maskPhoneNumber } from '../utils/crypto';
import { canPerformAction, effectiveMajorNames } from '../utils/financeRules';
import {
  buildCadetImportTemplate,
  parseCadetCsv,
  validateCadetImport,
  type CadetImportResult,
} from '../utils/cadetImport';
import { TableScrollHint } from './TableScrollHint';

const STATUS_LABELS: Record<CadetStatus, string> = {
  aktif: 'Aktif',
  pkl_kapal: 'PKL di Kapal',
  pindah: 'Pindah Sekolah',
  lulus: 'Lulus',
};

export function MasterDataView() {
  const {
    currentUser,
    classes,
    majors,
    cadets,
    dataWindow,
    loadMoreData,
    loadAllData,
    addClass,
    updateClass,
    toggleClassActive,
    deleteClass,
    renameMajor,
    addMajor,
    addCadet,
    importCadets,
    updateCadet,
    deleteCadet,
  } = useFinance();

  const [subTab, setSubTab] = useState<'taruna' | 'kelas' | 'kompetensi'>('taruna');
  const [newMajorName, setNewMajorName] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  // Cadet modal state (Add / Edit)
  const [showCadetModal, setShowCadetModal] = useState(false);
  const [editingCadet, setEditingCadet] = useState<Cadet | null>(null);
  const [cNisn, setCNisn] = useState('');
  const [cEntryYear, setCEntryYear] = useState(String(new Date().getFullYear()));
  const [cName, setCName] = useState('');
  const [cClassId, setCClassId] = useState('');
  const [cMajor, setCMajor] = useState<CadetMajor>('Nautika Kapal Niaga');
  const [cGuardian, setCGuardian] = useState('');
  const [cPhone, setCPhone] = useState('');
  const [cStatus, setCStatus] = useState<CadetStatus>('aktif');

  // Import massal taruna dari CSV
  const [showImportModal, setShowImportModal] = useState(false);
  const [importText, setImportText] = useState('');
  const [importResult, setImportResult] = useState<CadetImportResult | null>(null);
  const [importing, setImporting] = useState(false);

  // Class modal state (Add / Edit)
  const [showClassModal, setShowClassModal] = useState(false);
  const [editingClass, setEditingClass] = useState<SchoolClass | null>(null);
  const [clsName, setClsName] = useState('');
  const [clsGrade, setClsGrade] = useState<GradeLevel>('X');
  const [clsMajor, setClsMajor] = useState<CadetMajor>('Nautika Kapal Niaga');
  const [clsHomeroom, setClsHomeroom] = useState('');
  const [clsYear, setClsYear] = useState('2026/2027');

  // Kompetensi keahlian modal state (rename in one go)
  const [editingMajor, setEditingMajor] = useState<string | null>(null);
  const [majorName, setMajorName] = useState('');
  const [savingMajor, setSavingMajor] = useState(false);

  const canManageMaster = currentUser
    ? canPerformAction(currentUser.role, 'manage_master_data')
    : false;

  const activeClasses = useMemo(
    () =>
      classes
        .filter((c) => c.active)
        .sort((a, b) => a.gradeLevel.localeCompare(b.gradeLevel) || a.name.localeCompare(b.name)),
    [classes]
  );

  const cadetCountByClass = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of cadets) {
      const key = c.classId || c.className;
      map.set(key, (map.get(key) ?? 0) + 1);
      if (c.className && c.className !== key) {
        map.set(c.className, (map.get(c.className) ?? 0) + 1);
      }
    }
    return map;
  }, [cadets]);

  const filteredCadets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return cadets
      .filter((c) => {
        if (
          q &&
          !c.fullName.toLowerCase().includes(q) &&
          !c.nisn.toLowerCase().includes(q) &&
          !c.className.toLowerCase().includes(q) &&
          !c.major.toLowerCase().includes(q) &&
          !c.guardianName.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.className.localeCompare(b.className) || a.fullName.localeCompare(b.fullName));
  }, [cadets, searchQuery]);

  const filteredClasses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return classes
      .filter((cls) => {
        if (
          q &&
          !cls.name.toLowerCase().includes(q) &&
          !cls.major.toLowerCase().includes(q) &&
          !cls.homeroomTeacher.toLowerCase().includes(q) &&
          !cls.academicYear.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.gradeLevel.localeCompare(b.gradeLevel) || a.name.localeCompare(b.name));
  }, [classes, searchQuery]);

  const majorRows = useMemo(() => {
    const registered = new Set(majors.map((m) => m.name.trim()).filter(Boolean));
    const map = new Map<string, { classes: number; cadets: number; terdaftar: boolean }>();
    // Seeded dari daftar sah (registry ∪ bawaan ∪ terpakai) agar kompetensi baru
    // yang belum dipakai kelas mana pun tetap tampil dan bisa dipilih untuk kelas.
    for (const name of effectiveMajorNames(majors, classes, cadets)) {
      map.set(name, { classes: 0, cadets: 0, terdaftar: registered.has(name) });
    }
    for (const cls of classes) {
      if (!cls.major) continue;
      const row = map.get(cls.major) ?? { classes: 0, cadets: 0, terdaftar: registered.has(cls.major) };
      row.classes += 1;
      map.set(cls.major, row);
    }
    for (const cadet of cadets) {
      if (!cadet.major) continue;
      const row = map.get(cadet.major) ?? { classes: 0, cadets: 0, terdaftar: registered.has(cadet.major) };
      row.cadets += 1;
      map.set(cadet.major, row);
    }
    return [...map.entries()]
      .map(([name, counts]) => ({ name, ...counts }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [classes, cadets, majors]);

  const majorOptions = useMemo(() => {
    const names = new Set<string>();
    for (const row of majorRows) names.add(row.name);
    if (cMajor) names.add(cMajor);
    if (clsMajor) names.add(clsMajor);
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [majorRows, cMajor, clsMajor]);

  const filteredMajors = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return majorRows.filter((row) => !q || row.name.toLowerCase().includes(q));
  }, [majorRows, searchQuery]);

  const openAddCadetModal = () => {
    const defaultClass = activeClasses[0] ?? classes[0];
    setEditingCadet(null);
    setCNisn('');
    setCEntryYear(String(new Date().getFullYear()));
    setCName('');
    setCClassId(defaultClass?.id ?? '');
    setCMajor(defaultClass?.major ?? majorOptions[0] ?? DEFAULT_CADET_MAJORS[0]);
    setCGuardian('');
    setCPhone('');
    setCStatus('aktif');
    setShowCadetModal(true);
  };

  const openEditCadetModal = (cadet: Cadet) => {
    const matchedClass =
      classes.find((cls) => cls.id === cadet.classId) ??
      classes.find((cls) => cls.name === cadet.className);
    setEditingCadet(cadet);
    setCNisn(cadet.nisn);
    setCEntryYear(cadet.entryYear ? String(cadet.entryYear) : '');
    setCName(cadet.fullName);
    setCClassId(matchedClass?.id ?? '');
    setCMajor(cadet.major);
    setCGuardian(cadet.guardianName);
    setCPhone('');
    setCStatus(cadet.status);
    setShowCadetModal(true);
  };

  const handleClassSelectionChange = (nextClassId: string) => {
    setCClassId(nextClassId);
    const chosen = classes.find((cls) => cls.id === nextClassId);
    if (chosen) {
      setCMajor(chosen.major);
    }
  };

  const runImportCheck = (text: string) => {
    setImportText(text);
    if (!text.trim()) {
      setImportResult(null);
      return;
    }
    const existingNisns = new Set(cadets.map((c) => c.nisn));
    setImportResult(validateCadetImport(parseCadetCsv(text), classes, existingNisns));
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    runImportCheck(await file.text());
  };

  const handleDownloadTemplate = () => {
    const blob = new Blob([buildCadetImportTemplate()], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'template-impor-taruna.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleConfirmImport = async () => {
    if (!importResult || importResult.valid.length === 0 || importing) return;
    setImporting(true);
    const count = await importCadets(importResult.valid);
    setImporting(false);
    if (count > 0) {
      setShowImportModal(false);
      setImportText('');
      setImportResult(null);
    }
  };

  const handleCadetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const entryYear = Number(cEntryYear);
    if (!Number.isInteger(entryYear) || entryYear < 2000 || entryYear > 2100) return;
    const selectedClass = classes.find((cls) => cls.id === cClassId);
    const resolvedClassName = selectedClass?.name ?? editingCadet?.className ?? '';
    const resolvedClassId = selectedClass?.id ?? editingCadet?.classId ?? '';

    const ok = editingCadet
      ? await updateCadet(editingCadet.id, {
          nisn: cNisn,
          fullName: cName,
          classId: resolvedClassId,
          className: resolvedClassName,
          major: cMajor,
          guardianName: cGuardian,
          guardianPhone: cPhone.trim() || undefined,
          entryYear,
          status: cStatus,
        })
      : await addCadet({
          nisn: cNisn,
          fullName: cName,
          classId: resolvedClassId,
          className: resolvedClassName,
          major: cMajor,
          guardianName: cGuardian,
          guardianPhone: cPhone,
          entryYear,
          status: cStatus,
        });

    if (ok) {
      setShowCadetModal(false);
    }
  };

  const openAddClassModal = () => {
    setEditingClass(null);
    setClsName('');
    setClsGrade('X');
    setClsMajor(majorOptions[0] ?? DEFAULT_CADET_MAJORS[0]);
    setClsHomeroom('');
    setClsYear('2026/2027');
    setShowClassModal(true);
  };

  const openEditClassModal = (cls: SchoolClass) => {
    setEditingClass(cls);
    setClsName(cls.name);
    setClsGrade(cls.gradeLevel);
    setClsMajor(cls.major);
    setClsHomeroom(cls.homeroomTeacher);
    setClsYear(cls.academicYear);
    setShowClassModal(true);
  };

  const handleClassSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      name: clsName,
      gradeLevel: clsGrade,
      major: clsMajor,
      homeroomTeacher: clsHomeroom,
      academicYear: clsYear,
    };
    const ok = editingClass
      ? await updateClass(editingClass.id, payload)
      : await addClass(payload);

    if (ok) {
      setShowClassModal(false);
    }
  };

  const handleAddMajorSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await addMajor(newMajorName);
    if (ok) setNewMajorName('');
  };

  const openRenameMajorModal = (major: string) => {
    setEditingMajor(major);
    setMajorName(major);
    setSavingMajor(false);
  };

  const handleRenameMajorSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMajor) return;
    setSavingMajor(true);
    const ok = await renameMajor(editingMajor, majorName);
    setSavingMajor(false);
    if (ok) setEditingMajor(null);
  };

  return (
    <div className="space-y-6">
      {dataWindow.truncated.includes('cadets') && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          <span>Daftar taruna hanya menampilkan {dataWindow.loaded.cadets ?? 0} taruna terbaru.</span>
          <div className="flex gap-2">
            <button type="button" onClick={() => loadMoreData('cadets')} className="rounded border border-amber-400 px-3 py-1.5 font-semibold">Muat lebih banyak</button>
            <button type="button" onClick={() => loadAllData()} className="rounded bg-amber-700 px-3 py-1.5 font-semibold text-white">Muat semua</button>
          </div>
        </div>
      )}
      {/* Overview Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Total Taruna Terdaftar</p>
          <p className="text-2xl font-bold num-amount text-slate-900 mt-1.5">
            {cadets.length} Taruna
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {cadets.filter((c) => c.status === 'aktif' || c.status === 'pkl_kapal').length} aktif / PKL di kapal
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Total Rombongan Kelas</p>
          <p className="text-2xl font-bold num-amount text-[#0F3D73] mt-1.5">
            {classes.length} Kelas
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {activeClasses.length} kelas aktif tahun ajaran berjalan
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Wewenang Pengelolaan</p>
          <p className="text-sm font-bold text-slate-900 mt-2">Admin Sistem</p>

        </div>
      </section>

      {/* Main Master Data Panel */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-200">
          <div className="flex w-full max-w-full flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setSubTab('taruna')}
              className={`flex-1 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                subTab === 'taruna' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Master Data Taruna ({cadets.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('kelas')}
              className={`flex-1 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                subTab === 'kelas' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Master Data Kelas ({classes.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('kompetensi')}
              className={`flex-1 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                subTab === 'kompetensi' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Kompetensi Keahlian ({majorRows.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canManageMaster && subTab === 'taruna' && (
              <>
              <button
                type="button"
                onClick={() => setShowImportModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                <Upload className="w-4 h-4" aria-hidden="true" />
                Impor Massal
              </button>
              <button
                type="button"
                onClick={openAddCadetModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <UserPlus className="w-4 h-4" aria-hidden="true" />
                Tambah Taruna
              </button>
              </>
            )}
            {canManageMaster && subTab === 'kelas' && (
              <button
                type="button"
                onClick={openAddClassModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                Tambah Kelas
              </button>
            )}
          </div>
        </div>

        {!canManageMaster && (
          <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-4 py-3 mt-4">
            Mode baca-saja: pengelolaan master data taruna dan kelas dilakukan oleh Admin Sistem. Silakan hubungi Admin apabila ada taruna baru, perubahan kelas, atau penambahan rombongan belajar.
          </p>
        )}

        {/* Search Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-4">
          <p className="text-xs text-slate-500">
            {subTab === 'taruna'
              ? 'Data induk taruna; kontak wali murid terpisah dan tidak dapat dibaca Auditor.'
              : subTab === 'kompetensi'
                ? 'Daftar kompetensi keahlian beserta jumlah kelas dan taruna. Ubah nama di sini akan memperbarui semua kelas dan taruna terkait.'
                : 'Daftar rombongan kelas, tingkat, kompetensi keahlian, dan wali kelas.'}
          </p>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                subTab === 'taruna'
                  ? 'Cari nama taruna, NISN, kelas...'
                  : subTab === 'kompetensi'
                    ? 'Cari kompetensi keahlian...'
                    : 'Cari nama kelas, wali kelas...'
              }
              aria-label="Cari master data"
              className="pl-9 pr-3 py-2 text-xs w-full sm:w-64 bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
            />
          </div>
        </div>

        {/* TAB 1: Master Data Taruna */}
        {subTab === 'taruna' && (
          <div className="overflow-x-auto">
            <TableScrollHint />
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-y border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-2.5">Taruna</th>
                  <th className="py-3 px-2.5 whitespace-nowrap">Kelas</th>
                  <th className="py-3 px-2.5 whitespace-nowrap">Angkatan</th>
                  <th className="py-3 px-2.5">Kompetensi Keahlian</th>
                  <th className="py-3 px-2.5">Wali Murid & WA</th>
                  <th className="py-3 px-2.5 whitespace-nowrap">Status</th>
                  {canManageMaster && <th className="py-3 px-2.5 text-right whitespace-nowrap">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredCadets.map((cadet) => (
                  <tr key={cadet.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-2.5">
                      <p className="font-semibold text-slate-900 leading-snug">{cadet.fullName}</p>
                      <p className="text-xs font-mono text-slate-500 mt-0.5">{cadet.nisn}</p>
                    </td>
                    <td className="py-3 px-2.5 text-xs font-mono font-medium text-slate-800 whitespace-nowrap">
                      {cadet.className}
                    </td>
                    <td className="py-3 px-2.5 text-xs text-slate-700 whitespace-nowrap">
                      {cadet.entryYear ? `${cadetCohortLabel(cadet.entryYear)} · ${cadet.entryYear}` : 'Tahun masuk belum diisi'}
                    </td>
                    <td className="py-3 px-2.5 text-xs text-slate-700 whitespace-nowrap">
                      {cadet.major}
                    </td>
                    <td className="py-3 px-2.5">
                      <p className="font-medium text-slate-900 text-xs leading-snug">{cadet.guardianName}</p>
                      <p className="text-xs font-mono text-slate-500 mt-0.5">
                        {cadet.guardianPhonePlain
                          ? `${maskPhoneNumber(cadet.guardianPhonePlain)} · terkunci`
                          : 'Tidak berhak melihat nomor'}
                      </p>
                    </td>
                    <td className="py-3 px-2.5 text-xs whitespace-nowrap">
                      <span
                        className={`font-semibold ${
                          cadet.status === 'aktif'
                            ? 'text-emerald-700'
                            : cadet.status === 'pkl_kapal'
                              ? 'text-[#0F3D73]'
                              : 'text-slate-600'
                        }`}
                      >
                        {STATUS_LABELS[cadet.status]}
                      </span>
                    </td>
                    {canManageMaster && (
                      <td className="py-3 px-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openEditCadetModal(cadet)}
                            aria-label={`Ubah data taruna ${cadet.fullName}`}
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-[#0F3D73] hover:bg-slate-100 rounded-md transition-colors"
                          >
                            <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                            Ubah
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteCadet(cadet.id)}
                            aria-label={`Hapus taruna ${cadet.fullName}`}
                            className="p-1.5 text-slate-400 hover:text-red-700 rounded-md transition-colors"
                          >
                            <Trash2 className="w-4 h-4" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
                {filteredCadets.length === 0 && (
                  <tr>
                    <td colSpan={canManageMaster ? 6 : 5} className="py-10 text-center text-sm text-slate-500">
                      Tidak ada data taruna yang sesuai dengan pencarian.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* TAB 2: Master Data Kelas */}
        {subTab === 'kelas' && (
          <div className="overflow-x-auto">
            <TableScrollHint />
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-y border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-2.5 whitespace-nowrap">Nama Kelas</th>
                  <th className="py-3 px-2.5 whitespace-nowrap">Tingkat</th>
                  <th className="py-3 px-2.5">Kompetensi Keahlian</th>
                  <th className="py-3 px-2.5">Wali Kelas</th>
                  <th className="py-3 px-2.5 whitespace-nowrap">Tahun Ajaran</th>
                  <th className="py-3 px-2.5 text-right whitespace-nowrap">Taruna</th>
                  <th className="py-3 px-2.5 whitespace-nowrap">Status</th>
                  {canManageMaster && <th className="py-3 px-2.5 text-right whitespace-nowrap">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredClasses.map((cls) => {
                  const memberCount = cadetCountByClass.get(cls.id) ?? cadetCountByClass.get(cls.name) ?? 0;
                  return (
                    <tr key={cls.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {cls.name}
                      </td>
                      <td className="py-3 px-2.5 text-xs font-mono text-slate-700 whitespace-nowrap">
                        Kelas {cls.gradeLevel}
                      </td>
                      <td className="py-3 px-2.5 text-xs text-slate-700 whitespace-nowrap">
                        {cls.major}
                      </td>
                      <td className="py-3 px-2.5 text-xs text-slate-800">
                        {cls.homeroomTeacher || '-'}
                      </td>
                      <td className="py-3 px-2.5 text-xs font-mono text-slate-600 whitespace-nowrap">
                        {cls.academicYear}
                      </td>
                      <td className="py-3 px-2.5 text-right text-xs num-amount font-semibold text-slate-800 whitespace-nowrap">
                        {memberCount}
                      </td>
                      <td className="py-3 px-2.5 text-xs whitespace-nowrap">
                        <span className={cls.active ? 'text-emerald-700 font-semibold' : 'text-slate-400 font-medium'}>
                          {cls.active ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </td>
                      {canManageMaster && (
                        <td className="py-3 px-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2.5">
                            <button
                              type="button"
                              onClick={() => openEditClassModal(cls)}
                              aria-label={`Ubah kelas ${cls.name}`}
                              className="text-xs font-semibold text-[#0F3D73] hover:underline"
                            >
                              Ubah
                            </button>
                            <button
                              type="button"
                              onClick={() => void toggleClassActive(cls.id)}
                              className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
                            >
                              {cls.active ? 'Nonaktifkan' : 'Aktifkan'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void deleteClass(cls.id)}
                              aria-label={`Hapus kelas ${cls.name}`}
                              className="p-1 text-slate-400 hover:text-red-700 rounded transition-colors"
                            >
                              <Trash2 className="w-4 h-4" aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
                {filteredClasses.length === 0 && (
                  <tr>
                    <td colSpan={canManageMaster ? 8 : 7} className="py-10 text-center text-sm text-slate-500">
                      Belum ada master data kelas yang sesuai.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        {/* TAB 3: Kompetensi Keahlian */}
        {subTab === 'kompetensi' && (
          <>
            {canManageMaster && (
              <form onSubmit={handleAddMajorSubmit} className="flex flex-wrap items-end gap-2 pb-4">
                <div className="min-w-56 flex-1 sm:max-w-sm">
                  <label htmlFor="new-major-name" className="block text-xs font-semibold text-slate-700 mb-1">
                    Kompetensi keahlian baru
                  </label>
                  <input
                    id="new-major-name"
                    value={newMajorName}
                    onChange={(e) => setNewMajorName(e.target.value)}
                    maxLength={60}
                    placeholder="Mis. Budidaya Perikanan"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-semibold text-white bg-[#0F3D73] hover:bg-[#0d335f] rounded-lg transition-colors"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  Tambah Kompetensi
                </button>
                <p className="w-full text-xs text-slate-500">
                  Kompetensi harus terdaftar di sini dulu sebelum dapat dipakai untuk membuat kelas baru.
                </p>
              </form>
            )}
          <div className="overflow-x-auto">
            <TableScrollHint />
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-y border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-2.5">Kompetensi Keahlian</th>
                  <th className="py-3 px-2.5 text-right whitespace-nowrap">Kelas</th>
                  <th className="py-3 px-2.5 text-right whitespace-nowrap">Taruna</th>
                  {canManageMaster && <th className="py-3 px-2.5 text-right whitespace-nowrap">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredMajors.map((row) => (
                  <tr key={row.name} className="hover:bg-slate-50/70">
                    <td className="py-3 px-2.5 font-semibold text-slate-900">{row.name}</td>
                    <td className="py-3 px-2.5 text-right text-xs num-amount text-slate-700 whitespace-nowrap">
                      {row.classes}
                    </td>
                    <td className="py-3 px-2.5 text-right text-xs num-amount text-slate-700 whitespace-nowrap">
                      {row.cadets}
                    </td>
                    {canManageMaster && (
                      <td className="py-3 px-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openRenameMajorModal(row.name)}
                          aria-label={`Ubah nama kompetensi keahlian ${row.name}`}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-[#0F3D73] hover:bg-slate-100 rounded-md transition-colors"
                        >
                          <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                          Ubah Nama
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
                {filteredMajors.length === 0 && (
                  <tr>
                    <td colSpan={canManageMaster ? 4 : 3} className="py-10 text-center text-sm text-slate-500">
                      Belum ada kompetensi keahlian yang sesuai.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          </>
        )}
      </section>
      {showCadetModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-master-cadet-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 id="modal-master-cadet-title" className="text-base font-bold text-slate-900">
                {editingCadet ? 'Ubah Data Master Taruna' : 'Tambah Data Taruna Baru'}
              </h3>
              <button
                type="button"
                onClick={() => setShowCadetModal(false)}
                aria-label="Tutup dialog data taruna"
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <form onSubmit={handleCadetSubmit} className="mt-4 space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="mc-nisn" className="block text-xs font-semibold text-slate-700 mb-1">
                    NISN Taruna
                  </label>
                  <input
                    id="mc-nisn"
                    required
                    value={cNisn}
                    onChange={(e) => setCNisn(e.target.value)}
                    placeholder="1234567890"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="mc-class" className="block text-xs font-semibold text-slate-700 mb-1">
                    Kelas
                  </label>
                  <select
                    id="mc-class"
                    required
                    value={cClassId}
                    onChange={(e) => handleClassSelectionChange(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">-- Pilih Kelas --</option>
                    {classes.map((cls) => (
                      <option key={cls.id} value={cls.id}>
                        {cls.name} {!cls.active ? '(Nonaktif)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="mc-entry-year" className="block text-xs font-semibold text-slate-700 mb-1">Tahun Masuk</label>
                  <input id="mc-entry-year" type="number" min="2000" max="2100" required value={cEntryYear} onChange={(e) => setCEntryYear(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono" />
                  {Number.isInteger(Number(cEntryYear)) && Number(cEntryYear) >= 2000 && Number(cEntryYear) <= 2100 && (
                    <p className="mt-1 text-xs text-slate-500">{cadetCohortLabel(Number(cEntryYear))}</p>
                  )}
                </div>
              </div>
              <div>
                <label htmlFor="mc-name" className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Lengkap Taruna
                </label>
                <input
                  id="mc-name"
                  required
                  value={cName}
                  onChange={(e) => setCName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="mc-major" className="block text-xs font-semibold text-slate-700 mb-1">
                    Kompetensi Keahlian
                  </label>
                  <select
                    id="mc-major"
                    value={cMajor}
                    onChange={(e) => setCMajor(e.target.value as CadetMajor)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {majorOptions.map((major) => (
                      <option key={major} value={major}>
                        {major}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="mc-status" className="block text-xs font-semibold text-slate-700 mb-1">
                    Status Taruna
                  </label>
                  <select
                    id="mc-status"
                    value={cStatus}
                    onChange={(e) => setCStatus(e.target.value as CadetStatus)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="aktif">Aktif</option>
                    <option value="pkl_kapal">PKL di Kapal</option>
                    <option value="pindah">Pindah Sekolah</option>
                    <option value="lulus">Lulus</option>
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="mc-guardian" className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Orang Tua / Wali Murid
                </label>
                <input
                  id="mc-guardian"
                  required
                  value={cGuardian}
                  onChange={(e) => setCGuardian(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="mc-phone" className="block text-xs font-semibold text-slate-700 mb-1">
                  Nomor WhatsApp Wali
                </label>
                <input
                  id="mc-phone"
                  placeholder={editingCadet ? 'Kosongkan jika nomor WA tetap' : '0812xxxxxxxx'}
                  value={cPhone}
                  onChange={(e) => setCPhone(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowCadetModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg"
                >
                  {editingCadet ? 'Simpan Perubahan' : 'Simpan Data Taruna'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add / Edit Class Modal */}
      {showImportModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-import-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 id="modal-import-title" className="text-base font-bold text-slate-900">
                Impor Massal Taruna (CSV)
              </h3>
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                aria-label="Tutup dialog impor massal"
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <p className="mt-3 text-xs text-slate-600 leading-relaxed">
              Kolom wajib: <strong>NISN</strong> (10 digit), <strong>Nama</strong>, <strong>Kelas</strong> (harus sudah ada di tab Kelas), <strong>Wali</strong>.
              Opsional: Tahun Masuk, No WhatsApp Wali. Baris bermasalah ditolak dan dilaporkan di bawah —
              baris valid tetap bisa diimpor.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                <Download className="w-4 h-4" aria-hidden="true" />
                Unduh Template CSV
              </button>
              <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer">
                <Upload className="w-4 h-4" aria-hidden="true" />
                Pilih File CSV
                <input type="file" accept=".csv,text/csv" className="hidden" onChange={handleImportFile} />
              </label>
            </div>
            <label htmlFor="import-csv-text" className="block text-xs font-semibold text-slate-700 mt-4 mb-1">
              Atau tempel isi CSV di sini
            </label>
            <textarea
              id="import-csv-text"
              value={importText}
              onChange={(e) => runImportCheck(e.target.value)}
              rows={6}
              placeholder={'NISN,Nama,Kelas,Tahun Masuk,Wali,No WhatsApp Wali\n1234567890,Nama Taruna,XII NKN-A,2024,Nama Wali,081234567890'}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
            />
            {importResult && (
              <div className="mt-3 space-y-2">
                <p className="text-xs text-slate-700">
                  Total baris: <strong>{importResult.total}</strong> · Valid:{' '}
                  <strong className="text-emerald-700">{importResult.valid.length}</strong> · Bermasalah:{' '}
                  <strong className="text-rose-700">{importResult.errors.length}</strong>
                </p>
                {importResult.errors.length > 0 && (
                  <ul className="max-h-36 overflow-y-auto text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 space-y-1">
                    {importResult.errors.slice(0, 20).map((err) => (
                      <li key={`${err.line}-${err.message}`}>Baris {err.line}: {err.message}</li>
                    ))}
                    {importResult.errors.length > 20 && (
                      <li>…dan {importResult.errors.length - 20} masalah lain.</li>
                    )}
                  </ul>
                )}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-4 mt-4 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmImport}
                disabled={!importResult || importResult.valid.length === 0 || importing}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {importing ? 'Mengimpor…' : `Impor ${importResult?.valid.length ?? 0} Taruna`}
              </button>
            </div>
          </div>
        </div>
      )}

      {showClassModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-master-class-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-[#0F3D73]" aria-hidden="true" />
                <h3 id="modal-master-class-title" className="text-base font-bold text-slate-900">
                  {editingClass ? 'Ubah Master Data Kelas' : 'Tambah Master Data Kelas'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowClassModal(false)}
                aria-label="Tutup dialog master kelas"
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <form onSubmit={handleClassSubmit} className="mt-4 space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="cls-name" className="block text-xs font-semibold text-slate-700 mb-1">
                    Nama Kelas
                  </label>
                  <input
                    id="cls-name"
                    required
                    maxLength={30}
                    value={clsName}
                    onChange={(e) => setClsName(e.target.value)}
                    placeholder="Mis. X TKN-B"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="cls-grade" className="block text-xs font-semibold text-slate-700 mb-1">
                    Tingkat
                  </label>
                  <select
                    id="cls-grade"
                    value={clsGrade}
                    onChange={(e) => setClsGrade(e.target.value as GradeLevel)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="X">Kelas X</option>
                    <option value="XI">Kelas XI</option>
                    <option value="XII">Kelas XII</option>
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="cls-major" className="block text-xs font-semibold text-slate-700 mb-1">
                  Kompetensi Keahlian
                </label>
                <select
                  id="cls-major"
                  value={clsMajor}
                  onChange={(e) => setClsMajor(e.target.value as CadetMajor)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {majorOptions.map((major) => (
                    <option key={major} value={major}>
                      {major}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-xs text-slate-500">
                  Belum ada kompetensi yang diinginkan? Tambahkan dulu di tab Kompetensi Keahlian.
                </p>
              </div>
              <div>
                <label htmlFor="cls-homeroom" className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Wali Kelas
                </label>
                <input
                  id="cls-homeroom"
                  maxLength={100}
                  value={clsHomeroom}
                  onChange={(e) => setClsHomeroom(e.target.value)}
                  placeholder="Mis. Capt. Hendrikus M. Pel., M.Mar"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="cls-year" className="block text-xs font-semibold text-slate-700 mb-1">
                  Tahun Ajaran
                </label>
                <input
                  id="cls-year"
                  required
                  maxLength={20}
                  value={clsYear}
                  onChange={(e) => setClsYear(e.target.value)}
                  placeholder="2026/2027"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowClassModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg"
                >
                  {editingClass ? 'Simpan Perubahan' : 'Simpan Kelas'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Rename Kompetensi Keahlian Modal */}
      {editingMajor && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-rename-major-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 id="modal-rename-major-title" className="text-base font-bold text-slate-900">
                Ubah Nama Kompetensi Keahlian
              </h3>
              <button
                type="button"
                onClick={() => setEditingMajor(null)}
                aria-label="Tutup dialog kompetensi keahlian"
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <form onSubmit={handleRenameMajorSubmit} className="mt-4 space-y-3.5">
              <div>
                <label htmlFor="major-name" className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Kompetensi Keahlian
                </label>
                <input
                  id="major-name"
                  required
                  maxLength={60}
                  value={majorName}
                  onChange={(e) => setMajorName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
                <p className="text-xs text-slate-500 mt-1">
                  Nama ini dipakai di {majorRows.find((r) => r.name === editingMajor)?.classes ?? 0} kelas dan{' '}
                  {majorRows.find((r) => r.name === editingMajor)?.cadets ?? 0} taruna. Semua akan diperbarui sekaligus.
                </p>
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditingMajor(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingMajor}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg disabled:opacity-60"
                >
                  {savingMajor ? 'Menyimpan...' : 'Simpan Nama'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
