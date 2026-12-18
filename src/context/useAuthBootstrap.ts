import { useEffect } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  doc,
  getDoc,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  SCHOOL_ID,
  UserProfile,
  UserRole,
} from '../types/finance';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
} from '../services/firebase';

import {
  emailToInviteId,
} from '../utils/financeRules';

import {
  AccessBlockInfo,
  AppMode,
} from './financeContextTypes';
import { toIsoString } from './financeContextUtils';

import type { Dispatch, SetStateAction } from 'react';

/**
 * Bootstrap sesi Firebase Auth (onAuthStateChanged): login Google, klaim
 * undangan staf, blokir akun tanpa profil (K-1), dan jalur mode demo.
 * Dipindah dari FinanceContext.tsx (slice refactor); isi effect identik byte
 * dengan aslinya — state dan callback tetap dimiliki FinanceProvider.
 */
type Props = {
  setFbUser: Dispatch<SetStateAction<User | null>>;
  setLoadingData: Dispatch<SetStateAction<boolean>>;
  setMode: Dispatch<SetStateAction<AppMode>>;
  setAuthReady: Dispatch<SetStateAction<boolean>>;
  setAccessBlock: Dispatch<SetStateAction<AccessBlockInfo | null>>;
  setCurrentUser: Dispatch<SetStateAction<UserProfile | null>>;
  enterDemoMode: (role?: UserRole) => Promise<void>;
  notifyError: (msg: string) => void;
};

export function useAuthBootstrap({
  setFbUser,
  setLoadingData,
  setMode,
  setAuthReady,
  setAccessBlock,
  setCurrentUser,
  enterDemoMode,
  notifyError,
}: Props) {
  // Check ?autostart=1 for immediate interactive preview / verification
  // Hanya dev: di build produksi parameter ini tidak dikenali, sehingga tidak
  // ada jalur melewati halaman login. e2e memakai tombol tampak "Buka Mode Pratinjau".
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const shouldAutostart = import.meta.env.DEV && params.get('autostart') === '1';
    const requestedRole = params.get('role') as UserRole | null;
    const validRoles: UserRole[] = ['admin', 'bendahara', 'auditor'];
    const initialDemoRole: UserRole =
      requestedRole && validRoles.includes(requestedRole) ? requestedRole : 'bendahara';

    const unsub = onAuthStateChanged(auth, async (user) => {
      setFbUser(user);
      if (user) {
        try {
          setLoadingData(true);
          const userRef = doc(db, 'users', user.uid);
          const snap = await getDoc(userRef);
          // Samakan dengan rules (banding persis terhadap token.email):
          // perbandingan case-insensitive di sini membuat klien mengambil
          // jalur bootstrap lalu batch-nya ditolak rules tanpa jalan keluar
          // selain reload. Gagal tertutup ke layar belum-terdaftar lebih baik.
          const isBootAdmin = user.email === BOOTSTRAP_ADMIN_EMAIL && user.emailVerified;

          if (!snap.exists()) {
            // --- TEMUAN K-1: TIDAK ADA LAGI PENDAFTARAN MANDIRI ---
            // Dulu blok ini membuat profil `auditor` aktif untuk siapa pun yang
            // berhasil login Google, sehingga orang luar bisa membaca seluruh
            // data keuangan dan PII taruna. Sekarang satu-satunya jalan masuk
            // adalah undangan yang dibuat Admin Sistem di /staffInvites.
            let assignedName = (user.displayName || user.email?.split('@')[0] || 'Staf Sekolah').slice(0, 100);
            let claimedInviteId = '';
            let invitedRole: UserRole | null = null;

            if (!isBootAdmin && user.email) {
              const candidateId = emailToInviteId(user.email);
              try {
                const inviteSnap = await getDoc(doc(db, 'staffInvites', candidateId));
                if (inviteSnap.exists()) {
                  const invData = inviteSnap.data();
                  if (invData.active === true && invData.claimed === false) {
                    invitedRole = invData.role as UserRole;
                    if (typeof invData.displayName === 'string' && invData.displayName.trim().length >= 2) {
                      assignedName = invData.displayName.trim().slice(0, 100);
                    }
                    claimedInviteId = candidateId;
                  }
                }
              } catch {
                // Undangan tidak terbaca / tidak ada — diperlakukan sebagai belum terdaftar.
              }
            }

            const effectiveRole: UserRole | null = isBootAdmin ? 'admin' : invitedRole;

            if (!effectiveRole) {
              // Login Google sah, tetapi tidak ada undangan yang bisa diklaim.
              // Jangan menulis apa pun ke Firestore; cukup tampilkan penjelasan.
              setCurrentUser(null);
              setAccessBlock({ reason: 'not_registered', email: user.email ?? '' });
              setMode('unregistered');
              return;
            }

            const batch = writeBatch(db);
            batch.set(userRef, {
              uid: user.uid,
              email: user.email ?? '',
              displayName: assignedName,
              role: effectiveRole,
              active: true,
              inviteId: claimedInviteId,
              schoolId: SCHOOL_ID,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            if (claimedInviteId) {
              batch.update(doc(db, 'staffInvites', claimedInviteId), {
                claimed: true,
                claimedByUid: user.uid,
                updatedAt: serverTimestamp(),
              });
            }
            await batch.commit();

            setCurrentUser({
              id: user.uid,
              uid: user.uid,
              email: user.email ?? '',
              displayName: assignedName,
              role: effectiveRole,
              active: true,
              inviteId: claimedInviteId,
              schoolId: SCHOOL_ID,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            });
            setAccessBlock(null);
            setMode('cloud');
          } else {
            const d = snap.data();

            // Profil ada tetapi dinonaktifkan Admin: aturan Firestore menolak
            // seluruh pembacaan, jadi jangan lanjut ke mode cloud.
            if (!isBootAdmin && d.active !== true) {
              setCurrentUser(null);
              setAccessBlock({ reason: 'inactive', email: String(d.email ?? user.email ?? '') });
              setMode('unregistered');
              return;
            }

            setCurrentUser({
              id: snap.id,
              uid: d.uid,
              email: d.email,
              displayName: d.displayName,
              role: isBootAdmin ? 'admin' : (d.role as UserRole),
              active: Boolean(d.active),
              inviteId: String(d.inviteId ?? ''),
              schoolId: d.schoolId,
              createdAt: toIsoString(d.createdAt),
              updatedAt: toIsoString(d.updatedAt),
            });
            setAccessBlock(null);
            setMode('cloud');
          }
        } catch (err) {
          handleFirestoreError(err, OperationType.GET, `users/${user.uid}`);
        } finally {
          setLoadingData(false);
          setAuthReady(true);
        }
      } else {
        setAuthReady(true);
        if (shouldAutostart) {
          void enterDemoMode(initialDemoRole).catch((err) => {
            notifyError(
              `Gagal membuka mode demo: ${err instanceof Error ? err.message : 'data demo rusak'}`
            );
          });
        }
      }
    });

    return () => unsub();
  }, [enterDemoMode, notifyError]);
}
