/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: '#090c14',
        panel: '#121621',
        violet: '#a78bfa',
        cyan: '#67d8df',
      },
    },
  },
  plugins: [],
};
