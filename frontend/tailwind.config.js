/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // Sound It DJ Studio Obsidian & Cream-Gold Palette
        brand: {
          primary: '#0A1018',
          secondary: '#111924',
          tertiary: '#38BDF8',
          accent: '#E6C78A',
          'accent-hover': '#F0D7A5',
          'accent-dim': 'rgba(230, 199, 138, 0.14)',
          sky: '#38BDF8',
          'sky-dim': 'rgba(56, 189, 248, 0.14)',
        },
        // Background Colors
        background: {
          primary: '#0A1018',
          secondary: '#111924',
          tertiary: '#16202E',
          card: '#111924',
          elevated: '#1B2738',
        },
        // Text Colors
        text: {
          primary: '#F1F5F9',
          secondary: '#94A3B8',
          muted: '#7A8DA8',
          disabled: '#475569',
        },
        // Border Colors
        border: {
          DEFAULT: '#1E293B',
          light: '#334155',
        },
        // Semantic Colors
        success: '#22C55E',
        warning: '#F59E0B',
        error: '#EF4444',
        info: '#38BDF8',
        // Legacy Brand Color Aliases
        'create-red': '#E6C78A',
        'create-red-light': '#F0D7A5',
        'create-red-dark': '#C9A86A',
        'create-red-dim': 'rgba(230, 199, 138, 0.14)',
        'accent-secondary': '#38BDF8',
        'accent-orange': '#E6C78A',
        'accent-primary': '#E6C78A',
      },
      fontFamily: {
        sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'SF Pro Text', 'Segoe UI', 'Roboto', 'sans-serif'],
        display: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'SF Pro Display', 'Segoe UI', 'Roboto', 'sans-serif'],
        mono: ['JetBrains Mono', 'SF Mono', 'Fira Code', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Monaco', 'Consolas', 'monospace'],
      },
      spacing: {
        'sidebar': '16rem',
      },
      borderRadius: {
        'xl': '8px',
        '2xl': '12px',
      },
      boxShadow: {
        'card': '0 4px 20px rgba(0, 0, 0, 0.4)',
      },
      animation: {
        'fade-in': 'fadeIn 0.2s ease-out forwards',
      },
      keyframes: {
        fadeIn: {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
      },
    },
  },
  plugins: [],
}
