/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: 'var(--bg)',
        panel: 'var(--surface)',
        'surface-elevated': 'var(--surface-elevated)',
        line: 'var(--border)',
        muted: 'var(--text-secondary)',
        accent: 'var(--accent)',
        'accent-blue': 'var(--accent-blue)',
        'electric-blue': 'var(--electric-blue)',
        danger: 'var(--danger)',
        warning: 'var(--warning)',
        'signal-red': 'var(--signal-red)',
        'signal-yellow': 'var(--signal-yellow)',
        'signal-green': 'var(--signal-green)',
        'app-canvas': 'var(--app-canvas)',
        'app-panel': 'var(--app-panel)',
        'app-line': 'var(--app-line)',
        'app-text': 'var(--app-text)',
        'app-muted': 'var(--app-muted)',
        'app-accent': 'var(--accent)',
        'app-danger': 'var(--danger)',
        'app-warning': 'var(--warning)',
        'app-success': 'var(--success)',
      },
      boxShadow: {
        panel: 'var(--shadow-panel)',
      },
    },
  },
  plugins: [],
}
