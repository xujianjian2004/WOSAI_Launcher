/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './index.html',
    './App.tsx',
    './components/**/*.{ts,tsx}',
    './i18n/**/*.{ts,tsx}',
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['var(--font-ui)'],
        mono: ['var(--font-terminal)'],
      },
      colors: {
        // Subtle hover / pressed washes (a text mix, not a solid grey block)
        wash: 'var(--wash)',
        control: 'rgb(var(--control-border) / <alpha-value>)',
        brand: 'rgb(var(--blue-400) / <alpha-value>)',
        brandInk: 'rgb(var(--brand-ink) / <alpha-value>)',
        brandSoft: 'var(--brand-soft)',
        washStrong: 'var(--wash-strong)',
        // Semantic status colours (ink + surface + border)
        statusSuccess: 'rgb(var(--status-success) / <alpha-value>)',
        statusWarning: 'rgb(var(--status-warning) / <alpha-value>)',
        statusDanger: 'rgb(var(--status-danger) / <alpha-value>)',
        statusInfo: 'rgb(var(--status-info) / <alpha-value>)',
        statusSuccessSoft: 'var(--status-success-soft)',
        statusSuccessStrong: 'var(--status-success-strong)',
        statusSuccessBorder: 'var(--status-success-border)',
        statusWarningSoft: 'var(--status-warning-soft)',
        statusWarningStrong: 'var(--status-warning-strong)',
        statusWarningBorder: 'var(--status-warning-border)',
        statusDangerSoft: 'var(--status-danger-soft)',
        statusDangerStrong: 'var(--status-danger-strong)',
        statusDangerBorder: 'var(--status-danger-border)',
        statusInfoSoft: 'var(--status-info-soft)',
        statusInfoStrong: 'var(--status-info-strong)',
        statusInfoBorder: 'var(--status-info-border)',
        // Every colour is driven by the CSS variables defined in index.css,
        // so a single theme switch re-skins the whole app (light + dark).
        gray: {
          100: 'rgb(var(--gray-100) / <alpha-value>)',
          200: 'rgb(var(--gray-200) / <alpha-value>)',
          300: 'rgb(var(--gray-300) / <alpha-value>)',
          400: 'rgb(var(--gray-400) / <alpha-value>)',
          500: 'rgb(var(--gray-500) / <alpha-value>)',
          600: 'rgb(var(--gray-600) / <alpha-value>)',
          700: 'rgb(var(--gray-700) / <alpha-value>)',
          750: 'rgb(var(--gray-750) / <alpha-value>)',
          800: 'rgb(var(--gray-800) / <alpha-value>)',
          850: 'rgb(var(--gray-850) / <alpha-value>)',
          900: 'rgb(var(--gray-900) / <alpha-value>)',
          950: 'rgb(var(--gray-950) / <alpha-value>)',
        },
        blue: {
          300: 'rgb(var(--blue-300) / <alpha-value>)',
          400: 'rgb(var(--blue-400) / <alpha-value>)',
          500: 'rgb(var(--blue-500) / <alpha-value>)',
          600: 'rgb(var(--blue-600) / <alpha-value>)',
          700: 'rgb(var(--blue-700) / <alpha-value>)',
        },
        purple: {
          300: 'rgb(var(--purple-300) / <alpha-value>)',
          400: 'rgb(var(--purple-400) / <alpha-value>)',
          500: 'rgb(var(--purple-500) / <alpha-value>)',
          600: 'rgb(var(--purple-600) / <alpha-value>)',
        },
        green: {
          300: 'rgb(var(--green-300) / <alpha-value>)',
          400: 'rgb(var(--green-400) / <alpha-value>)',
          500: 'rgb(var(--green-500) / <alpha-value>)',
          600: 'rgb(var(--green-600) / <alpha-value>)',
        },
        red: {
          300: 'rgb(var(--red-300) / <alpha-value>)',
          400: 'rgb(var(--red-400) / <alpha-value>)',
          500: 'rgb(var(--red-500) / <alpha-value>)',
          600: 'rgb(var(--red-600) / <alpha-value>)',
        },
        amber: {
          300: 'rgb(var(--amber-300) / <alpha-value>)',
          400: 'rgb(var(--amber-400) / <alpha-value>)',
          500: 'rgb(var(--amber-500) / <alpha-value>)',
          600: 'rgb(var(--amber-600) / <alpha-value>)',
        },
        yellow: {
          300: 'rgb(var(--yellow-300) / <alpha-value>)',
          400: 'rgb(var(--yellow-400) / <alpha-value>)',
          500: 'rgb(var(--yellow-500) / <alpha-value>)',
          600: 'rgb(var(--yellow-600) / <alpha-value>)',
        },
        cyan: {
          300: 'rgb(var(--cyan-300) / <alpha-value>)',
          400: 'rgb(var(--cyan-400) / <alpha-value>)',
          500: 'rgb(var(--cyan-500) / <alpha-value>)',
          600: 'rgb(var(--cyan-600) / <alpha-value>)',
        },
        indigo: {
          300: 'rgb(var(--indigo-300) / <alpha-value>)',
          400: 'rgb(var(--indigo-400) / <alpha-value>)',
          500: 'rgb(var(--indigo-500) / <alpha-value>)',
          600: 'rgb(var(--indigo-600) / <alpha-value>)',
        },
        orange: {
          300: 'rgb(var(--orange-300) / <alpha-value>)',
          400: 'rgb(var(--orange-400) / <alpha-value>)',
          500: 'rgb(var(--orange-500) / <alpha-value>)',
          600: 'rgb(var(--orange-600) / <alpha-value>)',
        },
        pink: {
          300: 'rgb(var(--pink-300) / <alpha-value>)',
          400: 'rgb(var(--pink-400) / <alpha-value>)',
          500: 'rgb(var(--pink-500) / <alpha-value>)',
          600: 'rgb(var(--pink-600) / <alpha-value>)',
        },
      },
      transitionDuration: {
        fast: '120ms',
        base: '200ms',
        modal: '220ms',
      },
      transitionTimingFunction: {
        standard: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
        selection: 'cubic-bezier(0.22, 1, 0.36, 1)',
        exit: 'cubic-bezier(0.32, 0.72, 0, 1)',
      },
      // One notch tighter than Tailwind's defaults: the launcher's surfaces
      // are meant to read as panels, not as pills.
      borderRadius: {
        DEFAULT: '0.25rem',
        md: '0.25rem',
        lg: '0.375rem',
        xl: '0.5rem',
      },
    },
  },
  plugins: [],
};
