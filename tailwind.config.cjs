/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        base: { DEFAULT: '#0D0D10', card: '#16161B', soft: '#1D1D24' },
        brand: { DEFAULT: '#FF6B00', hover: '#FF8533', dim: '#FF6B0026' },
        ink: { DEFAULT: '#FFFFFF', body: '#E4E4E7', muted: '#A1A1AA' },
        line: '#27272A',
        danger: '#FF3B30',
        ok: '#22C55E',
      },
      fontFamily: { sans: ['"Segoe UI"', 'Inter', 'system-ui', 'sans-serif'] },
      boxShadow: { glow: '0 0 0 1px #FF6B0055, 0 8px 30px -8px #FF6B0066' },
    },
  },
  plugins: [],
}
