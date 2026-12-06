/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        nb: {
          purple: '#8050F6',
          lime: '#C8FF3D',
          yellow: '#FFC928',
          coral: '#FF6B5E',
          cream: '#FFF5E8',
          ink: '#171717',
        },
      },
      fontFamily: {
        display: ['"Space Grotesk"', 'Inter', 'system-ui', 'sans-serif'],
        sans: ['Inter', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        'brutal-sm': '3px 3px 0px #171717',
        brutal: '5px 5px 0px #171717',
        'brutal-lg': '7px 7px 0px #171717',
      },
    },
  },
  plugins: [],
};
