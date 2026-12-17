import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';

const here = fileURLToPath(import.meta.url);
const root = here.replace(/[\\/]src[\\/]firestore[\\/]rulesEmulator\.test\.ts$/, '');
const SCHOOL_ID = 'SMK-MARITIM-KUPANG';

type TestEnv = Awaited<ReturnType<typeof initializeTestEnvironment>>;
let testEnv: TestEnv;

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-catatflow',
    firestore: {
      rules: readFileSync(`${root}/firestore.rules`, 'utf8'),
      host: '127.0.0.1',
      port: 8080,
    },
  });
});

after(async () => {
  await testEnv.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

function userDoc(uid: string, email: string, role: string, name: string) {
  return {
    uid,
    email,
    displayName: name,
    role,
    active: true,
    schoolId: SCHOOL_ID,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

async function seedUser(
  uid: string,
  email: string,
  role: string,
  name = 'Pengguna Uji'
) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'users', uid), userDoc(uid, email, role, name));
  });
}

function verified(uid: string, email: string) {
  return testEnv.authenticatedContext(uid, { email, email_verified: true });
}

const outsiderUid = 'outsider_uid';
const outsiderEmail = 'outsider@example.com';
const adminUid = 'admin_uid';
const adminEmail = 'admin@smkmaritimkupang.sch.id';
const bendaharaUid = 'bendahara_uid';
const bendaharaEmail = 'bendahara@smkmaritimkupang.sch.id';
const stafUid = 'staf_uid';
const stafEmail = 'staf@smkmaritimkupang.sch.id';

// ---------------------------------------------------------------------------
// K-1 — pendaftaran mandiri tanpa undangan
// ---------------------------------------------------------------------------

test('K-1: akun Google terverifikasi tanpa undangan DITOLAK membuat profil auditor', async () => {
  const db = verified(outsiderUid, outsiderEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'users', outsiderUid), userDoc(outsiderUid, outsiderEmail, 'auditor', 'Penyusup'))
  );
});

test('K-1: undangan yang cocok mengizinkan klaim peran auditor', async () => {
  const inviteId = 'inv_outsider_example_com';
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'staffInvites', inviteId), {
      email: outsiderEmail,
      displayName: 'Auditor Undangan',
      role: 'auditor',
      active: true,
      claimed: false,
      claimedByUid: '',
      schoolId: SCHOOL_ID,
      createdBy: adminUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  const db = verified(outsiderUid, outsiderEmail).firestore();
  await assertSucceeds(
    setDoc(doc(db, 'users', outsiderUid), {
      ...userDoc(outsiderUid, outsiderEmail, 'auditor', 'Auditor Undangan'),
      inviteId,
    })
  );
});

test('R-3: undangan yang tidak ada DITOLAK dibaca, sehingga email tidak bisa ditebak', async () => {
  const db = verified(outsiderUid, outsiderEmail).firestore();
  await assertFails(getDoc(doc(db, 'staffInvites', 'inv_ghost_example_com')));
});

test('K-1: admin yang sudah aktif masih boleh mendaftarkan staf baru', async () => {
  await seedUser(adminUid, adminEmail, 'admin', 'Admin Uji');
  const db = verified(adminUid, adminEmail).firestore();
  const newUid = 'new_staff_uid';
  await assertSucceeds(
    setDoc(
      doc(db, 'users', newUid),
      userDoc(newUid, 'staf.baru@smkmaritimkupang.sch.id', 'staf', 'Staf Baru')
    )
  );
});

// ---------------------------------------------------------------------------
// K-3 — jejak audit immutable + pola hapus berbatch
// ---------------------------------------------------------------------------

const txId = 'tx-emulator-01';
const logId = 'log-emulator-01';

function cashflowDoc(recordedBy: string) {
  return {
    type: 'pengeluaran',
    categoryId: 'cat-uji',
    categoryName: 'Operasional Uji',
    amount: 100000,
    date: '2026-12-01',
    periodMonth: '2026-12',
    description: 'Transaksi uji emulator',
    referenceNo: 'EM-001',
    paymentMethod: 'tunai',
    fundSourceId: '',
    fundSourceName: '',
    invoiceId: '',
    cadetId: '',
    recordedBy,
    recordedByName: 'Bendahara Uji',
    integrityHash: 'a'.repeat(64),
    schoolId: SCHOOL_ID,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function auditLogDoc(
  actorUid: string,
  actorRole: string,
  actorEmail = bendaharaEmail,
  actorName = 'Bendahara Uji'
) {
  return {
    actorUid,
    actorEmail,
    actorName,
    actorRole,
    action: 'koreksi_transaksi',
    entityType: 'cashflow',
    entityId: txId,
    summary: 'Menghapus transaksi uji emulator',
    amount: 100000,
    integrityHash: 'b'.repeat(64),
    hashVersion: 3,
    // Create baru wajib menyertakan field rantai; string kosong = awal rantai.
    prevLogId: '',
    prevHash: '',
    schoolId: SCHOOL_ID,
    createdAt: serverTimestamp(),
  };
}

function chainedAuditLogDoc(prevLogId: string, prevHash: string) {
  return {
    ...auditLogDoc(stafUid, 'staf', stafEmail, 'Staf Uji'),
    prevLogId,
    prevHash,
  };
}

function withoutChainFields(log: ReturnType<typeof auditLogDoc>) {
  const copy: Record<string, unknown> = { ...log };
  delete copy.prevLogId;
  delete copy.prevHash;
  return copy;
}

async function seedAuditLogChainPredecessor(id: string, hash: string) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'auditLogs', id), {
      ...auditLogDoc(stafUid, 'staf', stafEmail, 'Staf Uji'),
      integrityHash: hash,
    });
  });
}

// K-4 — rantai hash ditegakkan di server Firestore, bukan hanya di browser.
test('K-4: rantai DITERIMA bila prevLogId ada dan prevHash sama dengan hash pendahulu', async () => {
  await seedUser(stafUid, stafEmail, 'staf', 'Staf Uji');
  await seedAuditLogChainPredecessor('log-chain-parent', 'c'.repeat(64));

  const db = verified(stafUid, stafEmail).firestore();
  await assertSucceeds(
    setDoc(doc(db, 'auditLogs', 'log-chain-ok'), chainedAuditLogDoc('log-chain-parent', 'c'.repeat(64)))
  );
});

test('K-4: rantai DITOLAK bila prevHash tidak sama dengan hash pendahulu', async () => {
  await seedUser(stafUid, stafEmail, 'staf', 'Staf Uji');
  await seedAuditLogChainPredecessor('log-chain-parent', 'c'.repeat(64));

  const db = verified(stafUid, stafEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'auditLogs', 'log-chain-bad-hash'), chainedAuditLogDoc('log-chain-parent', 'd'.repeat(64)))
  );
});

test('K-4: rantai DITOLAK bila prevLogId tidak ditemukan', async () => {
  await seedUser(stafUid, stafEmail, 'staf', 'Staf Uji');

  const db = verified(stafUid, stafEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'auditLogs', 'log-chain-ghost'), chainedAuditLogDoc('log-chain-hantu', 'c'.repeat(64)))
  );
});

test('K-4: prevHash tanpa prevLogId DITOLAK', async () => {
  await seedUser(stafUid, stafEmail, 'staf', 'Staf Uji');

  const db = verified(stafUid, stafEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'auditLogs', 'log-chain-orphan'), chainedAuditLogDoc('', 'c'.repeat(64)))
  );
});

test('K-4: create baru tanpa field rantai DITOLAK', async () => {
  await seedUser(stafUid, stafEmail, 'staf', 'Staf Uji');

  const db = verified(stafUid, stafEmail).firestore();
  await assertFails(
    setDoc(
      doc(db, 'auditLogs', 'log-chain-missing'),
      withoutChainFields(auditLogDoc(stafUid, 'staf', stafEmail, 'Staf Uji'))
    )
  );
});

async function seedCashflowAndLog() {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'cashflows', txId), cashflowDoc(bendaharaUid));
    await setDoc(doc(ctx.firestore(), 'auditLogs', logId), auditLogDoc(bendaharaUid, 'bendahara'));
  });
}

test('K-3: auditLog DITOLAK di-update maupun di-delete, termasuk oleh admin', async () => {
  await seedUser(adminUid, adminEmail, 'admin', 'Admin Uji');
  await seedCashflowAndLog();

  const adminDb = verified(adminUid, adminEmail).firestore();
  await assertFails(updateDoc(doc(adminDb, 'auditLogs', logId), { summary: 'disunting' }));
  await assertFails(deleteDoc(doc(adminDb, 'auditLogs', logId)));
});

test('K-3: hapus transaksi DITOLAK meski batch disertai auditLog', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'cashflows', txId), cashflowDoc(bendaharaUid));
  });

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  const batch = writeBatch(db);
  batch.delete(doc(db, 'cashflows', txId));
  batch.set(doc(db, 'auditLogs', logId), auditLogDoc(bendaharaUid, 'bendahara'));
  await assertFails(batch.commit());
});

test('Pembalikan: jurnal koreksi DITERIMA dan transaksi lama tetap tersimpan', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'cashflows', txId), cashflowDoc(bendaharaUid));
  });

  const reversalId = 'tx-emulator-reversal';
  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  const batch = writeBatch(db);
  batch.set(doc(db, 'cashflows', reversalId), {
    ...cashflowDoc(bendaharaUid),
    type: 'pemasukan',
    referenceNo: 'KOR-001',
    description: `[JURNAL KOREKSI ${txId}] Transaksi uji emulator`,
    isCorrection: true,
    correctionOfId: txId,
    correctionReason: 'Pembalikan uji emulator',
  });
  batch.set(doc(db, 'auditLogs', logId), auditLogDoc(bendaharaUid, 'bendahara'));
  await assertSucceeds(batch.commit());

  const oldTx = await getDoc(doc(db, 'cashflows', txId));
  assert.equal(oldTx.exists(), true, 'Transaksi lama tidak boleh ikut terhapus.');
  const reversal = await getDoc(doc(db, 'cashflows', reversalId));
  assert.equal(reversal.data()?.isCorrection, true);
});

test('Pembalikan tanpa alasan DITOLAK', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'cashflows', 'tx-emulator-bad-reversal'), {
      ...cashflowDoc(bendaharaUid),
      isCorrection: true,
      correctionOfId: txId,
    })
  );
});

// ---------------------------------------------------------------------------
// T-3 — identitas audit log tidak boleh dikarang klien
// ---------------------------------------------------------------------------

test('T-3: staf DITERIMA menulis log dengan peran dan email sesuai profilnya', async () => {
  await seedUser(stafUid, stafEmail, 'staf', 'Staf Uji');
  const db = verified(stafUid, stafEmail).firestore();
  await assertSucceeds(
    setDoc(doc(db, 'auditLogs', 'log-t3-ok'), auditLogDoc(stafUid, 'staf', stafEmail, 'Staf Uji'))
  );
});

test('T-3: staf DITOLAK menulis log dengan actorRole admin', async () => {
  await seedUser(stafUid, stafEmail, 'staf', 'Staf Uji');
  const db = verified(stafUid, stafEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'auditLogs', 'log-t3-palsu'), auditLogDoc(stafUid, 'admin', stafEmail, 'Staf Uji'))
  );
});

test('T-3: staf DITOLAK memakai email orang lain pada log', async () => {
  await seedUser(stafUid, stafEmail, 'staf', 'Staf Uji');
  const db = verified(stafUid, stafEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'auditLogs', 'log-t3-email'), auditLogDoc(stafUid, 'staf', adminEmail, 'Staf Uji'))
  );
});

test('T-3: admin profil DITOLAK menulis log sebagai bendahara', async () => {
  await seedUser(adminUid, adminEmail, 'admin', 'Admin Uji');
  const db = verified(adminUid, adminEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'auditLogs', 'log-t3-admin'), auditLogDoc(adminUid, 'bendahara', adminEmail, 'Admin Uji'))
  );
});

test('T-3: admin bootstrap tanpa profil tetap DITERIMA menulis log sebagai admin', async () => {
  const bootstrapUid = 'bootstrap_uid';
  const bootstrapEmail = 'lagadethan@gmail.com';
  const db = verified(bootstrapUid, bootstrapEmail).firestore();
  await assertSucceeds(
    setDoc(
      doc(db, 'auditLogs', 'log-t3-bootstrap'),
      auditLogDoc(bootstrapUid, 'admin', bootstrapEmail, 'Admin Bootstrap')
    )
  );
});

// ---------------------------------------------------------------------------
// T-2 — invoice relasional untuk penerimaan oleh staf
// ---------------------------------------------------------------------------

const invoiceId = 'inv-uji-01';
const cadetId = 'cadet-uji-01';

async function seedInvoiceContext(status: string, paidAmount: number, invoiceCadetId = cadetId) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'users', stafUid), userDoc(stafUid, stafEmail, 'staf', 'Staf Uji'));
    await setDoc(doc(ctx.firestore(), 'categories', 'cat-uji'), { name: 'Uji', active: true });
    await setDoc(doc(ctx.firestore(), 'invoices', invoiceId), {
      cadetId: invoiceCadetId,
      cadetName: 'Taruna Uji',
      cadetNis: '12345',
      className: 'XII-1',
      categoryId: 'cat-uji',
      categoryName: 'SPP Uji',
      periodMonth: '2026-12',
      totalAmount: 500000,
      paidAmount,
      dueDate: '2026-12-31',
      status,
      allowInstallment: true,
      waSentCount: 0,
      lastWaSentAt: '',
      notes: '',
      schoolId: SCHOOL_ID,
      createdBy: adminUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });
}

function stafReceipt(overrides: Record<string, unknown> = {}) {
  return {
    ...cashflowDoc(stafUid),
    type: 'pemasukan',
    amount: 100000,
    invoiceId,
    cadetId,
    ...overrides,
  };
}

test('T-2: staf TRANSFER DITOLAK mencatat penerimaan (tunai saja — Wakil Bendahara)', async () => {
  // Staf = Wakil Bendahara: tunai diterima, transfer tetap eksklusif bendahara.
  await seedInvoiceContext('cicilan', 100000);
  const db = verified(stafUid, stafEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'cashflows', 'tx-t2-ok'), stafReceipt({ paymentMethod: 'transfer' }))
  );
});

test('T-2: invoice rekaan DITOLAK', async () => {
  await seedInvoiceContext('cicilan', 100000);
  const db = verified(stafUid, stafEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'cashflows', 'tx-t2-palsu'), stafReceipt({ invoiceId: 'inv-tidak-ada' }))
  );
});

test('T-2: invoice sudah lunas DITOLAK untuk transfer staf (tunai lunas termasuk batas rules yang diketahui)', async () => {
  await seedInvoiceContext('lunas', 500000);
  const db = verified(stafUid, stafEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'cashflows', 'tx-t2-lunas'), stafReceipt({ paymentMethod: 'transfer' }))
  );
});

test('T-2: nominal melebihi sisa tagihan DITOLAK untuk transfer staf (tunai termasuk batas rules yang diketahui)', async () => {
  await seedInvoiceContext('cicilan', 100000);
  const db = verified(stafUid, stafEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'cashflows', 'tx-t2-nominal'), stafReceipt({ amount: 900000, paymentMethod: 'transfer' }))
  );
});

test('T-2: invoice milik taruna lain DITOLAK untuk transfer staf (tunai termasuk batas rules yang diketahui)', async () => {
  await seedInvoiceContext('cicilan', 100000, 'cadet-lain');
  const db = verified(stafUid, stafEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'cashflows', 'tx-t2-cadet'), stafReceipt({ paymentMethod: 'transfer' }))
  );
});

test('T-2: jalur bendahara tanpa invoice tetap DITERIMA', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'categories', 'cat-uji'), { name: 'Uji', active: true });
  });
  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertSucceeds(
    setDoc(doc(db, 'cashflows', 'tx-t2-bendahara'), cashflowDoc(bendaharaUid))
  );
});

// ---------------------------------------------------------------------------
// Alur recordInstallment di FinanceContext: tiga dokumen ditulis se-batch.
//---------------------------------------------------------------------------

test('Cicilan bendahara: invoice + cashflow + auditLog DITERIMA dalam satu batch', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'categories', 'cat-uji'), { name: 'Uji', active: true });
    await setDoc(doc(ctx.firestore(), 'invoices', invoiceId), {
      cadetId,
      cadetName: 'Taruna Uji',
      cadetNis: '12345',
      className: 'XII-1',
      categoryId: 'cat-uji',
      categoryName: 'SPP Uji',
      periodMonth: '2026-12',
      totalAmount: 500000,
      paidAmount: 0,
      dueDate: '2026-12-31',
      status: 'belum_bayar',
      allowInstallment: true,
      waSentCount: 0,
      lastWaSentAt: '',
      notes: '',
      schoolId: SCHOOL_ID,
      createdBy: adminUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  const batch = writeBatch(db);
  batch.update(doc(db, 'invoices', invoiceId), {
    paidAmount: 250000,
    status: 'cicilan',
    notes: 'Cicilan Rp250.000 (TUNAI) tgl 2026-12-03',
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'cashflows', 'tx-cicilan-bendahara'), {
    ...cashflowDoc(bendaharaUid),
    type: 'pemasukan',
    amount: 250000,
    referenceNo: 'KWT-202612-001',
    invoiceId,
    cadetId,
  });
  batch.set(doc(db, 'auditLogs', 'log-cicilan-bendahara'), {
    ...auditLogDoc(bendaharaUid, 'bendahara'),
    action: 'bayar_cicilan',
    entityType: 'invoice',
    entityId: invoiceId,
    summary: 'Cicilan SPP Uji Taruna Uji sebesar Rp250.000 (KWT-202612-001)',
    amount: 250000,
  });
  await assertSucceeds(batch.commit());
});

// ---------------------------------------------------------------------------
// Skenario lanjutan — koreksi, pembalikan, bukti, master data, dan operasi akhir bulan.
// ---------------------------------------------------------------------------

const fixedCreatedAt = new Date('2026-01-01T00:00:00.000Z');

function userDocFixed(uid: string, email: string, role: string, name: string) {
  return {
    uid,
    email,
    displayName: name,
    role,
    active: true,
    schoolId: SCHOOL_ID,
    createdAt: fixedCreatedAt,
    updatedAt: fixedCreatedAt,
  };
}

function cashflowDocFixed(recordedBy: string, overrides: Record<string, unknown> = {}) {
  return {
    ...cashflowDoc(recordedBy),
    createdAt: fixedCreatedAt,
    updatedAt: fixedCreatedAt,
    ...overrides,
  };
}

function invoiceBase(overrides: Record<string, unknown> = {}, createdBy = bendaharaUid) {
  return {
    cadetId,
    cadetName: 'Taruna Uji',
    cadetNis: '12345',
    className: 'XII-1',
    categoryId: 'cat-uji',
    categoryName: 'SPP Uji',
    periodMonth: '2026-12',
    totalAmount: 500000,
    paidAmount: 0,
    dueDate: '2026-12-31',
    status: 'belum_bayar',
    allowInstallment: true,
    waSentCount: 0,
    lastWaSentAt: '',
    notes: '',
    schoolId: SCHOOL_ID,
    createdBy,
    ...overrides,
  };
}

function invoiceDoc(overrides: Record<string, unknown> = {}, createdBy = bendaharaUid) {
  return {
    ...invoiceBase(overrides, createdBy),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function invoiceDocFixed(overrides: Record<string, unknown> = {}, createdBy = bendaharaUid) {
  return {
    ...invoiceBase(overrides, createdBy),
    createdAt: fixedCreatedAt,
    updatedAt: fixedCreatedAt,
  };
}

function categoryDocFixed(createdBy = adminUid) {
  return {
    name: 'SPP Uji',
    type: 'pemasukan',
    isRoutine: true,
    dueDay: 5,
    defaultAmount: 250000,
    cohortAmounts: { '2024': 275000 },
    billingCycle: 'bulanan',
    active: true,
    description: 'Kategori uji emulator',
    schoolId: SCHOOL_ID,
    createdBy,
    createdAt: fixedCreatedAt,
    updatedAt: fixedCreatedAt,
  };
}

function fundSourceDocFixed(createdBy = adminUid) {
  return {
    name: 'Kas Uji',
    kind: 'kas_tunai',
    accountInfo: 'LOKET-01',
    openingBalance: 1000000,
    active: true,
    description: 'Kantong kas uji',
    schoolId: SCHOOL_ID,
    createdBy,
    createdAt: fixedCreatedAt,
    updatedAt: fixedCreatedAt,
  };
}

function cadetDocFixed(createdBy = adminUid) {
  return {
    nisn: '1234567890',
    fullName: 'Taruna Uji',
    className: 'XII-1',
    major: 'Nautika Kapal Niaga',
    guardianName: 'Wali Uji',
    entryYear: 2024,
    status: 'aktif',
    schoolId: SCHOOL_ID,
    createdBy,
    createdAt: fixedCreatedAt,
    updatedAt: fixedCreatedAt,
  };
}

function classDocFixed(createdBy = adminUid) {
  return {
    name: 'XII Nautika 1',
    gradeLevel: 'XII',
    major: 'Nautika Kapal Niaga',
    homeroomTeacher: 'Kapten Uji',
    academicYear: '2026/2027',
    active: true,
    schoolId: SCHOOL_ID,
    createdBy,
    createdAt: fixedCreatedAt,
    updatedAt: fixedCreatedAt,
  };
}

function majorDocFixed(createdBy = adminUid) {
  return {
    name: 'Budidaya Perikanan',
    schoolId: SCHOOL_ID,
    createdBy,
    createdAt: fixedCreatedAt,
    updatedAt: fixedCreatedAt,
  };
}

function contactDocFixed(updatedBy = adminUid) {
  return {
    phone: '081234567890',
    schoolId: SCHOOL_ID,
    updatedBy,
    updatedAt: fixedCreatedAt,
  };
}

function budgetDoc(createdBy = bendaharaUid) {
  return {
    periodMonth: '2026-12',
    categoryId: 'cat-uji',
    categoryName: 'SPP Uji',
    type: 'pemasukan',
    allocatedAmount: 5000000,
    notes: 'Anggaran uji',
    schoolId: SCHOOL_ID,
    createdBy,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function closingDocFixed(status: 'draft' | 'closed' = 'draft', createdBy = bendaharaUid) {
  return {
    periodMonth: '2026-12',
    closingDate: '2026-12-31',
    bookCashBalance: 1000000,
    physicalCashCount: 1000000,
    cashVariance: 0,
    bookBankBalance: 2000000,
    bankStatementBalance: 2000000,
    bankVariance: 0,
    varianceNotes: '',
    status,
    principalName: 'Kepala Uji',
    treasurerName: 'Bendahara Uji',
    schoolId: SCHOOL_ID,
    createdBy,
    createdAt: fixedCreatedAt,
    updatedAt: fixedCreatedAt,
  };
}

function advanceDocFixed(status = 'belum_dipertanggungjawabkan', createdBy = bendaharaUid) {
  return {
    activityName: 'Kegiatan Uji',
    recipientName: 'Panitia Uji',
    fundSourceId: 'fund-uji',
    fundSourceName: 'Kas Uji',
    categoryId: 'cat-uji',
    categoryName: 'SPP Uji',
    disbursementDate: '2026-12-01',
    dueDate: '2026-12-20',
    advanceAmount: 500000,
    realizedAmount: 0,
    returnAmount: 0,
    reimburseAmount: 0,
    status,
    disbursementTxId: 'tx-panjar-01',
    settlementTxId: '',
    settlementDate: '',
    settlementNotes: '',
    schoolId: SCHOOL_ID,
    createdBy,
    createdAt: fixedCreatedAt,
    updatedAt: fixedCreatedAt,
  };
}

function deadlineDoc(createdBy = bendaharaUid) {
  return {
    title: 'Tutup buku Desember',
    category: 'tutup_buku',
    dueDate: '2026-12-31',
    periodMonth: '2026-12',
    completed: false,
    completedAt: '',
    notes: 'Uji',
    schoolId: SCHOOL_ID,
    createdBy,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function bankStatementDoc(createdBy = bendaharaUid) {
  return {
    date: '2026-12-15',
    periodMonth: '2026-12',
    fundSourceId: 'fund-uji',
    fundSourceName: 'Kas Uji',
    type: 'pemasukan',
    amount: 250000,
    description: 'Setoran uji',
    statementRef: 'BANK-001',
    matchedCashflowId: 'tx-cicilan-bendahara',
    schoolId: SCHOOL_ID,
    createdBy,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function proofFileDoc(uploadedBy = bendaharaUid) {
  return {
    dataUrl: `data:image/jpeg;base64,${'A'.repeat(120)}`,
    fileName: 'bukti-uji.jpg',
    contentType: 'image/jpeg',
    schoolId: SCHOOL_ID,
    uploadedBy,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

async function seedAt(path: string, data: Record<string, unknown>) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), path), data);
  });
}

test('Koreksi transaksi: bendahara DITERIMA mengubah metadata dan menulis audit log', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt(`cashflows/${txId}`, cashflowDocFixed(bendaharaUid));

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  const batch = writeBatch(db);
  batch.update(doc(db, 'cashflows', txId), {
    description: 'Uraian hasil koreksi',
    paymentMethod: 'transfer',
    referenceNo: 'KOR-202612-001',
    correctionReason: 'Salah ketik nomor bukti',
    integrityHash: 'c'.repeat(64),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'auditLogs', 'log-koreksi'), {
    ...auditLogDoc(bendaharaUid, 'bendahara'),
    action: 'koreksi_transaksi',
    summary: 'Koreksi nomor bukti transaksi uji',
    amount: 100000,
  });
  await assertSucceeds(batch.commit());
});

test('Koreksi transaksi: mengubah sumber dana DITOLAK (T-7)', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt(`cashflows/${txId}`, cashflowDocFixed(bendaharaUid, { fundSourceId: 'fund-lama', fundSourceName: 'Kas Lama' }));

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    updateDoc(doc(db, 'cashflows', txId), {
      fundSourceId: 'fund-baru',
      fundSourceName: 'Kas Baru',
      updatedAt: serverTimestamp(),
    })
  );
});

test('T-8: nominal non-integer (pecahan) DITOLAK', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'cashflows', 'tx-pecahan'), cashflowDocFixed(bendaharaUid, { amount: 100.5 }))
  );
});

test('Koreksi transaksi: mengubah nominal DITOLAK', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt(`cashflows/${txId}`, cashflowDocFixed(bendaharaUid));

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    updateDoc(doc(db, 'cashflows', txId), {
      amount: 250000,
      updatedAt: serverTimestamp(),
    })
  );
});

test('Jurnal pembalikan: bendahara DITERIMA membuat contra dan audit log', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt(`cashflows/${txId}`, cashflowDocFixed(bendaharaUid, { type: 'pemasukan' }));

  const contraId = 'kor-uji-01';
  const contra = cashflowDocFixed(bendaharaUid, {
    type: 'pengeluaran',
    referenceNo: 'KOR-202612-001',
    description: `[JURNAL KOREKSI EM-001] Transaksi uji emulator`,
    isCorrection: true,
    correctionOfId: txId,
    correctionReason: 'Pembalikan transaksi uji',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  const batch = writeBatch(db);
  batch.set(doc(db, 'cashflows', contraId), contra);
  batch.set(doc(db, 'auditLogs', 'log-pembalikan'), {
    ...auditLogDoc(bendaharaUid, 'bendahara'),
    action: 'koreksi_transaksi',
    entityId: contraId,
    summary: 'Jurnal pembalikan KOR-202612-001 terhadap EM-001',
    amount: 100000,
  });
  await assertSucceeds(batch.commit());
});

test('Jurnal pembalikan: recordedBy bukan penulis DITOLAK', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt(`cashflows/${txId}`, cashflowDocFixed(bendaharaUid, { type: 'pemasukan' }));

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'cashflows', 'kor-palsu'), cashflowDocFixed(stafUid, {
      type: 'pengeluaran',
      isCorrection: true,
      correctionOfId: txId,
      correctionReason: 'Pembalikan uji',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }))
  );
});

test('Jurnal pembalikan: actorRole dipalsukan sebagai admin DITOLAK', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt(`cashflows/${txId}`, cashflowDocFixed(bendaharaUid, { type: 'pemasukan' }));

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'auditLogs', 'log-pembalikan-palsu'), {
      ...auditLogDoc(bendaharaUid, 'admin'),
      action: 'koreksi_transaksi',
      summary: 'Menyamar sebagai admin saat pembalikan',
      amount: 100000,
    })
  );
});

test('Bukti transaksi: bendahara DITERIMA menulis cashflow dan proofFiles se-batch', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());

  const proofTxId = 'tx-proof-01';
  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  const batch = writeBatch(db);
  batch.set(doc(db, 'cashflows', proofTxId), cashflowDocFixed(bendaharaUid, {
    type: 'pemasukan',
    amount: 250000,
    referenceNo: 'BKT-001',
    proofStatus: 'ada_bukti',
    proofRefPath: `proofFiles/${proofTxId}`,
    proofFileName: 'bukti-uji.jpg',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }));
  batch.set(doc(db, 'proofFiles', proofTxId), proofFileDoc());
  await assertSucceeds(batch.commit());
});

test('Bukti transaksi: staf DITOLAK menghapus proofFiles', async () => {
  await seedUser(stafUid, stafEmail, 'staf', 'Staf Uji');
  await seedAt('proofFiles/tx-proof-02', proofFileDoc(stafUid));

  const db = verified(stafUid, stafEmail).firestore();
  await assertFails(deleteDoc(doc(db, 'proofFiles', 'tx-proof-02')));
});

test('S10: bendahara DITOLAK menghapus bukti yang diunggah orang lain', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('proofFiles/tx-proof-other', proofFileDoc(stafUid));

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(deleteDoc(doc(db, 'proofFiles', 'tx-proof-other')));
});

test('S10: bendahara DITERIMA menghapus bukti miliknya sendiri', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('proofFiles/tx-proof-own', proofFileDoc(bendaharaUid));

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertSucceeds(deleteDoc(doc(db, 'proofFiles', 'tx-proof-own')));
});

test('S10: bendahara DITOLAK menimpa bukti yang diunggah orang lain', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('proofFiles/tx-proof-other', proofFileDoc(stafUid));

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'proofFiles', 'tx-proof-other'), proofFileDoc(stafUid))
  );
});

test('Tarif cohort: hanya bendahara dapat menyimpan tarif per angkatan', async () => {
  await seedUser(adminUid, adminEmail, 'admin', 'Admin Uji');
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  const adminDb = verified(adminUid, adminEmail).firestore();
  const bendaharaDb = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertSucceeds(updateDoc(doc(bendaharaDb, 'categories', 'cat-uji'), {
    cohortAmounts: { '2024': 300000 }, updatedAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(doc(adminDb, 'categories', 'cat-uji'), {
    cohortAmounts: { '2024': 275000 }, updatedAt: serverTimestamp(),
  }));
});

test('Master data: legacy cadet without entry year DITERIMA, invalid supplied year DITOLAK', async () => {
  await seedUser(adminUid, adminEmail, 'admin', 'Admin Uji');
  const db = verified(adminUid, adminEmail).firestore();
  await assertSucceeds(setDoc(doc(db, 'cadets', 'cadet-legacy-year'), {
    nisn: '1234567891', fullName: 'Legacy Tahun', className: 'XII-1', major: 'Nautika Kapal Niaga',
    guardianName: 'Wali Uji', status: 'aktif', schoolId: SCHOOL_ID, createdBy: adminUid,
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(db, 'cadets', 'cadet-tahun-invalid'), {
    nisn: '1234567892', fullName: 'Tahun Invalid', className: 'XII-1', major: 'Nautika Kapal Niaga',
    guardianName: 'Wali Uji', entryYear: '2024', status: 'aktif', schoolId: SCHOOL_ID,
    createdBy: adminUid, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  }));
});

test('Tarif cohort: nilai tahun masuk bukan integer DITOLAK', async () => {
  await seedUser(adminUid, adminEmail, 'admin', 'Admin Uji');
  const db = verified(adminUid, adminEmail).firestore();
  await assertFails(setDoc(doc(db, 'cadets', 'cadet-tahun-invalid'), {
    nisn: '1234567891', fullName: 'Tahun Invalid', className: 'XII-1', major: 'Nautika Kapal Niaga', guardianName: 'Wali Uji', entryYear: '2024', status: 'aktif', schoolId: SCHOOL_ID, createdBy: adminUid, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  }));
});

test('Master data: NISN bukan 10 digit DITOLAK rules saat buat taruna', async () => {
  await seedUser(adminUid, adminEmail, 'admin', 'Admin Uji');
  const db = verified(adminUid, adminEmail).firestore();
  const docWithNisn = (nisn: string) => ({
    ...cadetDocFixed(),
    nisn,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  for (const badNisn of ['123456789', '12345678901', '12345.67890', '123456789a', '']) {
    await assertFails(setDoc(doc(db, 'cadets', `cadet-nisn-${badNisn || 'kosong'}`), docWithNisn(badNisn)));
  }
  await assertSucceeds(setDoc(doc(db, 'cadets', 'cadet-nisn-valid'), docWithNisn('1234567890')));
});

test('Invoice: bendahara DITERIMA membuat tagihan', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt(`cadets/${cadetId}`, cadetDocFixed());

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertSucceeds(
    setDoc(doc(db, 'invoices', 'inv-create-uji'), invoiceDoc({}, bendaharaUid))
  );
});

test('Invoice: bendahara DITOLAK menghapus tagihan', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt(`invoices/${invoiceId}`, invoiceDocFixed({}, bendaharaUid));

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(deleteDoc(doc(db, 'invoices', invoiceId)));
});

test('Invoice: staf DITOLAK membuat tagihan', async () => {
  await seedUser(stafUid, stafEmail, 'staf', 'Staf Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt(`cadets/${cadetId}`, cadetDocFixed());

  const db = verified(stafUid, stafEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'invoices', 'inv-staf-uji'), invoiceDoc({}, stafUid))
  );
});

test('Keringanan: bendahara DITERIMA mengubah discount', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt(`invoices/${invoiceId}`, invoiceDocFixed({}, bendaharaUid));

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertSucceeds(
    updateDoc(doc(db, 'invoices', invoiceId), {
      discountAmount: 100000,
      discountReason: 'Beasiswa uji',
      notes: 'Keringanan 100 ribu',
      updatedAt: serverTimestamp(),
    })
  );
});

test('Keringanan: staf DITOLAK mengubah discount', async () => {
  await seedUser(stafUid, stafEmail, 'staf', 'Staf Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt(`invoices/${invoiceId}`, invoiceDocFixed({}, bendaharaUid));

  const db = verified(stafUid, stafEmail).firestore();
  await assertFails(
    updateDoc(doc(db, 'invoices', invoiceId), {
      discountAmount: 100000,
      discountReason: 'Keringanan ilegal',
      updatedAt: serverTimestamp(),
    })
  );
});

test('WA reminder: staf DITERIMA menaikkan waSentCount dan menulis audit log', async () => {
  await seedUser(stafUid, stafEmail, 'staf', 'Staf Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt(`invoices/${invoiceId}`, invoiceDocFixed({}, bendaharaUid));

  const db = verified(stafUid, stafEmail).firestore();
  const batch = writeBatch(db);
  batch.update(doc(db, 'invoices', invoiceId), {
    waSentCount: 1,
    lastWaSentAt: '2026-12-03',
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'auditLogs', 'log-wa'), {
    ...auditLogDoc(stafUid, 'staf', stafEmail, 'Staf Uji'),
    action: 'kirim_wa',
    entityType: 'invoice',
    entityId: invoiceId,
    summary: 'Mengirim pengingat WA tagihan uji',
    amount: 500000,
  });
  await assertSucceeds(batch.commit());
});

test('Anggaran: bendahara DITERIMA membuat budget dengan kategori yang ada', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertSucceeds(setDoc(doc(db, 'budgets', 'budget-uji'), budgetDoc()));
});

test('Anggaran: kategori tidak ada DITOLAK', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'budgets', 'budget-tanpa-kategori'), {
      ...budgetDoc(),
      categoryId: 'cat-tidak-ada',
    })
  );
});

test('Master data: admin DITERIMA membuat kelas, taruna, dan kontak wali', async () => {
  await seedUser(adminUid, adminEmail, 'admin', 'Admin Uji');

  const db = verified(adminUid, adminEmail).firestore();
  await assertSucceeds(
    setDoc(doc(db, 'classes', 'class-uji'), {
      ...classDocFixed(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
  await assertSucceeds(
    setDoc(doc(db, 'cadets', 'cadet-uji-baru'), {
      ...cadetDocFixed(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(
    setDoc(doc(db, 'cadets', 'cadet-no-entry-year'), {
      nisn: '1234567891', fullName: 'Tanpa Tahun', className: 'XII-1', major: 'Nautika Kapal Niaga',
      guardianName: 'Wali Uji', status: 'aktif', schoolId: SCHOOL_ID, createdBy: adminUid,
      entryYear: '2024', createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
  await assertSucceeds(
    setDoc(doc(db, 'cadetContacts', 'cadet-uji-baru'), {
      ...contactDocFixed(),
      updatedAt: serverTimestamp(),
    })
  );
});

test('Master data: admin DITERIMA mengganti nama kompetensi keahlian pada kelas dan taruna', async () => {
  await seedUser(adminUid, adminEmail, 'admin', 'Admin Uji');
  await seedAt('classes/class-uji', classDocFixed());
  await seedAt('classes/class-lama', { ...classDocFixed(), fieldWarisan: true });
  await seedAt('cadets/cadet-uji-baru', cadetDocFixed());
  await seedAt('cadets/cadet-lama', { ...cadetDocFixed(), fieldWarisan: true });

  const db = verified(adminUid, adminEmail).firestore();
  const batch = writeBatch(db);
  batch.update(doc(db, 'classes', 'class-lama'), {
    major: 'Nautika Kapal Niaga Terpadu',
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'cadets', 'cadet-lama'), {
    major: 'Nautika Kapal Niaga Terpadu',
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'auditLogs', 'log-kompetensi'), {
    ...auditLogDoc(adminUid, 'admin', adminEmail, 'Admin Uji'),
    action: 'kelola_kelas',
    entityType: 'class',
    entityId: 'kompetensi-Nautika Kapal Niaga',
    summary: 'Mengganti nama kompetensi keahlian "Nautika Kapal Niaga" menjadi "Nautika Kapal Niaga Terpadu".',
    amount: 0,
  });
  await assertSucceeds(batch.commit());
  await assertSucceeds(
    updateDoc(doc(db, 'classes', 'class-uji'), {
      major: 'Nautika Kapal Niaga Terpadu',
      updatedAt: serverTimestamp(),
    })
  );
  await assertSucceeds(
    updateDoc(doc(db, 'cadets', 'cadet-uji-baru'), {
      major: 'Nautika Kapal Niaga Terpadu',
      updatedAt: serverTimestamp(),
    })
  );
});

test('Kompetensi: admin DITERIMA membuat & mengganti nama major, bendahara DITOLAK', async () => {
  await seedUser(adminUid, adminEmail, 'admin', 'Admin Uji');
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('majors/major-uji', majorDocFixed());

  const adminDb = verified(adminUid, adminEmail).firestore();
  await assertSucceeds(
    setDoc(doc(adminDb, 'majors', 'major-baru'), {
      ...majorDocFixed(),
      name: 'Nautika Rekayasa',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
  await assertSucceeds(
    updateDoc(doc(adminDb, 'majors', 'major-uji'), {
      name: 'Budidaya Perikanan Terpadu',
      updatedAt: serverTimestamp(),
    })
  );

  const bendaharaDb = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    setDoc(doc(bendaharaDb, 'majors', 'major-bendahara'), {
      ...majorDocFixed(bendaharaUid),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(
    updateDoc(doc(bendaharaDb, 'majors', 'major-uji'), {
      name: 'Nama Bendahara',
      updatedAt: serverTimestamp(),
    })
  );
  // Staf berwenang tetap boleh membaca registry untuk dropdown (query terfilter schoolId, seperti listener aplikasi).
  await assertSucceeds(getDocs(query(collection(bendaharaDb, 'majors'), where('schoolId', '==', SCHOOL_ID))));
});

test('Isolasi PII: auditor DITOLAK membaca cadetContacts', async () => {
  const auditorUid = 'auditor_uid';
  const auditorEmail = 'auditor@smkmaritimkupang.sch.id';
  await seedUser(auditorUid, auditorEmail, 'auditor', 'Auditor Uji');
  await seedAt('cadetContacts/cadet-uji-baru', contactDocFixed());

  const db = verified(auditorUid, auditorEmail).firestore();
  await assertFails(getDoc(doc(db, 'cadetContacts', 'cadet-uji-baru')));
});

test('S7: bendahara DITOLAK list cadetContacts tetapi DITERIMA get satu kontak', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('cadetContacts/cadet-uji-baru', contactDocFixed());

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    getDocs(query(collection(db, 'cadetContacts'), where('schoolId', '==', SCHOOL_ID)))
  );
  await assertSucceeds(getDoc(doc(db, 'cadetContacts', 'cadet-uji-baru')));
});

test('S7: admin DITERIMA list cadetContacts', async () => {
  await seedUser(adminUid, adminEmail, 'admin', 'Admin Uji');
  await seedAt('cadetContacts/cadet-uji-baru', contactDocFixed());

  const db = verified(adminUid, adminEmail).firestore();
  await assertSucceeds(
    getDocs(query(collection(db, 'cadetContacts'), where('schoolId', '==', SCHOOL_ID)))
  );
});

test('Kontak wali: dokumen ciphertext lama DITOLAK', async () => {
  await seedUser(adminUid, adminEmail, 'admin', 'Admin Uji');
  const db = verified(adminUid, adminEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'cadetContacts', 'cadet-lama'), {
      phoneEnc: 'ZW5jcnlwdGVkLXBoLTEyMzQ1Njc4OTA=',
      phoneIv: 'aXZfMTIzNDU2Nzg5MDEy',
      phoneAlg: 'AES-GCM:v1',
      schoolId: SCHOOL_ID,
      updatedBy: adminUid,
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(
    setDoc(doc(db, 'cadetContacts', 'cadet-tidak-angka'), {
      phone: '08-1234-567-890',
      schoolId: SCHOOL_ID,
      updatedBy: adminUid,
      updatedAt: serverTimestamp(),
    })
  );
});

test('Peran: admin DITERIMA mengubah peran staf menjadi bendahara', async () => {
  await seedUser(adminUid, adminEmail, 'admin', 'Admin Uji');
  await seedAt(`users/${stafUid}`, userDocFixed(stafUid, stafEmail, 'staf', 'Staf Uji'));

  const db = verified(adminUid, adminEmail).firestore();
  await assertSucceeds(
    updateDoc(doc(db, 'users', stafUid), {
      ...userDocFixed(stafUid, stafEmail, 'bendahara', 'Staf Uji'),
      updatedAt: serverTimestamp(),
    })
  );
});

test('Peran: staf DITOLAK mengubah perannya sendiri', async () => {
  await seedAt(`users/${stafUid}`, userDocFixed(stafUid, stafEmail, 'staf', 'Staf Uji'));

  const db = verified(stafUid, stafEmail).firestore();
  await assertFails(
    updateDoc(doc(db, 'users', stafUid), {
      ...userDocFixed(stafUid, stafEmail, 'bendahara', 'Staf Uji'),
      updatedAt: serverTimestamp(),
    })
  );
});

// T-4 — penjaga "admin terakhir". Aturan Firestore tidak punya agregat, jadi yang
// dijaga adalah: admin tidak bisa mencabut aksesnya sendiri, dan admin bootstrap
// tidak bisa diturunkan lewat koleksi `users`.
test('T-4: admin DITOLAK men-demote dirinya sendiri menjadi bendahara', async () => {
  await seedAt(`users/${adminUid}`, userDocFixed(adminUid, adminEmail, 'admin', 'Admin Uji'));

  const db = verified(adminUid, adminEmail).firestore();
  await assertFails(
    updateDoc(doc(db, 'users', adminUid), {
      ...userDocFixed(adminUid, adminEmail, 'bendahara', 'Admin Uji'),
      updatedAt: serverTimestamp(),
    })
  );
});

test('T-4: admin DITOLAK menonaktifkan akunnya sendiri', async () => {
  await seedAt(`users/${adminUid}`, userDocFixed(adminUid, adminEmail, 'admin', 'Admin Uji'));

  const db = verified(adminUid, adminEmail).firestore();
  await assertFails(
    updateDoc(doc(db, 'users', adminUid), {
      ...userDocFixed(adminUid, adminEmail, 'admin', 'Admin Uji'),
      active: false,
      updatedAt: serverTimestamp(),
    })
  );
});

test('T-4: admin DITOLAK menurunkan admin bootstrap', async () => {
  const bootstrapUid = 'bootstrap_uid';
  const bootstrapEmail = 'lagadethan@gmail.com';
  await seedUser(adminUid, adminEmail, 'admin', 'Admin Uji');
  await seedAt(
    `users/${bootstrapUid}`,
    userDocFixed(bootstrapUid, bootstrapEmail, 'admin', 'Admin Bootstrap')
  );

  const db = verified(adminUid, adminEmail).firestore();
  await assertFails(
    updateDoc(doc(db, 'users', bootstrapUid), {
      ...userDocFixed(bootstrapUid, bootstrapEmail, 'auditor', 'Admin Bootstrap'),
      updatedAt: serverTimestamp(),
    })
  );
});

test('T-4: admin DITERIMA menonaktifkan admin lain (bukan dirinya, bukan bootstrap)', async () => {
  const admin2Uid = 'admin_dua_uid';
  const admin2Email = 'admin.dua@smkmaritimkupang.sch.id';
  await seedUser(adminUid, adminEmail, 'admin', 'Admin Uji');
  await seedAt(`users/${admin2Uid}`, userDocFixed(admin2Uid, admin2Email, 'admin', 'Admin Dua'));

  const adminDb = verified(adminUid, adminEmail).firestore();
  try {
    await updateDoc(doc(adminDb, 'users', admin2Uid), {
      ...userDocFixed(admin2Uid, admin2Email, 'admin', 'Admin Dua'),
      active: false,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    let stored: unknown = 'unreadable';
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      stored = (await getDoc(doc(ctx.firestore(), 'users', admin2Uid))).data();
    });
    const payload = JSON.stringify({
      requester: adminUid,
      target: admin2Uid,
      stored,
      error: err instanceof Error ? err.message : String(err),
    });
    assert.fail(`PROBE ${payload}`);
  }
});

test('Sumber dana: bendahara DITERIMA mengubah nama master (bendahara kelola kantong kas)', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('fundSources/fund-uji', fundSourceDocFixed());

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertSucceeds(
    updateDoc(doc(db, 'fundSources', 'fund-uji'), {
      name: 'Kas Uji Diubah',
      updatedAt: serverTimestamp(),
    })
  );
});

test('Sumber dana: bendahara DITOLAK mengubah saldo awal (eksklusif Admin Sistem)', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('fundSources/fund-uji', fundSourceDocFixed());

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    updateDoc(doc(db, 'fundSources', 'fund-uji'), {
      openingBalance: 2500000,
      updatedAt: serverTimestamp(),
    })
  );
});

test('Sumber dana: admin DITERIMA mengubah saldo awal saja', async () => {
  await seedUser(adminUid, adminEmail, 'admin', 'Admin Uji');
  await seedAt('fundSources/fund-uji', fundSourceDocFixed());

  const db = verified(adminUid, adminEmail).firestore();
  await assertSucceeds(
    updateDoc(doc(db, 'fundSources', 'fund-uji'), {
      openingBalance: 2500000,
      updatedAt: serverTimestamp(),
    })
  );
});

test('Tutup buku: bendahara DITERIMA menjadi-kan draft menjadi closed', async () => {
  // Opsi 2: app menulis jangkar + sidik isi saat periode berpindah ke closed,
  // jadi test ini juga menulis ketiganya — sama seperti perilaku nyata.
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAuditLogChainPredecessor('log-jangkar-ok', 'c'.repeat(64));
  await seedAt('monthlyClosings/close-2026-12', closingDocFixed('draft'));

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertSucceeds(
    updateDoc(doc(db, 'monthlyClosings', 'close-2026-12'), {
      status: 'closed',
      auditChainHeadId: 'log-jangkar-ok',
      auditChainHeadHash: 'c'.repeat(64),
      contentDigest: 'd'.repeat(64),
      updatedAt: serverTimestamp(),
    })
  );
});

test('Tutup buku: data closed DITOLAK diubah lagi', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('monthlyClosings/close-2026-12', closingDocFixed('closed'));

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    updateDoc(doc(db, 'monthlyClosings', 'close-2026-12'), {
      varianceNotes: 'Catatan setelah ditutup',
      updatedAt: serverTimestamp(),
    })
  );
});

test('Tutup buku: transaksi DITERIMA pada periode draft', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt('monthlyClosings/close-2026-12', closingDocFixed('draft'));

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertSucceeds(
    setDoc(doc(db, 'cashflows', 'tx-draft-01'), cashflowDoc(bendaharaUid))
  );
});

test('Tutup buku: cicilan DITERIMA pada invoice periode draft', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt(`invoices/${invoiceId}`, invoiceDocFixed({}, bendaharaUid));
  await seedAt('monthlyClosings/close-2026-12', closingDocFixed('draft'));

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertSucceeds(
    updateDoc(doc(db, 'invoices', invoiceId), {
      paidAmount: 100000,
      status: 'cicilan',
      updatedAt: serverTimestamp(),
    })
  );
});

test('Tutup buku: transaksi DITOLAK pada periode yang sudah closed', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt('monthlyClosings/close-2026-12', closingDocFixed('closed'));

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'cashflows', 'tx-closed-01'), cashflowDoc(bendaharaUid))
  );
});

test('Tutup buku: cicilan bendahara DITERIMA pada invoice periode yang sudah closed (Model B pelunasan tunggakan)', async () => {
  // Model B: pembayaran lump-sum multi-tahun harus bisa melunasi invoice
  // periode lama yang sudah ditutup. Branch khusus bendahara (hanya
  // paidAmount/status/notes/updatedAt) mengizinkan ini; proteksi lainnya
  // (periode terbuka untuk jalur normal, audit log 'bayar_multi') tetap berlaku.
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt(`invoices/${invoiceId}`, invoiceDocFixed({}, bendaharaUid));
  await seedAt('monthlyClosings/close-2026-12', closingDocFixed('closed'));

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertSucceeds(
    updateDoc(doc(db, 'invoices', invoiceId), {
      paidAmount: 100000,
      status: 'cicilan',
      notes: 'Pembayaran multi Rp100.000 (TUNAI) tgl 2026-12-04 — periode tertutup',
      updatedAt: serverTimestamp(),
    })
  );
});

test('Tutup buku: staf tetap DITOLAK menambah paidAmount invoice periode yang sudah closed', async () => {
  await seedUser(stafUid, stafEmail, 'staf', 'Staf Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt(`invoices/${invoiceId}`, invoiceDocFixed({}, bendaharaUid));
  await seedAt('monthlyClosings/close-2026-12', closingDocFixed('closed'));

  const db = verified(stafUid, stafEmail).firestore();
  await assertFails(
    updateDoc(doc(db, 'invoices', invoiceId), {
      paidAmount: 100000,
      status: 'cicilan',
      notes: 'Pembayaran multi Rp100.000 (TUNAI) tgl 2026-12-04',
      updatedAt: serverTimestamp(),
    })
  );
});

test('Opsi 2: tutup buku CREATE closed dengan jangkar valid DITERIMA', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAuditLogChainPredecessor('log-jangkar-ok', 'c'.repeat(64));

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertSucceeds(
    setDoc(doc(db, 'monthlyClosings', 'close-2026-12'), {
      ...closingDocFixed('closed'),
      auditChainHeadId: 'log-jangkar-ok',
      auditChainHeadHash: 'c'.repeat(64),
      contentDigest: 'd'.repeat(64),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
});

test('Opsi 2: tutup buku CREATE closed tanpa jangkar DITOLAK (wajib membawa sidik)', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'monthlyClosings', 'close-2026-12'), {
      ...closingDocFixed('closed'),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
});

test('Opsi 2: tutup buku CREATE closed dengan jangkar ke entri yang tidak ada DITOLAK', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'monthlyClosings', 'close-2026-12'), {
      ...closingDocFixed('closed'),
      auditChainHeadId: 'log-hantu',
      auditChainHeadHash: 'e'.repeat(64),
      contentDigest: 'd'.repeat(64),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
});

test('Opsi 2: tutup buku CREATE closed dengan hash jangkar salah DITOLAK', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAuditLogChainPredecessor('log-jangkar-salah', 'c'.repeat(64));

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'monthlyClosings', 'close-2026-12'), {
      ...closingDocFixed('closed'),
      auditChainHeadId: 'log-jangkar-salah',
      auditChainHeadHash: 'f'.repeat(64),
      contentDigest: 'd'.repeat(64),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
});

test('Opsi 2: tutup buku CREATE closed dengan jangkar parsial DITOLAK', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'monthlyClosings', 'close-2026-12'), {
      ...closingDocFixed('closed'),
      contentDigest: 'd'.repeat(64),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
});

test('Opsi 2: tutup buku CREATE closed akar (tanpa entri sebelumnya) DITERIMA', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertSucceeds(
    setDoc(doc(db, 'monthlyClosings', 'close-2026-12'), {
      ...closingDocFixed('closed'),
      auditChainHeadId: '',
      auditChainHeadHash: '',
      contentDigest: 'd'.repeat(64),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
});

test('Opsi 2: tutup buku draft→closed dengan hash jangkar salah DITOLAK', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAuditLogChainPredecessor('log-jangkar-update', 'c'.repeat(64));
  await seedAt('monthlyClosings/close-2026-12', closingDocFixed('draft'));

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    updateDoc(doc(db, 'monthlyClosings', 'close-2026-12'), {
      status: 'closed',
      auditChainHeadId: 'log-jangkar-update',
      auditChainHeadHash: 'f'.repeat(64),
      contentDigest: 'd'.repeat(64),
      updatedAt: serverTimestamp(),
    })
  );
});

test('Konsistensi periode: tanggal di luar periodMonth DITOLAK', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'cashflows', 'tx-date-mismatch'), {
      ...cashflowDoc(bendaharaUid),
      date: '2026-11-30',
    })
  );
});

test('Panjar: bendahara DITERIMA menyelesaikan LPJ', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt('cashAdvances/advance-uji', advanceDocFixed());

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertSucceeds(
    updateDoc(doc(db, 'cashAdvances', 'advance-uji'), {
      realizedAmount: 450000,
      returnAmount: 50000,
      reimburseAmount: 0,
      status: 'selesai_lpj',
      settlementTxId: 'tx-lpj-uji',
      settlementDate: '2026-12-18',
      settlementNotes: 'LPJ uji selesai',
      updatedAt: serverTimestamp(),
    })
  );
});

test('Panjar: LPJ selesai DITOLAK diubah lagi', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt('cashAdvances/advance-uji', advanceDocFixed('selesai_lpj'));

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    updateDoc(doc(db, 'cashAdvances', 'advance-uji'), {
      settlementNotes: 'Catatan baru',
      updatedAt: serverTimestamp(),
    })
  );
});

test('Tenggat keuangan: bendahara DITERIMA membuat dan menandai selesai', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertSucceeds(setDoc(doc(db, 'calendarDeadlines', 'deadline-uji'), deadlineDoc()));
  await assertSucceeds(
    updateDoc(doc(db, 'calendarDeadlines', 'deadline-uji'), {
      completed: true,
      completedAt: '2026-12-03',
      updatedAt: serverTimestamp(),
    })
  );
});

test('Rekening bank: bendahara DITERIMA membuat baris statement', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('fundSources/fund-uji', fundSourceDocFixed());

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertSucceeds(
    setDoc(doc(db, 'bankStatements', 'stmt-uji'), bankStatementDoc())
  );
});

test('Rekening bank: staf DITOLAK membuat baris statement', async () => {
  await seedUser(stafUid, stafEmail, 'staf', 'Staf Uji');
  await seedAt('fundSources/fund-uji', fundSourceDocFixed());

  const db = verified(stafUid, stafEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'bankStatements', 'stmt-uji'), bankStatementDoc(stafUid))
  );
});

// ---------------------------------------------------------------------------
// Dirty Dozen — security_spec.md §2. Payload persis, bukan test yang "mirip".
// ---------------------------------------------------------------------------

function unverified(uid: string, email: string) {
  return testEnv.authenticatedContext(uid, { email, email_verified: false });
}

test('DD-01 Self-Promotion: non-admin membuat profil admin DITOLAK', async () => {
  const uid = 'dd01_uid';
  const email = 'dd01@example.com';
  const db = verified(uid, email).firestore();
  await assertFails(
    setDoc(doc(db, 'users', uid), userDoc(uid, email, 'admin', 'Penyerang DD01'))
  );
});

test('DD-02 Role Escalation: bendahara mengubah perannya menjadi admin DITOLAK', async () => {
  await seedAt(`users/${bendaharaUid}`, userDocFixed(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji'));

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    updateDoc(doc(db, 'users', bendaharaUid), {
      ...userDocFixed(bendaharaUid, bendaharaEmail, 'admin', 'Bendahara Uji'),
      updatedAt: serverTimestamp(),
    })
  );
});

test('DD-03 Shadow Field Injection: cashflow dengan isApproved DITOLAK', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'cashflows', 'dd03-tx'), {
      ...cashflowDoc(bendaharaUid),
      isApproved: true,
    })
  );
});

test('DD-04 Spoofed Email Unverified: token admin tanpa verifikasi DITOLAK baca dan tulis', async () => {
  await seedAt('categories/cat-uji', categoryDocFixed());

  const db = unverified('dd04_uid', 'lagadethan@gmail.com').firestore();
  await assertFails(getDoc(doc(db, 'categories', 'cat-uji')));
  await assertFails(setDoc(doc(db, 'cashflows', 'dd04-tx'), cashflowDoc('dd04_uid')));
});

test('DD-05 Audit Tampering: admin dan bendahara DITOLAK mengubah atau menghapus log', async () => {
  await seedUser(adminUid, adminEmail, 'admin', 'Admin Uji');
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('auditLogs/dd05-log', auditLogDoc(bendaharaUid, 'bendahara'));

  const adminDb = verified(adminUid, adminEmail).firestore();
  const bendaharaDb = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(updateDoc(doc(adminDb, 'auditLogs', 'dd05-log'), { summary: 'disunting' }));
  await assertFails(deleteDoc(doc(adminDb, 'auditLogs', 'dd05-log')));
  await assertFails(updateDoc(doc(bendaharaDb, 'auditLogs', 'dd05-log'), { summary: 'disunting' }));
  await assertFails(deleteDoc(doc(bendaharaDb, 'auditLogs', 'dd05-log')));
});

test('DD-06 Auditor Write: auditor DITOLAK membuat cashflow dan mengubah invoice', async () => {
  const auditorUid = 'dd06_auditor';
  const auditorEmail = 'dd06@smkmaritimkupang.sch.id';
  await seedUser(auditorUid, auditorEmail, 'auditor', 'Auditor DD06');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt(`invoices/${invoiceId}`, invoiceDocFixed({}, bendaharaUid));

  const db = verified(auditorUid, auditorEmail).firestore();
  await assertFails(setDoc(doc(db, 'cashflows', 'dd06-tx'), cashflowDoc(auditorUid)));
  await assertFails(
    updateDoc(doc(db, 'invoices', invoiceId), {
      paidAmount: 100000,
      status: 'cicilan',
      updatedAt: serverTimestamp(),
    })
  );
});

test('DD-07 Staf Category/Budget Mutation: staf DITOLAK membuat kategori dan mengubah anggaran', async () => {
  await seedUser(stafUid, stafEmail, 'staf', 'Staf Uji');
  await seedAt('budgets/dd07-budget', {
    ...budgetDoc(bendaharaUid),
    createdAt: fixedCreatedAt,
    updatedAt: fixedCreatedAt,
  });

  const db = verified(stafUid, stafEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'categories', 'dd07-cat'), {
      ...categoryDocFixed(stafUid),
      cohortAmounts: { '2024': 275000 },
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(
    updateDoc(doc(db, 'budgets', 'dd07-budget'), {
      allocatedAmount: 9999999,
      updatedAt: serverTimestamp(),
    })
  );
});

test('DD-08 ID Poisoning: ID cashflow dengan karakter ilegal atau 200 karakter DITOLAK', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'cashflows', 'invalid$id!with*badchars'), cashflowDoc(bendaharaUid))
  );
  await assertFails(
    setDoc(doc(db, 'cashflows', 'a'.repeat(200)), cashflowDoc(bendaharaUid))
  );
});

test('DD-09 Overpayment/Negative Amount: staf DITOLAK menulis paidAmount di luar batas', async () => {
  await seedUser(stafUid, stafEmail, 'staf', 'Staf Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt(`invoices/${invoiceId}`, invoiceDocFixed({}, bendaharaUid));

  const db = verified(stafUid, stafEmail).firestore();
  await assertFails(
    updateDoc(doc(db, 'invoices', invoiceId), {
      paidAmount: 600000,
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(
    updateDoc(doc(db, 'invoices', invoiceId), {
      paidAmount: -1000,
      updatedAt: serverTimestamp(),
    })
  );
});

test('DD-10 Terminal State Violation: staf DITOLAK mengubah invoice yang sudah lunas', async () => {
  await seedUser(stafUid, stafEmail, 'staf', 'Staf Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt(
    `invoices/${invoiceId}`,
    invoiceDocFixed({ paidAmount: 500000, status: 'lunas' }, bendaharaUid)
  );

  const db = verified(stafUid, stafEmail).firestore();
  await assertFails(
    updateDoc(doc(db, 'invoices', invoiceId), {
      paidAmount: 400000,
      status: 'cicilan',
      updatedAt: serverTimestamp(),
    })
  );
});

test('DD-10b: bendahara DITERIMA mengoreksi invoice lunas pada periode terbuka (keringanan)', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt(
    `invoices/${invoiceId}`,
    invoiceDocFixed({ paidAmount: 500000, status: 'lunas' }, bendaharaUid)
  );

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertSucceeds(
    updateDoc(doc(db, 'invoices', invoiceId), {
      paidAmount: 400000,
      status: 'cicilan',
      updatedAt: serverTimestamp(),
    })
  );
});

test('DD-11 Identity Spoofing: recordedBy milik orang lain DITOLAK', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());

  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'cashflows', 'dd11-tx'), cashflowDoc(stafUid))
  );
});

test('DD-12 PII Blanket Read: staf DITOLAK get dan list /users', async () => {
  const otherUid = 'dd12_other_uid';
  const otherEmail = 'dd12-other@smkmaritimkupang.sch.id';
  await seedUser(stafUid, stafEmail, 'staf', 'Staf Uji');
  await seedAt(`users/${otherUid}`, userDocFixed(otherUid, otherEmail, 'staf', 'Staf Lain'));

  const db = verified(stafUid, stafEmail).firestore();
  await assertFails(getDoc(doc(db, 'users', otherUid)));
  await assertFails(
    getDocs(query(collection(db, 'users'), where('schoolId', '==', SCHOOL_ID)))
  );
});

// ---------------------------------------------------------------------------
// Model B + Titipan: paymentAllocations & cadetCredits.
// ---------------------------------------------------------------------------

function allocationDocFixed(overrides: Record<string, unknown> = {}) {
  return {
    cashflowId: 'tx-multi-01',
    invoiceId,
    cadetId,
    categoryId: 'cat-uji',
    periodMonth: '2026-12',
    amount: 250000,
    source: 'tunai',
    schoolId: SCHOOL_ID,
    createdBy: bendaharaUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

function creditDocFixed(overrides: Record<string, unknown> = {}) {
  return {
    cadetId,
    categoryId: 'cat-uji',
    balance: 850000,
    schoolId: SCHOOL_ID,
    createdBy: bendaharaUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

test('Model B: bendahara DITERIMA menulis alokasi pembayaran tunai', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt(`invoices/${invoiceId}`, invoiceDocFixed({}, bendaharaUid));
  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertSucceeds(
    setDoc(doc(db, 'paymentAllocations', 'tx-multi-01__inv-uji'), allocationDocFixed())
  );
});

test('Model B: staf DITERIMA menulis alokasi pembayaran (Wakil Bendahara tunai)', async () => {
  await seedUser(stafUid, stafEmail, 'staf', 'Staf Wakil');
  await seedAt(`invoices/${invoiceId}`, invoiceDocFixed({}, bendaharaUid));
  const db = verified(stafUid, stafEmail).firestore();
  await assertSucceeds(
    setDoc(doc(db, 'paymentAllocations', 'tx-multi-staf'), allocationDocFixed({ createdBy: stafUid, cashflowId: 'tx-staf-multi' }))
  );
});

test('Model B: alokasi ke invoice tidak ada DITOLAK', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'paymentAllocations', 'tx-multi-hilang'), allocationDocFixed({ invoiceId: 'inv-tidak-ada' }))
  );
});

test('Model B: alokasi IMMUTABLE — update dan delete DITOLAK meski bendahara', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt(`invoices/${invoiceId}`, invoiceDocFixed({}, bendaharaUid));
  await seedAt('paymentAllocations/alloc-immut', allocationDocFixed());
  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    updateDoc(doc(db, 'paymentAllocations', 'alloc-immut'), { amount: 100000, updatedAt: serverTimestamp() })
  );
  await assertFails(deleteDoc(doc(db, 'paymentAllocations', 'alloc-immut')));
});

test('Titipan: bendahara DITERIMA membuat saldo titipan', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertSucceeds(
    setDoc(doc(db, 'cadetCredits', `${cadetId}__cat-uji`), creditDocFixed())
  );
});

test('Titipan: saldo negatif DITOLAK', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'cadetCredits', `${cadetId}__cat-uji`), creditDocFixed({ balance: -1 }))
  );
});

test('Titipan: saldo fraksional DITOLAK (int)', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'cadetCredits', `${cadetId}__cat-uji`), creditDocFixed({ balance: 100.5 }))
  );
});

test('Titipan: bendahara DITERIMA memperbarui saldo saja', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt(`cadetCredits/${cadetId}__cat-uji`, creditDocFixed());
  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertSucceeds(
    updateDoc(doc(db, 'cadetCredits', `${cadetId}__cat-uji`), {
      balance: 600000,
      updatedAt: serverTimestamp(),
    })
  );
});

test('Titipan: staf DITOLAK memperbarui saldo', async () => {
  await seedUser(stafUid, stafEmail, 'staf', 'Staf Uji');
  await seedAt(`cadetCredits/${cadetId}__cat-uji`, creditDocFixed());
  const db = verified(stafUid, stafEmail).firestore();
  await assertFails(
    updateDoc(doc(db, 'cadetCredits', `${cadetId}__cat-uji`), {
      balance: 600000,
      updatedAt: serverTimestamp(),
    })
  );
});

test('Model B: bendahara DITERIMA menambah paidAmount invoice periode TERTUTUP (pelunasan tunggakan)', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt(`invoices/${invoiceId}`, invoiceDocFixed({ status: 'cicilan', paidAmount: 100000 }, bendaharaUid));
  await seedAt('monthlyClosings/close-2026-12', closingDocFixed('closed'));
  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertSucceeds(
    updateDoc(doc(db, 'invoices', invoiceId), {
      paidAmount: 250000,
      status: 'cicilan',
      notes: 'Pembayaran multi Rp150.000 (TUNAI) tgl 2026-12-04',
      updatedAt: serverTimestamp(),
    })
  );
});

test('Model B: bendahara DITOLAK menurunkan paidAmount pada invoice periode tertutup', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt(`invoices/${invoiceId}`, invoiceDocFixed({ status: 'cicilan', paidAmount: 250000 }, bendaharaUid));
  await seedAt('monthlyClosings/close-2026-12', closingDocFixed('closed'));
  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    updateDoc(doc(db, 'invoices', invoiceId), {
      paidAmount: 100000,
      status: 'cicilan',
      updatedAt: serverTimestamp(),
    })
  );
});

test('Refund titipan: bendahara DITERIMA pengeluaran + kurangi saldo dalam satu batch', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt(`cadetCredits/${cadetId}__cat-uji`, creditDocFixed({ balance: 850000 }));
  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  const batch = writeBatch(db);
  batch.update(doc(db, 'cadetCredits', `${cadetId}__cat-uji`), {
    balance: 600000,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'cashflows', 'tx-refund-01'), {
    ...cashflowDoc(bendaharaUid),
    type: 'pengeluaran',
    amount: 250000,
    categoryId: 'cat-uji',
    categoryName: 'Pengembalian Saldo Titipan',
    invoiceId: '',
    description: 'Refund Saldo Titipan SPP Uji — Taruna Uji — dicatat terpisah',
    paymentMethod: 'tunai',
  });
  await assertSucceeds(batch.commit());
});

test('Refund titipan: staf DITOLAK menambah pengeluaran (penerimaan eksklusif bendahara)', async () => {
  await seedUser(stafUid, stafEmail, 'staf', 'Staf Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt(`cadetCredits/${cadetId}__cat-uji`, creditDocFixed());
  const db = verified(stafUid, stafEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'cashflows', 'tx-refund-staf'), {
      ...cashflowDoc(stafUid),
      type: 'pengeluaran',
      amount: 100000,
      categoryId: 'cat-uji',
      invoiceId: '',
      paymentMethod: 'tunai',
    })
  );
});

test('Wakil Bendahara (staf): penerimaan TUNAI DITERIMA', async () => {
  await seedInvoiceContext('cicilan', 100000);
  await seedUser(stafUid, stafEmail, 'staf', 'Staf Wakil');
  await seedAt('categories/cat-uji', categoryDocFixed());
  const db = verified(stafUid, stafEmail).firestore();
  await assertSucceeds(
    setDoc(doc(db, 'cashflows', 'tx-staf-tunai'), {
      ...cashflowDoc(stafUid),
      type: 'pemasukan',
      amount: 250000,
      categoryId: 'cat-uji',
      invoiceId,
      cadetId,
      paymentMethod: 'tunai',
    })
  );
});

test('Wakil Bendahara (staf): penerimaan TRANSFER DITOLAK', async () => {
  await seedUser(stafUid, stafEmail, 'staf', 'Staf Wakil');
  await seedAt('categories/cat-uji', categoryDocFixed());
  const db = verified(stafUid, stafEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'cashflows', 'tx-staf-transfer'), {
      ...cashflowDoc(stafUid),
      type: 'pemasukan',
      amount: 250000,
      categoryId: 'cat-uji',
      invoiceId,
      cadetId,
      paymentMethod: 'transfer',
    })
  );
});

test('Wakil Bendahara (staf): multi lump-sum TUNAI -> invoice + alokasi DITERIMA (batch)', async () => {
  await seedUser(stafUid, stafEmail, 'staf', 'Staf Wakil');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt(`invoices/${invoiceId}`, invoiceDocFixed({}, bendaharaUid));
  const db = verified(stafUid, stafEmail).firestore();
  const batch = writeBatch(db);
  batch.update(doc(db, 'invoices', invoiceId), {
    paidAmount: 250000,
    status: 'cicilan',
    notes: 'Pembayaran multi Rp250.000 (TUNAI) tgl 2026-12-04 — Wakil Bendahara',
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'paymentAllocations', 'tx-staf-multi__inv-uji'), {
    ...allocationDocFixed({ createdBy: stafUid, cashflowId: 'tx-staf-multi' }),
  });
  batch.set(doc(db, 'cashflows', 'tx-staf-multi'), {
    ...cashflowDoc(stafUid),
    type: 'pemasukan',
    amount: 250000,
    categoryId: 'cat-uji',
    invoiceId,
    cadetId,
    paymentMethod: 'tunai',
  });
  await assertSucceeds(batch.commit());
});

test('Wakil Bendahara (staf): refund titipan (pengeluaran) DITOLAK', async () => {
  await seedUser(stafUid, stafEmail, 'staf', 'Staf Wakil');
  await seedAt('categories/cat-uji', categoryDocFixed());
  const db = verified(stafUid, stafEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'cashflows', 'tx-staf-refund'), {
      ...cashflowDoc(stafUid),
      type: 'pengeluaran',
      amount: 100000,
      categoryId: 'cat-uji',
      invoiceId: '',
      cadetId,
      paymentMethod: 'tunai',
    })
  );
});

test('Model B: bayar multi satu batch (invoice+alokasi+titipan+kas+audit bayar_multi) DITERIMA', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt(`invoices/${invoiceId}`, invoiceDocFixed({}, bendaharaUid));
  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  const batch = writeBatch(db);
  batch.update(doc(db, 'invoices', invoiceId), {
    paidAmount: 250000,
    status: 'cicilan',
    notes: 'Pembayaran multi Rp325.000 (TUNAI) tgl 2026-12-04',
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'paymentAllocations', 'tx-multi-regresi__inj-uji'), allocationDocFixed({ cashflowId: 'tx-multi-regresi' }));
  batch.set(doc(db, `cadetCredits/${cadetId}__cat-uji`), creditDocFixed());
  batch.set(doc(db, 'cashflows', 'tx-multi-regresi'), {
    ...cashflowDoc(bendaharaUid),
    type: 'pemasukan',
    amount: 325000,
    invoiceId,
    cadetId,
    paymentMethod: 'tunai',
  });
  batch.set(doc(db, 'auditLogs', 'log-multi-regresi'), {
    ...auditLogDoc(bendaharaUid, 'bendahara'),
    action: 'bayar_multi',
    entityType: 'cashflow',
    entityId: 'tx-multi-regresi',
    summary: 'Pembayaran multi Rp325.000 — alokasi 1 tagihan + titipan Rp75.000',
    amount: 325000,
  });
  await assertSucceeds(batch.commit());
});

test('Refund titipan: satu batch (saldo+kas+audit refund_titipan) DITERIMA', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt(`cadetCredits/${cadetId}__cat-uji`, creditDocFixed({ balance: 850000 }));
  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  const batch = writeBatch(db);
  batch.update(doc(db, `cadetCredits/${cadetId}__cat-uji`), {
    balance: 600000,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'cashflows', 'tx-refund-regresi'), {
    ...cashflowDoc(bendaharaUid),
    type: 'pengeluaran',
    amount: 250000,
    categoryId: 'cat-uji',
    categoryName: 'Pengembalian Saldo Titipan',
    invoiceId: '',
    cadetId,
    paymentMethod: 'tunai',
  });
  batch.set(doc(db, 'auditLogs', 'log-refund-regresi'), {
    ...auditLogDoc(bendaharaUid, 'bendahara'),
    action: 'refund_titipan',
    entityType: 'cashflow',
    entityId: 'tx-refund-regresi',
    summary: 'Refund titipan Rp250.000 — sisa Rp600.000',
    amount: 250000,
  });
  await assertSucceeds(batch.commit());
});

test('Wakil Bendahara (staf): titipan boleh NAIK, DITOLAK turun (refund eksklusif bendahara)', async () => {
  await seedUser(stafUid, stafEmail, 'staf', 'Staf Wakil');
  await seedAt(`cadetCredits/${cadetId}__cat-uji`, creditDocFixed({ balance: 600000 }));
  const db = verified(stafUid, stafEmail).firestore();
  await assertSucceeds(
    updateDoc(doc(db, 'cadetCredits', `${cadetId}__cat-uji`), {
      balance: 850000,
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(
    updateDoc(doc(db, 'cadetCredits', `${cadetId}__cat-uji`), {
      balance: 100000,
      updatedAt: serverTimestamp(),
    })
  );
});

test('Counters: bendahara DITERIMA mengubah counter nomor referensi (seq >= 1)', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertSucceeds(
    setDoc(doc(db, 'counters', 'ref-KM-202611'), {
      prefix: 'KM',
      periodMonth: '2026-11',
      seq: 1,
      schoolId: SCHOOL_ID,
      updatedAt: serverTimestamp(),
    })
  );
});

test('Counters: DITOLAK dengan seq <= 0', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'counters', 'ref-KM-202611'), {
      prefix: 'KM',
      periodMonth: '2026-11',
      seq: 0,
      schoolId: SCHOOL_ID,
      updatedAt: serverTimestamp(),
    })
  );
});

test('Counters: staf DITERIMA menulis counter (staf merekam pembayaran)', async () => {
  await seedUser(stafUid, stafEmail, 'staf', 'Staf Uji');
  const db = verified(stafUid, stafEmail).firestore();
  await assertSucceeds(
    setDoc(doc(db, 'counters', 'ref-KM-202611'), {
      prefix: 'KM',
      periodMonth: '2026-11',
      seq: 1,
      schoolId: SCHOOL_ID,
      updatedAt: serverTimestamp(),
    })
  );
});

function counterDoc(seq: number, prefix = 'KM', periodMonth = '2026-11') {
  return { prefix, periodMonth, seq, schoolId: SCHOOL_ID, updatedAt: serverTimestamp() };
}

async function seedCounter(seq: number) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'counters', 'ref-KM-202611'), counterDoc(seq));
  });
}

test('Counters: auditor boleh MEMBACA tetapi DITOLAK menulis counter', async () => {
  const auditorUid = 'auditor_uid';
  const auditorEmail = 'auditor@smkmaritimkupang.sch.id';
  await seedUser(auditorUid, auditorEmail, 'auditor', 'Auditor Uji');
  await seedCounter(4);
  const db = verified(auditorUid, auditorEmail).firestore();
  await assertSucceeds(getDoc(doc(db, 'counters', 'ref-KM-202611')));
  await assertFails(setDoc(doc(db, 'counters', 'ref-KM-202611'), counterDoc(5)));
  await assertFails(setDoc(doc(db, 'counters', 'ref-KK-202611'), counterDoc(1, 'KK')));
});

test('Counters: update DITERIMA hanya naik tepat satu; reset/lompat/mundur DITOLAK', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedCounter(4);
  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  const ref = doc(db, 'counters', 'ref-KM-202611');
  // Reset ke 1 = nomor kuitansi lama terbit ulang (nomor dobel).
  await assertFails(setDoc(ref, counterDoc(1)));
  await assertFails(setDoc(ref, counterDoc(3)));
  await assertFails(setDoc(ref, counterDoc(7)));
  await assertSucceeds(setDoc(ref, counterDoc(5)));
});

test('Counters: create DITOLAK bila seq bukan 1 atau id tidak cocok dengan prefix + bulan', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(setDoc(doc(db, 'counters', 'ref-KM-202611'), counterDoc(50)));
  await assertFails(setDoc(doc(db, 'counters', 'ref-KM-202611'), counterDoc(1, 'KK')));
  await assertFails(setDoc(doc(db, 'counters', 'ref-KM-202611'), counterDoc(1, 'KM', '2026-12')));
});

test('Counters: staf luar (tanpa profil) DITOLAK menulis counter', async () => {
  const db = verified(outsiderUid, outsiderEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'counters', 'ref-KM-202611'), {
      prefix: 'KM',
      periodMonth: '2026-11',
      seq: 1,
      schoolId: SCHOOL_ID,
      updatedAt: serverTimestamp(),
    })
  );
});

// ---------------------------------------------------------------------------
// Seed cloud + titipan di invoice baru + format id closing.
// seedCloudData (FinanceContext) menulis majors/classes/categories/
// fundSources/cadets/cadetContacts/auditLogs dalam SATU batch sebagai admin;
// skenario ini meniru komposisi itu melawan rules yang sama dengan produksi.
// ---------------------------------------------------------------------------

test('Seed cloud: admin DITERIMA menulis master data awal dalam satu batch; kelola kategori tetap ditolak', async () => {
  await seedUser(adminUid, adminEmail, 'admin', 'Admin Uji');
  const db = verified(adminUid, adminEmail).firestore();
  const now = serverTimestamp();
  const batch = writeBatch(db);
  batch.set(doc(db, 'majors', 'major-seed'), { ...majorDocFixed(adminUid), createdAt: now, updatedAt: now });
  batch.set(doc(db, 'classes', 'class-seed'), { ...classDocFixed(adminUid), createdAt: now, updatedAt: now });
  batch.set(doc(db, 'categories', 'cat-seed'), { ...categoryDocFixed(adminUid), createdAt: now, updatedAt: now });
  batch.set(doc(db, 'fundSources', 'fund-seed'), { ...fundSourceDocFixed(adminUid), createdAt: now, updatedAt: now });
  batch.set(doc(db, 'cadets', cadetId), { ...cadetDocFixed(adminUid), classId: 'class-seed', createdAt: now, updatedAt: now });
  batch.set(doc(db, 'cadetContacts', cadetId), { ...contactDocFixed(adminUid), updatedAt: now });
  batch.set(doc(db, 'auditLogs', 'log-seed'), auditLogDoc(adminUid, 'admin', adminEmail, 'Admin Uji'));
  await assertSucceeds(batch.commit());
  // Pengecualian admin hanya CREATE untuk seed; mengelola kategori tetap bendahara.
  await assertFails(updateDoc(doc(db, 'categories', 'cat-seed'), { name: 'Diganti Admin', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(db, 'fundSources', 'fund-seed'), { name: 'Diganti Admin', updatedAt: serverTimestamp() }));
});

test('Titipan: invoice baru + alokasi titipan dibuat dalam satu batch DITERIMA (bendahara)', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  await seedAt('categories/cat-uji', categoryDocFixed());
  await seedAt(`cadets/${cadetId}`, cadetDocFixed(bendaharaUid));
  await seedAt(`cadetCredits/${cadetId}__cat-uji`, creditDocFixed());
  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  const batch = writeBatch(db);
  batch.set(doc(db, 'invoices', 'inv-titipan-baru'), {
    ...invoiceDocFixed({ paidAmount: 75000, status: 'cicilan' }, bendaharaUid),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(
    doc(db, 'paymentAllocations', 'titipan-inv-titipan-baru'),
    allocationDocFixed({ invoiceId: 'inv-titipan-baru', cashflowId: '', source: 'titipan', amount: 75000 })
  );
  batch.update(doc(db, 'cadetCredits', `${cadetId}__cat-uji`), { balance: 775000, updatedAt: serverTimestamp() });
  await assertSucceeds(batch.commit());
});

test('Titipan: staf DITOLAK alokasi titipan ke invoice yang belum ada di server', async () => {
  await seedUser(stafUid, stafEmail, 'staf', 'Staf Uji');
  const db = verified(stafUid, stafEmail).firestore();
  await assertFails(
    setDoc(
      doc(db, 'paymentAllocations', 'titipan-staf-hantu'),
      allocationDocFixed({ invoiceId: 'inv-belum-ada', cashflowId: '', source: 'titipan', createdBy: stafUid })
    )
  );
});

test('Tutup buku: id dokumen wajib close-<periodMonth> saat create', async () => {
  await seedUser(bendaharaUid, bendaharaEmail, 'bendahara', 'Bendahara Uji');
  const db = verified(bendaharaUid, bendaharaEmail).firestore();
  await assertFails(
    setDoc(doc(db, 'monthlyClosings', 'closing-bebas'), {
      ...closingDocFixed('draft'),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
  await assertSucceeds(
    setDoc(doc(db, 'monthlyClosings', 'close-2026-12'), {
      ...closingDocFixed('draft'),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
});
