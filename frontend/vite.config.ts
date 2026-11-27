import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const envVars = loadEnv(mode, process.cwd(), 'VITE_');
  const requireApiUrl =
    process.env.VERCEL_ENV === 'production' || process.env.REQUIRE_VITE_API_URL === 'true';

  if (mode === 'production' && requireApiUrl && !envVars.VITE_API_URL) {
    throw new Error('VITE_API_URL must be set for production builds');
  }

  return {
    plugins: [react()],
    server: {
      port: 5173,
      proxy: {
        '/api': {
          target: 'http://localhost:5000',
          changeOrigin: true,
        },
      },
    },
  };
});
