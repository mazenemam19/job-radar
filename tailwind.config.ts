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
        "panel-2": "var(--surface-2)",
        line: "var(--border)",
        "line-strong": "var(--border-hi)",
        ink: "var(--text)",
        "ink-strong": "var(--text-strong)",
        muted: "var(--text-muted)",
        dim: "var(--text-dim)",
        faint: "var(--text-faint)",
        accent: "rgb(var(--accent-rgb) / <alpha-value>)",
        "accent-soft": "var(--accent-h)",
        "accent-ink": "var(--accent-ink)",
        success: "rgb(var(--green-rgb) / <alpha-value>)",
        warning: "rgb(var(--amber-rgb) / <alpha-value>)",
        danger: "rgb(var(--danger-rgb) / <alpha-value>)",
        info: "var(--info)",
        violet: "var(--violet)",
      },
    },
  },
  plugins: [],
};
export default config;
