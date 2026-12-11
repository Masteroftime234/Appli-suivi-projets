/** @type {import('tailwindcss').Config} */
const colors = require('tailwindcss/colors')

// Les gris (zinc) et la couleur d'accentuation (indigo) passent par des variables CSS (src/renderer/src/theme.css) :
// c'est ce qui permet le thème clair / sombre et le choix de la couleur d'accentuation sans toucher aux pages.
const steps = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950']
const vars = (name) => Object.fromEntries(steps.map((s) => [s, `rgb(var(--${name}-${s}) / <alpha-value>)`]))
// Couleurs d'état : en thème clair, les nuances 300/400 (pensées pour un fond sombre) deviennent plus foncées pour rester lisibles.
const status = (name) => ({ ...colors[name], 300: `rgb(var(--${name}-300) / <alpha-value>)`, 400: `rgb(var(--${name}-400) / <alpha-value>)` })

module.exports = {
  darkMode: 'class',
  content: ['./src/renderer/index.html', './src/renderer/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        zinc: vars('zinc'),
        indigo: vars('accent'),
        red: status('red'), rose: status('rose'), amber: status('amber'), emerald: status('emerald'),
        sky: status('sky'), violet: status('violet'), orange: status('orange'), cyan: status('cyan')
      },
      keyframes: {
        fade: { '0%': { opacity: '0', transform: 'translateY(4px)' }, '100%': { opacity: '1', transform: 'none' } },
        pop: { '0%': { opacity: '0', transform: 'scale(.98) translateY(-6px)' }, '100%': { opacity: '1', transform: 'none' } }
      },
      animation: { fade: 'fade .2s ease-out', pop: 'pop .15s ease-out' }
    }
  },
  plugins: []
}
