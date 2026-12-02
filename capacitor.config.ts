import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'io.github.ssl3434.niastudio',
  appName: 'Nia Studio',
  webDir: 'dist',
  backgroundColor: '#121212',
  plugins: {
    SystemBars: {
      // Keep the editor clear of the status/navigation bars (the CSS uses env(safe-area-inset-*)).
      insetsHandling: 'native',
      initialViewportFitValueHint: 'cover',
      style: 'DARK',
    },
  },
};

export default config;
