import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        canvas: "rgb(var(--bg-rgb) / <alpha-value>)",
        panel: "rgb(var(--surface-rgb) / <alpha-value>)",
        "panel-2": "rgb(var(--surface-2-rgb) / <alpha-value>)",
        line: "var(--border)",
        "line-strong": "var(--border-hi)",
        ink: "rgb(var(--text-rgb) / <alpha-value>)",
        "ink-strong": "rgb(var(--text-strong-rgb) / <alpha-value>)",
        muted: "rgb(var(--text-muted-rgb) / <alpha-value>)",
        dim: "rgb(var(--text-dim-rgb) / <alpha-value>)",
        faint: "rgb(var(--text-faint-rgb) / <alpha-value>)",
        accent: "rgb(var(--accent-rgb) / <alpha-value>)",
        "accent-soft": "rgb(var(--accent-h-rgb) / <alpha-value>)",
        "accent-ink": "rgb(var(--accent-ink-rgb) / <alpha-value>)",
        success: "rgb(var(--green-rgb) / <alpha-value>)",
        warning: "rgb(var(--amber-rgb) / <alpha-value>)",
        danger: "rgb(var(--danger-rgb) / <alpha-value>)",
        info: "rgb(var(--info-rgb) / <alpha-value>)",
        violet: "rgb(var(--violet-rgb) / <alpha-value>)",
      },
    },
  },
  plugins: [],
};
export default config;
