/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: { extend: {} },
  // hover: styles only apply on devices with a real pointer. On iPhones and
  // iPads the last-tapped element otherwise keeps its :hover style until the
  // next tap elsewhere, which left a card looking "stuck" with a grey outline
  // after a wrong guess.
  future: { hoverOnlyWhenSupported: true },
  plugins: [],
};
