import { defineTheme } from "@astryxdesign/core/theme";
import { neutralIconRegistry, neutralTheme } from "@astryxdesign/theme-neutral";

export const queueTheme = defineTheme({
  name: "queue",
  extends: neutralTheme,
  icons: neutralIconRegistry,
  tokens: {
    "--color-background-body": ["#ffffff", "#131417"],
    "--color-background-muted": ["#f7f7f6", "#1b1c20"],
    "--color-background-surface": ["#ffffff", "#202127"],
    "--color-background-card": ["#ffffff", "#202127"],
    "--color-background-popover": ["#ffffff", "#202127"],

    "--color-accent": ["#151514", "#f4f4f6"],
    "--color-accent-muted": ["#ededeb", "#2b2d34"],
    "--color-on-accent": ["#ffffff", "#131417"],
    "--color-neutral": ["rgba(21, 21, 20, 0.06)", "rgba(255, 255, 255, 0.08)"],
    "--color-overlay-hover": [
      "rgba(21, 21, 20, 0.045)",
      "rgba(255, 255, 255, 0.06)",
    ],
    "--color-overlay-pressed": [
      "rgba(21, 21, 20, 0.09)",
      "rgba(255, 255, 255, 0.12)",
    ],

    "--color-text-primary": ["#151514", "#f4f4f6"],
    "--color-text-secondary": ["#6e6d68", "#8a8d96"],
    "--color-text-disabled": ["#9c9b96", "#5e616a"],
    "--color-text-accent": ["#151514", "#f4f4f6"],
    "--color-icon-primary": ["#151514", "#f4f4f6"],
    "--color-icon-secondary": ["#6e6d68", "#8a8d96"],
    "--color-icon-accent": ["#151514", "#f4f4f6"],

    "--color-border": ["rgba(21, 21, 20, 0.075)", "rgba(255, 255, 255, 0.07)"],
    "--color-border-emphasized": [
      "rgba(21, 21, 20, 0.14)",
      "rgba(255, 255, 255, 0.14)",
    ],
    "--color-skeleton": ["#ecece9", "#23252c"],
    "--color-track": ["rgba(21, 21, 20, 0.12)", "rgba(255, 255, 255, 0.14)"],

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
