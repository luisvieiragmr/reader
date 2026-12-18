import { defineTheme } from "@astryxdesign/core/theme";
import { neutralIconRegistry } from "@astryxdesign/theme-neutral";
import { queueTheme } from "./queue.source";

export const queuePaperTheme = defineTheme({
  name: "queue-paper",
  extends: queueTheme,
  icons: neutralIconRegistry,
  tokens: {
    "--color-background-body": ["#f6f3ee", "#131417"],
    "--color-background-muted": ["#ece8e1", "#1b1c20"],
    "--color-background-surface": ["#fbf9f5", "#202127"],
    "--color-background-card": ["#fbf9f5", "#202127"],
    "--color-background-popover": ["#fbf9f5", "#202127"],

    "--color-accent": ["#1d1a16", "#f4f4f6"],
    "--color-accent-muted": ["#ebe6de", "#2b2d34"],
    "--color-on-accent": ["#f6f3ee", "#131417"],
    "--color-neutral": ["rgba(31, 28, 24, 0.06)", "rgba(255, 255, 255, 0.08)"],
    "--color-overlay-hover": [
      "rgba(31, 28, 24, 0.045)",
      "rgba(255, 255, 255, 0.06)",
    ],
    "--color-overlay-pressed": [
      "rgba(31, 28, 24, 0.09)",
      "rgba(255, 255, 255, 0.12)",
    ],

    "--color-text-primary": ["#1d1a16", "#f4f4f6"],
    "--color-text-secondary": ["#70695f", "#8a8d96"],
    "--color-text-disabled": ["#9c9489", "#5e616a"],
    "--color-text-accent": ["#1d1a16", "#f4f4f6"],
    "--color-icon-primary": ["#1d1a16", "#f4f4f6"],
    "--color-icon-secondary": ["#70695f", "#8a8d96"],
    "--color-icon-accent": ["#1d1a16", "#f4f4f6"],

    "--color-border": ["rgba(31, 28, 24, 0.075)", "rgba(255, 255, 255, 0.07)"],
    "--color-border-emphasized": [
      "rgba(31, 28, 24, 0.14)",
      "rgba(255, 255, 255, 0.14)",
    ],
    "--color-skeleton": ["#e5e0d7", "#23252c"],
    "--color-track": ["rgba(31, 28, 24, 0.12)", "rgba(255, 255, 255, 0.14)"],

    "--shadow-low":
      "0 1px 2px light-dark(rgba(31, 28, 24, 0.06), rgba(0, 0, 0, 0.32)), " +
      "0 4px 14px light-dark(rgba(31, 28, 24, 0.05), rgba(0, 0, 0, 0.36))",
    "--shadow-med":
      "0 4px 16px light-dark(rgba(31, 28, 24, 0.09), rgba(0, 0, 0, 0.44)), " +
      "0 1px 3px light-dark(rgba(31, 28, 24, 0.05), rgba(0, 0, 0, 0.32))",
    "--shadow-high":
      "0 8px 30px light-dark(rgba(31, 28, 24, 0.12), rgba(0, 0, 0, 0.56)), " +
      "0 1px 3px light-dark(rgba(31, 28, 24, 0.06), rgba(0, 0, 0, 0.36))",
  },
});
