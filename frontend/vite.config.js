import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig(function (_a) {
    var mode = _a.mode;
    var env = loadEnv(mode, process.cwd(), '');
    var backend = env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:8000';
    return {
        plugins: [react()],
        build: {
            // Keep the map-only rendering engines out of the main dashboard bundle.
            rolldownOptions: {
                output: {
                    codeSplitting: {
                        groups: [
                            { name: 'maplibre', test: /node_modules[\\/]maplibre-gl[\\/]/, priority: 20, maxSize: 450 * 1024 },
                            { name: 'three', test: /node_modules[\\/]three[\\/]/, priority: 10, maxSize: 450 * 1024 },
                        ],
                    },
                },
            },
        },
        server: {
            host: '127.0.0.1',
            port: 5173,
            proxy: {
                '/api': { target: backend, changeOrigin: true },
                '/health': { target: backend, changeOrigin: true },
                '/ws': { target: backend, ws: true },
            },
        },
    };
});
