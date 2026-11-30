---
name: Queue
description: A quiet place to read.
colors:
  canvas: "#0c0c0c"
  foreground: "#f4f4f4"
  component-text: "#ffffff"
  paper: "#f5f3ee"
  reading: "#e7e5e0"
  lede: "#c8c6c1"
  meta: "#9a9891"
  muted-foreground: "oklch(0.68 0.01 70)"
  primary: "#f1f1f1"
  primary-ink: "#111111"
  card: "oklch(0.18 0.006 60)"
  panel: "#1b1b1b"
  well: "#1a1a1a"
  code: "#161616"
  hairline: "oklch(1 0 0 / 10%)"
  field: "rgb(255 255 255 / 6%)"
  dock: "rgb(38 38 38 / 92%)"
  muted: "oklch(0.24 0.008 60)"
  destructive: "oklch(0.704 0.191 22.216)"
  highlight: "rgba(147, 197, 253, 0.28)"
typography:
  display:
    fontFamily: "Figtree, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(2.75rem, 5.4vw, 4.75rem)"
    fontWeight: 600
    lineHeight: 1.02
    letterSpacing: "-0.035em"
  headline:
    fontFamily: "Figtree, ui-sans-serif, system-ui, sans-serif"
    fontSize: "3rem"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "-0.025em"
  title:
    fontFamily: "Figtree, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(2rem, 4.4vw, 2.85rem)"
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: "-0.03em"
  body:
    fontFamily: "\"Source Serif 4\", Georgia, \"Times New Roman\", serif"
    fontSize: "clamp(1.125rem, 1.06rem + 0.25vw, 1.25rem)"
    fontWeight: 400
    lineHeight: 1.68
    letterSpacing: "0"
  ui:
    fontFamily: "Figtree, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.625
    letterSpacing: "normal"
  serif-line:
    fontFamily: "\"Source Serif 4\", Georgia, \"Times New Roman\", serif"
    fontSize: "1.5rem"
    fontWeight: 450
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  label:
    fontFamily: "Figtree, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 500
    lineHeight: 1.4286
    letterSpacing: "normal"
  mono:
    fontFamily: "\"Geist Mono\", ui-monospace, monospace"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.75
    letterSpacing: "normal"
rounded:
  sm: "0.375rem"
  md: "0.5rem"
  lg: "0.625rem"
  card: "0.75rem"
  xl: "0.875rem"
  full: "999px"
spacing:
  control-block: "8px"
  control-inline: "12px"
  card: "20px"
  inset: "1.15rem"
  inset-desktop: "clamp(2.5rem, 5vw, 5.5rem)"
  page: "1.25rem"
  page-desktop: "2.5rem"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.lg}"
    padding: "8px 12px"
    height: "36px"
  button-secondary:
    backgroundColor: "{colors.hairline}"
    textColor: "{colors.component-text}"
    typography: "{typography.label}"
    rounded: "{rounded.lg}"
    padding: "8px 12px"
    height: "32px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.component-text}"
    typography: "{typography.label}"
    rounded: "{rounded.lg}"
    padding: "8px 12px"
    height: "36px"
  input-url:
    backgroundColor: "{colors.field}"
    textColor: "{colors.component-text}"
    typography: "{typography.ui}"
    rounded: "{rounded.full}"
    padding: "0 16px"
    height: "44px"
  card-muted:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.card}"
    padding: "20px"
  frame:
    backgroundColor: "{colors.card}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.xl}"
    padding: "32px 24px"
  nav:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.foreground}"
    typography: "{typography.label}"
    padding: "12px 0"
  tab:
    backgroundColor: "transparent"
    textColor: "{colors.foreground}"
    typography: "{typography.label}"
    padding: "0 0 4px"
  reading:
    textColor: "{colors.reading}"
    typography: "{typography.body}"
  serif-line:
    textColor: "{colors.reading}"
    typography: "{typography.serif-line}"
---

# Design System: Queue

## Overview

**Creative North Star: "The Matter-dark reading room"**

Queue is a dark reading room. The canvas is the near-black already used by the article view, the type is the pair the reader already loads, and the action that moves someone forward is a single light button. The signed-out page stays in that room: Figtree for the interface, Source Serif 4 wherever text is being read, and Geist Mono only for code and tool names.

The room is flat and quiet. Regions separate by a hairline or by a small step in surface tone. Reading sits in a narrow column. The app frame and the landing column are wider, and both change padding at the same 768px step. Chrome is a sticky bar. In the signed-in app, a dock lifts off the bottom; that is the shadow.

The shipped interface is dark. There is no chromatic brand color. Selected text may carry a pale blue wash, and that wash stays on the selection.

**Key Characteristics:**

- Near-black canvas with warm off-white ink
- Figtree for interface and titles, Source Serif 4 for reading
- Hairline borders and muted surfaces
- One light primary action
- Flat surfaces, with one lifted dock in the signed-in app

## Colors

A warm near-black room: one light action, and a short run of warm grays for type.

### Primary

- **Lamp white** (`primary`): The filled action. Start reading, save changes, and the empty-queue primary use it.
- **Near-black ink** (`primary-ink`): Type on that light action.

### Neutral

- **Reader black** (`canvas`): The page. It is set on `html`, `body`, the app shell, and the landing root.
- **Page white** (`foreground`): Default interface text.
- **Component white** (`component-text`): Labels inside theme buttons, the URL field, and the active dock dot.
- **Paper** (`paper`): Titles, display, and strong reading emphasis.
- **Reading gray** (`reading`): Serif body text and the italic line.
- **Lede** (`lede`): The paragraph under a heading.
- **Meta** (`meta`): Article bylines and captions.
- **Muted label** (`muted-foreground`): Nav links, idle tabs, and placeholders.
- **Card** (`card`): Framed panels and the product shot.
- **Muted panel** (`panel`): Library cards with a fill and no border.
- **Well** (`well`): Menus and inline code.
- **Code well** (`code`): Fenced code in an article.
- **Hairline** (`hairline`): Borders, rules, and the secondary button fill.
- **Field** (`field`): The URL composer's fill.
- **Dock** (`dock`): The signed-in tab bar.
- **Muted surface** (`muted`): Imageless covers and the muted token.
- **Error** (`destructive`): Alert text.
- **Selection** (`highlight`): The text-selection wash.

**The One Light Rule.** The filled action is lamp white. A group gets one of them. The alternatives are a ghost button or a hairline wash.

**The Hairline Rule.** Edges are the 10% white border or a step from canvas to card or panel.

**The Selection Rule.** The pale blue wash is the selection color. It is reserved for selected text.

## Typography

**Display Font:** Figtree (with ui-sans-serif, system-ui, sans-serif)

**Body Font:** Source Serif 4 (with Georgia, Times New Roman, serif) for reading; Figtree for interface copy

**Label/Mono Font:** Figtree for labels; Geist Mono (with ui-monospace, monospace) for code and tool names

**Character:** Figtree is the room: tight, semibold, and a little large. Source Serif 4 is the page inside it, at a generous line height. The italic line on the landing is that same serif.

### Hierarchy

- **Display** (600, `clamp(2.75rem, 5.4vw, 4.75rem)`, line-height 1.02, tracking -0.035em): The landing headline, in paper.
- **Headline** (600, 3rem from 768px, line-height 1, tracking -0.025em): Landing section headings. Below 768px the same headings are 1.875rem with line-height 1.2. Signed-in section headings stay at 1.5rem in the same face and weight.
- **Title** (600, `clamp(2rem, 4.4vw, 2.85rem)`, line-height 1.1, tracking -0.03em): The article title, in paper. Landing specimens use the same face at `clamp(1.75rem, 3vw, 2.45rem)` and line-height 1.15.
- **Body** (400, `clamp(1.125rem, 1.06rem + 0.25vw, 1.25rem)`, line-height 1.68): Reading text, inside 43rem, in reading gray. A landing brief holds the serif at 1.125rem and line-height 1.6. Interface paragraphs are Figtree at 1rem, stepping to 1.125rem from 768px, with line-height 1.625 on ledes.
- **Serif line** (450, italic, 1.5rem, line-height 1.25, tracking -0.02em): The rotating line under the landing headline, in reading gray. From 768px it is 2.25rem.
- **Label** (500, 0.875rem, line-height 1.4286): Button labels. Nav links and tabs are 0.875rem at regular weight, in the muted label until hover or selection.
- **Mono** (400, 0.875rem, line-height 1.75): Tool names and the MCP sample. Article code blocks are 0.8125rem at line-height 1.55 on the code well.

**The Two Voices Rule.** Figtree is the interface, the title, and the display. Source Serif 4 is anything being read, including the italic line. Geist Mono is code and tool names.

**The Warm Ink Rule.** Titles use paper. Reading and the italic line use reading gray. Ledes use lede. Interface text uses page white.

## Layout

The app frame is full width, with 1.15rem of inline padding. From 768px that padding becomes `clamp(2.5rem, 5vw, 5.5rem)`. The landing column is centered at a max of 72rem, with 1.25rem of inline padding and 2.5rem from 768px. The article column is centered at a max of 43rem. Ledes stop at 40rem.

The landing hero is center-aligned. Sections after it, and the signed-in app, align to the start of the column. Sticky bars sit on the canvas. The signed-in dock is fixed to the bottom, 22.5rem wide on small screens and up to 36rem from 768px.

Vertical rhythm on the landing is large between sections, about 5rem to 7rem of padding at the breaks, and tight inside a section. The article stacks paragraphs at 1.2em.

**The Column Rule.** Reading stays within 43rem. The landing page may use 72rem. The app frame may run wider than either, with the inset above.

**The 768 Rule.** The shared breakpoint is 768px. Padding, the landing nav, headline size, and the dock all step there.

## Elevation & Depth

Surfaces are flat. A card is a shift in tone or a hairline. The signed-in dock is the exception, a charcoal pill lifted by a soft shadow. Menus sit on the well color with a small drop shadow. The landing and the sign-in screen share a white wash at the top: a radial gradient, ellipse 80% by 50% centered at 50% -10%, white at 8% opacity, gone by 58%. The wash is light on the canvas.

Buttons rest flat. Press scales a button to 0.98. Hover lays a 5% white tint over the fill. Focus is a 2px solid page-white outline, 3px outside the control. Landing motion eases on `cubic-bezier(0.16, 1, 0.3, 1)`: the italic line blurs in over 720ms, and the product shot crossfades over 520ms. Both are removed when reduced motion is requested. Button transitions run at 125ms on `cubic-bezier(0.24, 1, 0.4, 1)`, and drop to 0 when reduced motion is requested.

### Shadow Vocabulary

- **Dock** (`box-shadow: 0 8px 32px rgb(0 0 0 / 35%)`): The signed-in tab bar.

**The Flat Room Rule.** Cards, frames, and buttons stay flat. The dock is the lifted surface. The top wash stays a gradient at 8% white.

## Shapes

Corners are small. The base radius is 0.625rem, and the steps used in the interface are 0.375rem, 0.5rem, 0.625rem, 0.75rem, and 0.875rem. Buttons use 0.625rem. Library cards use 0.75rem. Framed panels, product shots, and highlight covers use 0.875rem. The dock, the URL field, and the round add control are pills (999px). Article images are barely rounded (0.2rem). Code blocks are 0.4rem; inline code is 0.25rem. Borders are 1px at the hairline. Focus rings follow the control's radius, sit 3px outside it, and carry no glow.

**The Ten Pixel Rule.** Standard controls use 0.625rem. Frames use 0.875rem. Pills are reserved for the dock, the round add control, and the URL composer.

## Components

Controls are flat, quiet, and small. One light fill advances; everything else is a wash, a ghost, or text.

### Buttons

- **Shape:** Gently rounded (0.625rem), padding 8px 12px. The label is Figtree at 0.875rem, weight 500. Large is 36px tall, the default is 32px, and small is 28px.
- **Primary:** Lamp white fill, near-black ink. The forward action. The landing uses the large size.
- **Hover / Focus:** A 5% white overlay on hover. Press scales to 0.98. Focus is a 2px outline, 3px outside. Disabled drops to 50% opacity.
- **Secondary:** Hairline wash, component-white type. The default size is 32px. The landing nav uses the small size, 28px.
- **Ghost:** Transparent, component-white type, the same hover overlay. It sits beside the primary.

### Inputs / Fields

- **Style:** The URL composer is a pill, 44px tall and 48px from 768px, with 16px of inline padding, the field fill, a hairline border, and Figtree at 15px (1rem from 768px). The caret is page white. The placeholder is the muted label.
- **Focus:** A 2px page-white outline, 3px outside the field.
- **Error:** Alert copy uses the error color at 0.875rem.

### Cards / Containers

- **Muted card:** 0.75rem corners, muted-panel fill, 20px padding, no border, no shadow.
- **Frame:** 0.875rem corners and a hairline. The product shot and the code sample use the card fill. The reading specimen frame is the same radius and hairline with no fill. Specimen padding is 40px 24px, and 56px 48px from 768px. The code sample is 32px 24px, and 40px from 768px.
- **Lists:** A hairline between rows. Rows are not wrapped in cards.
- **Shadow strategy:** Flat. See Elevation & Depth.

### Navigation

The landing bar is sticky, on the canvas, with a hairline under it. The wordmark is Figtree at 1.125rem, weight 600, tracking -0.025em, in page white. Links are 0.875rem in the muted label, and turn page white on hover. From 768px the links sit in the center. The signed-in title is 1.28rem, and 1.85rem from 768px, at weight 650 and tracking -0.03em. The signed-in dock is a pill in the dock color, lifted by the dock shadow, with a 0.28rem component-white dot over the active item.

### Text tabs

Showcase tabs are words with a bottom border. Idle tabs use the muted label on a transparent border. The selected tab is page white, weight 500, with a page-white border. Changing tabs crossfades the shot.

### Reading column

The article title, then meta in Figtree at 0.9375rem in the meta color, then the serif body. Links inside the article inherit the reading color and underline at 1px, offset 0.18em. Blockquotes take a 2px rule. The landing specimen uses this column.

### Serif line

Italic Source Serif 4 under the display headline, in reading gray. It blurs in over 720ms when motion is allowed, and it holds still when reduced motion is requested.

## Do's and Don'ts

### Do:

- **Do** keep the page on reader black, titles on paper, and reading text on reading gray.
- **Do** use one lamp-white primary in a group, with a ghost or a hairline secondary beside it.
- **Do** separate regions with the hairline or a surface step.
- **Do** keep focus as a 2px page-white outline, 3px outside the control.
- **Do** drop the landing blur and the shot crossfade when reduced motion is requested.

### Don't:

- **Don't** paint the page from the unused light palette. The shipped app is dark.
- **Don't** use the selection wash for a button, a link, or a background.
- **Don't** set reading text in Figtree, or interface text in Source Serif 4. The italic line is the reading face at a larger size.
- **Don't** shadow cards, frames, or buttons. The dock is the lifted surface.
