import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import {defineConfig} from 'vite';

// R-7: `__dirname` tidak tersedia pada config loader native Vite. `import.meta.dirname`
// setara dan menghilangkan peringatan build tanpa mengubah perilaku alias.
export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss()],
    build: {
      chunkSizeWarningLimit: 1100,
      rollupOptions: {
        output: {
          // Vendor dipisah agar perubahan kode aplikasi tidak membatalkan
          // cache chunk besar (firebase/react jarang berubah; chunk utama
          // aplikasi jauh lebih kecil dan lebih sering berganti hash).
          manualChunks(id) {
            if (id.includes('node_modules/@firebase/firestore') || id.includes('node_modules/firebase/firestore')) return 'vendorFirestore';
            if (id.includes('node_modules/firebase') || id.includes('node_modules/@firebase')) return 'vendorFirebase';
            if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/') || id.includes('node_modules/scheduler/')) return 'vendorReact';
            return undefined;
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
