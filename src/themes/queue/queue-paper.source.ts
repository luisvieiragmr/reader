import { defineTheme } from "@astryxdesign/core/theme";
import { neutralIconRegistry } from "@astryxdesign/theme-neutral";
import { queueTheme } from "./queue.source";

export const queuePaperTheme = defineTheme({
  name: "queue-paper",
  extends: queueTheme,
  icons: neutralIconRegistry,
  tokens: {
    "--color-background-body": ["#f6f3ee", "#0e0e0d"],
    "--color-background-muted": ["#ece8e1", "#171715"],
    "--color-background-surface": ["#ffffff", "#1f1f1d"],
    "--color-background-card": ["#ffffff", "#1f1f1d"],
    "--color-background-popover": ["#ffffff", "#1f1f1d"],

    "--color-accent": ["#1f1c18", "#f5f3ee"],
    "--color-accent-muted": ["#ebe6de", "#302f2c"],
    "--color-on-accent": ["#f6f3ee", "#0e0e0d"],
    "--color-neutral": ["rgba(31, 28, 24, 0.06)", "rgba(245, 243, 238, 0.09)"],
    "--color-overlay-hover": [
      "rgba(31, 28, 24, 0.05)",
      "rgba(245, 243, 238, 0.07)",
    ],
    "--color-overlay-pressed": [
      "rgba(31, 28, 24, 0.10)",
      "rgba(245, 243, 238, 0.12)",
    ],

    "--color-text-primary": ["#1f1c18", "#f5f3ee"],
    "--color-text-secondary": ["#615a51", "#9e9a92"],
    "--color-text-disabled": ["#9c9489", "#64615b"],
    "--color-text-accent": ["#1f1c18", "#f5f3ee"],
    "--color-icon-primary": ["#1f1c18", "#f5f3ee"],
    "--color-icon-secondary": ["#615a51", "#9e9a92"],
    "--color-icon-accent": ["#1f1c18", "#f5f3ee"],

    "--color-border": ["rgba(31, 28, 24, 0.09)", "rgba(245, 243, 238, 0.10)"],
    "--color-border-emphasized": [
      "rgba(31, 28, 24, 0.16)",
      "rgba(245, 243, 238, 0.18)",
    ],
    "--color-skeleton": ["#e5e0d7", "#242421"],
    "--color-track": ["rgba(31, 28, 24, 0.12)", "rgba(245, 243, 238, 0.14)"],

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
