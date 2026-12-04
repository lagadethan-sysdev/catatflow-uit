import emblemUrl from './images/emblem_smk_maritim_kupang_1796090850302.jpg';

// R-7: Vite memberi URL hashing sendiri. Modul ini sengaja dipisah dari
// `types/finance.ts` agar test Node tidak perlu memuat berkas .jpg.
export const EMBLEM_IMAGE_PATH = emblemUrl;
