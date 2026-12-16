// Satu sumber untuk petunjuk gulir horizontal tabel: teks dan titik potong breakpoint
// sebelumnya disalin di 14 tempat dengan tiga ambang berbeda (sm / lg / 2xl).
const HIDE_FROM = {
  sm: 'sm:hidden',
  lg: 'lg:hidden',
  xl: 'xl:hidden',
  min1400: 'min-[1400px]:hidden',
  min1600: 'min-[1600px]:hidden',
  '2xl': '2xl:hidden',
} as const;

type TableScrollHintProps = {
  /** Petunjuk disembunyikan mulai breakpoint ini karena tabel sudah muat penuh. */
  hideFrom?: keyof typeof HIDE_FROM;
  className?: string;
};

export function TableScrollHint({ hideFrom = 'sm', className = '' }: TableScrollHintProps) {
  return (
    <p className={`mb-2 text-[11px] text-slate-500 ${HIDE_FROM[hideFrom]} ${className}`.trim()}>
      Geser tabel ke samping untuk melihat kolom lainnya.
    </p>
  );
}
