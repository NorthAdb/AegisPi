/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  future: { hoverOnlyWhenSupported: true },
  theme: {
    extend: {
      colors: Object.fromEntries([
        "canvas", "surface", "filled", "ink", "muted", "line", "solid", "solid-hover", "on-solid", "overlay",
        "accent", "accent-surface", "positive", "positive-surface", "caution", "caution-surface",
        "critical", "critical-surface",
      ].map((token) => [token, `var(--${token})`])),
      fontFamily: {
        sans: ["var(--sans)"],
        mono: ["var(--mono)"],
      },
    },
  },
  plugins: [],
};
