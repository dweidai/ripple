/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./public/index.html', './public/app.js'],
  theme: {
    extend: {
      colors: {
        canvas: '#f4f3f0',
        line: '#e6e4de',
        ink: {
          DEFAULT: '#1c1917',
          secondary: '#57534e',
          muted: '#78716c',
        },
        brand: {
          50: '#fff7ed',
          100: '#ffedd5',
          400: '#fb923c',
          500: '#f97316',
          600: '#ea580c',
          coral: '#f97316',
          coralHover: '#ea580c',
          peachBg: '#fff7ed',
          borderSubtle: '#fed7aa',
        },
        surface: {
          canvas: '#f4f3f0',
          card: '#ffffff',
          subtle: '#f8f7f4',
          code: '#fbfaf8',
          muted: '#efede8',
        },
        agy: {
          DEFAULT: '#2563eb',
          soft: '#eff6ff',
          border: '#bfdbfe',
        },
        muse: {
          DEFAULT: '#7c3aed',
          soft: '#f5f3ff',
          border: '#ddd6fe',
        },
        openclaw: {
          DEFAULT: '#b45309',
          soft: '#fffbeb',
          border: '#fde68a',
        },
      },
      borderRadius: {
        '2.5xl': '1.25rem',
        '3xl': '1.5rem',
        '4xl': '2rem',
      },
      boxShadow: {
        soft: '0 1px 2px rgba(28, 25, 23, 0.04), 0 8px 24px rgba(28, 25, 23, 0.04)',
        card: '0 1px 2px rgba(28, 25, 23, 0.04), 0 6px 18px rgba(28, 25, 23, 0.03)',
        bubble: '0 1px 2px rgba(28, 25, 23, 0.03)',
        btn: '0 1px 2px rgba(28, 25, 23, 0.06)',
      },
    },
  },
  plugins: [require('@tailwindcss/forms')],
};
