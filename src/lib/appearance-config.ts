export type QueueThemeMode = "paper" | "light" | "dark";
export type ReaderFont = "serif" | "sans";
export type ReaderMeasure = "narrow" | "wide";
export type ReaderAlign = "left" | "justify";

export type AppearanceState = {
  theme: QueueThemeMode;
  font: ReaderFont;
  size: number;
  measure: ReaderMeasure;
  align: ReaderAlign;
};

export const APPEARANCE_STORAGE_KEY = "queue.appearance.v1";

export const DEFAULT_APPEARANCE: AppearanceState = {
  theme: "paper",
  font: "serif",
  size: 18,
  measure: "narrow",
  align: "left",
};

export const MIN_READER_SIZE = 14;
export const MAX_READER_SIZE = 22;

export const THEME_ORDER: readonly QueueThemeMode[] = [
  "paper",
  "light",
  "dark",
];

export const THEME_LABELS: Record<QueueThemeMode, string> = {
  paper: "Paper",
  light: "Light",
  dark: "Obsidian",
};

export const APPEARANCE_INIT_SCRIPT = `(function(){try{var d=${JSON.stringify(
  DEFAULT_APPEARANCE,
)};var r=localStorage.getItem(${JSON.stringify(
  APPEARANCE_STORAGE_KEY,
)});var s=r?JSON.parse(r):d;var t=(s.theme==="paper"||s.theme==="light"||s.theme==="dark")?s.theme:d.theme;var f=(s.font==="serif"||s.font==="sans")?s.font:d.font;var m=(s.measure==="narrow"||s.measure==="wide")?s.measure:d.measure;var a=(s.align==="left"||s.align==="justify")?s.align:d.align;var z=(typeof s.size==="number"&&isFinite(s.size))?Math.min(${MAX_READER_SIZE},Math.max(${MIN_READER_SIZE},Math.round(s.size))):d.size;var el=document.documentElement;el.dataset.queueTheme=t;el.dataset.theme=t==="dark"?"dark":"light";el.dataset.astryxTheme=t==="paper"?"queue-paper":"queue";el.dataset.readerFont=f;el.dataset.readerMeasure=m;el.dataset.readerAlign=a;el.style.setProperty("--reader-size",z+"px");el.classList.toggle("dark",t==="dark");}catch(e){}})();`;
