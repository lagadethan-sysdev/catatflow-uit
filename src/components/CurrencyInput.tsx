import { useLayoutEffect, useRef, type InputHTMLAttributes } from 'react';

/** Menyaring input menjadi digit mentah; nol di depan dibuang agar tidak tampil "0.010". */
export function currencyDigits(value: string | number): string {
  return String(value).replace(/\D/g, '').replace(/^0+(?=\d)/, '');
}

/** Memberi pemisah titik ribuan pada digit mentah. */
export function formatCurrencyDigits(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

type CurrencyInputProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'value' | 'onChange' | 'min' | 'max' | 'step'
> & {
  value: string | number;
  /** Menerima digit mentah tanpa titik, aman untuk `Number(...)` di pemanggil. */
  onValueChange: (digits: string) => void;
};

/** Input nominal rupiah: menampilkan titik ribuan, menyimpan digit mentah. */
export function CurrencyInput({ value, onValueChange, ...props }: CurrencyInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const digitsBeforeCaret = useRef<number | null>(null);
  const display = formatCurrencyDigits(currencyDigits(value));

  useLayoutEffect(() => {
    const input = inputRef.current;
    const count = digitsBeforeCaret.current;
    if (!input || count === null) return;
    digitsBeforeCaret.current = null;
    let position = 0;
    let seen = 0;
    while (position < input.value.length && seen < count) {
      if (/\d/.test(input.value[position])) seen += 1;
      position += 1;
    }
    input.setSelectionRange(position, position);
  }, [display]);

  return (
    <input
      {...props}
      ref={inputRef}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      value={display}
      onChange={(e) => {
        const caret = e.currentTarget.selectionStart ?? e.currentTarget.value.length;
        digitsBeforeCaret.current = currencyDigits(e.currentTarget.value.slice(0, caret)).length;
        onValueChange(currencyDigits(e.currentTarget.value));
      }}
    />
  );
}
