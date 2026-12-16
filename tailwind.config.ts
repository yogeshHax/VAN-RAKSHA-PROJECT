import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "rgb(var(--bg) / <alpha-value>)",
        surface: "rgb(var(--surface) / <alpha-value>)",
        "surface-2": "rgb(var(--surface-2) / <alpha-value>)",
        line: "rgb(var(--line) / <alpha-value>)",
        ink: "rgb(var(--ink) / <alpha-value>)",
        "ink-2": "rgb(var(--ink-2) / <alpha-value>)",
        "ink-3": "rgb(var(--ink-3) / <alpha-value>)",
        canopy: "rgb(var(--canopy) / <alpha-value>)",
        "canopy-dim": "rgb(var(--canopy-dim) / <alpha-value>)",
        watch: "rgb(var(--watch) / <alpha-value>)",
        alert: "rgb(var(--alert) / <alpha-value>)",
        info: "rgb(var(--info) / <alpha-value>)",
      },
      fontFamily: {
        display: ["Archivo", "Segoe UI", "system-ui", "sans-serif"],
        sans: ["Hanken Grotesk", "Segoe UI", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "SFMono-Regular", "Consolas", "monospace"],
      },
      fontSize: {
        "2xs": ["10px", { lineHeight: "14px", letterSpacing: "0.03em" }],
      },
      borderRadius: { card: "0px", panel: "0px" },
      boxShadow: {
        hard: "4px 4px 0 0 rgb(12 18 14)",
        "hard-sm": "3px 3px 0 0 rgb(12 18 14)",
        "hard-lg": "6px 6px 0 0 rgb(12 18 14)",
      },
      maxWidth: { workspace: "1500px" },
    },
  },
  plugins: [],
};
export default config;
