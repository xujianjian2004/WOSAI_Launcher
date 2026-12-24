import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// https://vitejs.dev/config/
export default defineConfig({
    // Tailwind 4 runs as a Vite plugin; the PostCSS pipeline and the JS config
    // are gone, the theme tokens now live in index.css.
    plugins: [react(), tailwindcss()],
    base: './', // Crucial for Electron: ensures assets are loaded relatively
    server: {
        port: 5174, // Keep separate from the Vplugins development server on 5173
        host: '127.0.0.1', // Match Electron exactly; avoid IPv4/IPv6 localhost ambiguity
        strictPort: true, // Fail if port is already in use
        open: false, // Electron opens the window, not Vite
        // The test suite unpacks fixtures under .cache and renames whole
        // directories; a watcher holding them open makes Windows answer EPERM.
        watch: { ignored: ['**/.cache/**', '**/dist/**', '**/dist-electron/**'] }
    },
    build: {
        // Production optimizations
        minify: 'terser',
        terserOptions: {
            compress: {
                drop_console: true, // Remove console.log in production
                drop_debugger: true
            },
            mangle: true
        },
        sourcemap: false, // Disable sourcemaps for security
        rollupOptions: {
            output: {
                // Consistent chunk naming for better caching
                entryFileNames: 'assets/[name]-[hash].js',
                chunkFileNames: 'assets/[name]-[hash].js',
                assetFileNames: 'assets/[name]-[hash].[ext]',
                // Stable vendor split: framework code changes far less often than app
                // code, so users keep the cached copy across releases.
                manualChunks(id: string) {
                    if (id.includes('node_modules')) {
                        if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id))
                            return 'vendor-react';
                        if (id.includes('lucide-react')) return 'vendor-icons';
                        return 'vendor';
                    }
                    return null;
                }
            }
        }
    }
});
