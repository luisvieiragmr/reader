import { defineTheme } from "@astryxdesign/core/theme";
import { neutralIconRegistry, neutralTheme } from "@astryxdesign/theme-neutral";

export const queueTheme = defineTheme({
  name: "queue",
  extends: neutralTheme,
  icons: neutralIconRegistry,
  tokens: {
    "--color-background-body": ["#ffffff", "#0e0e0d"],
    "--color-background-muted": ["#f5f5f3", "#171715"],
    "--color-background-surface": ["#ffffff", "#1f1f1d"],
    "--color-background-card": ["#ffffff", "#1f1f1d"],
    "--color-background-popover": ["#ffffff", "#1f1f1d"],

    "--color-accent": ["#151514", "#f5f3ee"],
    "--color-accent-muted": ["#ededeb", "#302f2c"],
    "--color-on-accent": ["#ffffff", "#0e0e0d"],
    "--color-neutral": ["rgba(21, 21, 20, 0.06)", "rgba(245, 243, 238, 0.09)"],
    "--color-overlay-hover": [
      "rgba(21, 21, 20, 0.05)",
      "rgba(245, 243, 238, 0.07)",
    ],
    "--color-overlay-pressed": [
      "rgba(21, 21, 20, 0.10)",
      "rgba(245, 243, 238, 0.12)",
    ],

    "--color-text-primary": ["#151514", "#f5f3ee"],
    "--color-text-secondary": ["#5c5b57", "#9e9a92"],
    "--color-text-disabled": ["#9c9b96", "#64615b"],
    "--color-text-accent": ["#151514", "#f5f3ee"],
    "--color-icon-primary": ["#151514", "#f5f3ee"],
    "--color-icon-secondary": ["#5c5b57", "#9e9a92"],
    "--color-icon-accent": ["#151514", "#f5f3ee"],

    "--color-border": ["rgba(21, 21, 20, 0.09)", "rgba(245, 243, 238, 0.10)"],
    "--color-border-emphasized": [
      "rgba(21, 21, 20, 0.16)",
      "rgba(245, 243, 238, 0.18)",
    ],
    "--color-skeleton": ["#ecece9", "#242421"],
    "--color-track": ["rgba(21, 21, 20, 0.12)", "rgba(245, 243, 238, 0.14)"],

    "--radius-none": "0px",
    "--radius-inner": "0.375rem",
    "--radius-element": "0.625rem",
    "--radius-container": "0.75rem",
    "--radius-page": "1.5rem",
    "--radius-full": "9999px",

    "--shadow-low":
      "0 1px 2px light-dark(rgba(21, 21, 20, 0.06), rgba(0, 0, 0, 0.32)), " +
      "0 4px 14px light-dark(rgba(21, 21, 20, 0.05), rgba(0, 0, 0, 0.36))",
    "--shadow-med":
      "0 4px 16px light-dark(rgba(21, 21, 20, 0.09), rgba(0, 0, 0, 0.44)), " +
      "0 1px 3px light-dark(rgba(21, 21, 20, 0.05), rgba(0, 0, 0, 0.32))",
    "--shadow-high":
      "0 8px 30px light-dark(rgba(21, 21, 20, 0.12), rgba(0, 0, 0, 0.56)), " +
      "0 1px 3px light-dark(rgba(21, 21, 20, 0.06), rgba(0, 0, 0, 0.36))",
  },
});
