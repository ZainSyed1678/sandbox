---
name: System Design Sandbox
description: A worked solution on an engineering pad. Every figure is shown with its working.
colors:
  rule: "#cdd9ee"
  pad: "#f1f5fd"
  pad-raised: "#fafcff"
  sheet: "#ffffff"
  grid: "#f0e2a4"
  grid-major: "#df9a94"
  ink: "#17223d"
  pencil: "#506080"
  pen: "#2455d6"
  pen-deep: "#173fab"
  pen-soft: "#e2eafe"
  on-pen: "#ffffff"
  warm: "#955800"
  hot: "#c0271c"
  hot-soft: "#fde5e2"
  track: "#dbe4f3"
  down: "#66728a"
  dark-pad: "#000000"
  dark-pad-raised: "#3f4246"
  dark-sheet: "#4a4e52"
  dark-grid: "#212427"
  dark-grid-major: "#4a5056"
  dark-rule: "#62676d"
  dark-ink: "#f0f1f2"
  dark-pencil: "#cfd2d6"
  dark-pen: "#b3caff"
  dark-pen-deep: "#d2dfff"
  dark-pen-soft: "#4a5878"
  dark-on-pen: "#1f2124"
  dark-warm: "#f9c469"
  dark-hot: "#ffb8ae"
  dark-hot-soft: "#5f3b39"
  dark-track: "#6c7279"
  dark-down: "#b9bdc2"
  category-traffic: "#01517c"
  category-compute: "#54189b"
  category-data: "#0a512d"
  category-messaging: "#8b1759"
  name-client: "#fee252"
  name-dns: "#98f283"
  name-lb: "#feb7c9"
  name-cdn: "#74ecfd"
  name-gateway: "#e4bbfe"
  name-api: "#4ff7cc"
  name-worker: "#feb079"
  name-sql: "#a4d4fe"
  name-nosql: "#fea4eb"
  name-search: "#7df3e1"
  name-external: "#a8d8ff"
  name-topic: "#ffd9a0"
  name-limiter: "#ffc48f"
  name-cache: "#fef2c5"
  name-objectStorage: "#bdb7fe"
  name-queue: "#d8fa52"
typography:
  headline:
    fontFamily: "Overpass, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 600
    lineHeight: "28px"
  brand:
    fontFamily: "Overpass, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 700
    lineHeight: "20px"
  title:
    fontFamily: "Overpass, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 600
    lineHeight: "20px"
  section:
    fontFamily: "Overpass, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 600
    lineHeight: "20px"
  body:
    fontFamily: "Overpass, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: "20px"
  body-quiet:
    fontFamily: "Overpass, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: "20px"
  control:
    fontFamily: "Overpass, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 600
    lineHeight: "20px"
  label:
    fontFamily: "Overpass, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: "16px"
  figure-lead:
    fontFamily: "Overpass Mono, ui-monospace, monospace"
    fontSize: "16px"
    fontWeight: 600
    lineHeight: "20px"
    fontFeature: "tnum"
  figure:
    fontFamily: "Overpass Mono, ui-monospace, monospace"
    fontSize: "14px"
    fontWeight: 600
    lineHeight: "20px"
    fontFeature: "tnum"
  working:
    fontFamily: "Overpass Mono, ui-monospace, monospace"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: "16px"
    fontFeature: "tnum"
rounded:
  inner: "2px"
  sm: "3px"
spacing:
  hair: "2px"
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  cell: "20px"
  xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.pen}"
    textColor: "{colors.on-pen}"
    typography: "{typography.section}"
    rounded: "{rounded.sm}"
    padding: "2px 16px 0"
    height: "40px"
  button-primary-hover:
    backgroundColor: "{colors.pen-deep}"
  button-secondary:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.pen}"
    typography: "{typography.section}"
    rounded: "{rounded.sm}"
    padding: "2px 16px 0"
    height: "40px"
  button-secondary-hover:
    backgroundColor: "{colors.pen-soft}"
  button-danger:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.hot}"
    typography: "{typography.section}"
    rounded: "{rounded.sm}"
    padding: "2px 16px 0"
    height: "40px"
  button-danger-hover:
    backgroundColor: "{colors.hot-soft}"
  button-plain:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    typography: "{typography.section}"
    rounded: "{rounded.sm}"
    padding: "2px 16px 0"
    height: "40px"
  segmented-option:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    typography: "{typography.control}"
    rounded: "{rounded.inner}"
    padding: "3px 12px 1px"
  segmented-option-selected:
    backgroundColor: "{colors.pen}"
    textColor: "{colors.on-pen}"
  readout:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    typography: "{typography.figure}"
    rounded: "{rounded.sm}"
    padding: "5px 8px 3px"
    height: "30px"
  select:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    typography: "{typography.control}"
    rounded: "{rounded.sm}"
    padding: "0 6px"
    height: "30px"
  component-card:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "10px 11px"
    height: "120px"
  failure-banner:
    backgroundColor: "{colors.hot-soft}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "8px 12px"
  legend:
    backgroundColor: "{colors.pad-raised}"
    textColor: "{colors.pencil}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "8px 12px"
---

# Design System: System Design Sandbox

## Overview

**Creative North Star: "The Engineering Pad"**

The sandbox is a worked solution, not a dashboard. The ground is cool drafting paper, or black inside granite grey panels in dark mode, ruled at 20px and more strongly every 100px: soft yellow and red on paper, two graphite greys on black. The architecture is drawn on it in navy ink, and every load figure is written out beside its component the way a student would solve it on paper: `1,000 ÷ 500 = 200%`, then `→ 500 req/s dropped`. Proposed changes are written in one blue engineering pen. Amber and red appear only when the engine reports load or failure.

Density is that of a working sheet: 14px prose, 12px mono working, 1px rules everywhere, and a fixed three-column frame (palette, pad, results). Nothing floats: there are no shadows and no decorative tints. Depth comes from paper tone (pad, raised pad, sheet), from 1px ink rules, and for multi-instance components, from literal stacked card outlines. The pad owns the field; side columns are quieter paper.

The system rejects the category default of a neutral node editor with KPI cards, pastel status badges and a stat-tile inspector. It also never states a number more confidently than the engine allows: a saturated latency reads "unbounded", not a figure.

**Key Characteristics:**
- Every alarming figure has its working written next to it in Overpass Mono.
- One pen colour (blue) for selection, primary actions, proposed fixes and what fixes changed.
- Amber and red are load and failure signals only, always paired with words or a pattern.
- 1px ink rules, 3px corners, no shadows, no gradients except the pad ruling and the drop hatch.
- Components sit on whole 20px grid cells, drawn at 1:1.

## Colors

A paper-and-ink palette: three tones of cool paper, one navy ink, one pencil blue-grey, one blue pen, two signal colours reserved for load, one colour per category, used on icons, cards and cost bars, and one name colour per component.

**Two modes.** Light is drafting paper; dark is granite grey around a black pad, with its own values (`dark-*`), set by `data-theme` on `<html>`. The first visit follows the system; the top-bar toggle saves a choice in this browser (`sds:theme`), never in the design. The title block (top bar) is navy in light mode and granite in dark.

### Category and name colours
The card says which category a component belongs to, and its name says which component it is. Both are the same in light and dark mode.
- **Category** (`category-*`): Traffic blue, Compute violet, Data green, Messaging magenta. The whole card, the icon swatch and the results bars take it. Text on it is white.
- **Name** (`name-*`): one light colour for each of the 16 component types, used only for the id on the card (`api1` and `api2` share theirs). Each is at least 4.5:1 on its category. In side panels the names stay in ink.

Colour never stands alone: the drawing, the id and the type label are always there. A down component goes grey, name included.

### Primary
- **Engineering Pen Blue** (pen): the only accent. Selection outlines, focus rings, primary and secondary buttons, the pressed segment, the Users slider, proposed fixes written on the canvas, and the "changed" values after fixes are applied. Its hover deepens to **Deep Pen** (pen-deep); its tint **Pen Wash** (pen-soft) is the hover/pressed ground for secondary controls and the text-selection colour.

### Secondary
- **Load Amber** (warm): a component at or above the 70% target and under 100%. Its hatch marks what a rate limiter turned away, so throttled never looks like the red hatch of dropped requests. Card border, load bar fill and load row. 12px text on the pad passes WCAG AA (5.2:1 light, 13:1 dark).
- **Failure Red** (hot): at or over 100% load, dropped requests, failing edges, failed success figures, confirmed single points of failure and destructive actions. **Failure Wash** (hot-soft) is the failure banner ground, the danger-button hover and the light half of the drop hatch.

### Neutral
- **Pad** (pad): the canvas ground and the page body; also the knock-out behind labels written on the grid.
- **Raised Pad** (pad-raised): the scenario bar, results column, legend, sticky action bar and down components.
- **Sheet** (sheet): component cards, controls and buttons that are not filled with pen. Hover lifts a card to pure white.
- **Grid Yellow** (grid): the 20px ruling on the pad, nothing else. Graphite in dark mode.
- **Fine Rule** (rule): every 1px structural rule between regions and sections, and the scrollbar thumb.
- **Grid Red** (grid-major): the 100px ruling on the pad, nothing else. A lighter graphite in dark mode.
- **Track** (track): the empty load-bar track.
- **Navy Ink** (ink): text, card borders, edges, load fill under 70%, bar ticks.
- **Pencil** (pencil): secondary text, component notes, idle edges, field and segment borders.
- **Down Grey** (down): the dashed border of a component that is down.

### Named Rules
**The One Pen Rule.** Blue means "you chose this or the sandbox proposes this". It is never used for status, decoration or links that are not actions.

**The Signal Only Rule.** Amber and red appear only for engine-reported load or failure. The one exception is the light mode pad ruling, which has its own muted yellow and red (grid, grid-major). No other surface may borrow them, and no status is carried by colour alone: every coloured state also has a word, a dash pattern or a hatch.

**The No Decorative Tint Rule.** Tinted grounds exist only for the failure banner (Failure Wash) and pen hover/pressed states (Pen Wash). Cards and panels stay on paper tones. Category colours belong to the icon, the card on the pad and the bars in the results; name colours belong to the name on the card. Nowhere else.

## Typography

**UI Font:** Overpass (with system-ui, sans-serif), self-hosted, variable 100–900
**Figures Font:** Overpass Mono (with ui-monospace, monospace), self-hosted, 300–700, tabular numerals

**Character:** Overpass is a highway-signage grotesque: plain, legible, engineered. Overpass Mono is its drafting-pen twin and is reserved for numbers and formulas, so working reads as working.

### Hierarchy
- **Headline** (600, 20px, 28px): the verdict sentence that leads the results column, and the component id when one is selected. Wraps with `text-wrap: pretty`.
- **Brand** (700, 16px, 20px): product name in the scenario bar only.
- **Title** (600, 16px, 20px): component id on its card.
- **Section** (600, 14px, 20px): results section heads, palette group heads, button labels, fix names.
- **Body** (400, 14px, 20px): default prose and the failure story.
- **Body Quiet** (400, 13px, 20px): reasons under fixes, notes, subtitles, definition lists, in pencil.
- **Control** (600, 13px, 20px): segmented options and the Failure select.
- **Label** (400, 12px, 16px): component notes, legend, control captions, result captions, hints.
- **Figure Lead** (Mono 600, 16px, 20px): the three result-strip numbers (success, latency, cost).
- **Figure** (Mono 600, 14px, 20px): the Users readout and cost deltas.
- **Working** (Mono 400, 12px, 16px on the canvas; 20px leading in the results working block): worked load lines, edge labels, pen lines (600 on the canvas).

### Named Rules
**The Working Is Mono Rule.** Overpass Mono is only for figures and formulas. Sentences, labels and headings are Overpass, even when they contain numbers; inline figures inside prose take the mono span.

**The Drawn Arrow Rule.** Overpass has no arrow or ceiling glyphs. Arrows are an inline SVG stroke (1.1em by 0.7em, 1.25px stroke, currentColor) with a screen-reader "to"; the back arrow is the same stroke mirrored. Ceiling is written in words: "round up (…)". Never type →, ←, ⌈ or ⌉ into rendered text.

## Layout

A fixed three-column working frame. A 60px scenario bar runs across the top (brand, Design segmented control, Users slider with readout and req/s, Failure select) with a 360px result strip at its right, separated by a 1px rule. Below: a 180px component palette, the pad in the centre taking the remaining width, and a 360px results column. Regions are divided by 1px Fine Rules, never by gaps or shadows.

**The pad is the armature.** It is ruled at 20px with a 100px major grid. Every canvas position and component width is a multiple of 20px; components are 120px tall. The stage is drawn at 1:1 and its origin snaps to the grid (floored to 20px). It scales down only when the pad is genuinely too small to hold it. Worked lines sit 8px under each card; pen lines follow 4px below the working; single-point-of-failure brackets sit 34px above. Edges are orthogonal (horizontal, vertical, horizontal) with fan-out turning 40px after the source and fan-in 40px before the target. The legend sits at the pad's bottom-left, the failure banner across its top.

Spacing steps observed: 2, 4, 8, 12, 16, 20, 24px. 20px is the cell and the standard inset of columns and the scenario bar; 16px separates verdict from working and pads the action bar; 8px is the gap inside controls.

**Narrow (max-width 900px):** read-only. The page scrolls as one document; the scenario bar wraps; the result strip drops under it at full width; the palette is hidden and a read-only note appears; the canvas becomes a single column (240px cards, 220px pitch) with fan-out on a left rail and fan-in on a right rail, 30px out from the cards; the stage zooms down only if the viewport is narrower than it; the results column follows below.

## Elevation & Depth

Flat. There are no shadows anywhere. Depth is conveyed by paper tone (Pad, then Raised Pad, then Sheet), by 1px ink or rule borders, and by literal stacked outlines: a component with more than one instance shows two further card outlines offset 4px and 8px down-right behind it, so instance count is visible on the design itself. Overlaid elements (failure banner, legend, labels on the grid) are separated by a solid paper ground and a 1px border, not by lift.

### Named Rules
**The Flat Pad Rule.** No `box-shadow`, no blur, no gradient fills on surfaces. If something must stand forward, give it a paper tone and a 1px rule.

**The Stack Means Instances Rule.** Stacked card layers appear only when the component has more than one instance; they take the card's state colour.

## Shapes

Square-cut drafting forms. One radius, 3px, on every card, control, banner, legend and button; 2px on the segments inside the segmented control. Borders are 1px throughout; the only 2px line is the pen selection/focus outline (offset 3px on cards, 2px elsewhere). Line style carries meaning: solid ink for live, dashed for down components (Down Grey) and failing edges (red, 6/4), dotted for idle edges (pencil, 2/4) and the 70% target tick. The single-point-of-failure mark is an open ruled bracket (8px tall, no bottom) over the component's full width. Edge arrowheads are small filled chevrons in the edge's own stroke colour.

## Components

### Buttons
Ink-ruled and quiet; the pen fills only the one primary action.
- **Shape:** 3px corners, 40px tall, 16px side padding, Section type.
- **Primary:** pen fill with white text; hover deepens to Deep Pen. Used for "Apply fixes", one per panel.
- **Secondary:** sheet ground, pen text and border; hover and pressed state take Pen Wash ("Preview on canvas" toggles with `aria-pressed`).
- **Danger:** sheet ground, red text and border; hover Failure Wash ("Fail api1").
- **Plain:** sheet ground, ink text, pencil border darkening to ink on hover ("Restore", "Back to the design as drawn").
- **Disabled:** 50% opacity, not-allowed cursor, with a plain sentence saying why.
- **Text action:** the "Overview" back link is bare pen text with a drawn back arrow, underlined on hover.
- **Focus:** 2px pen outline, 2px offset, on every interactive element. Background and border changes ease over 150ms only when reduced motion is not requested.

### Segmented control
A sheet strip with a 1px pencil border, 3px corners and a 2px inset; options are 2px-cornered, 13px semibold. The selected option is filled pen with white text; others hover to Pen Wash.

### Inputs / Fields
- **Users slider:** native range at 120px, accent pen, always paired with a mono readout box (sheet, 1px pencil border, 30px tall, right-aligned, min 76px) and the derived req/s in mono.
- **Select:** sheet, 1px pencil border, 3px corners, 30px tall; border darkens to ink on hover.

### Cards / Containers (component card)
The signature object on the pad.
- **Corner Style:** 3px.
- **Background:** the category's solid colour, with the load figures on a near-black strip at the foot so amber and red read the same on every card; down components take plain Raised Pad.
- **Border:** 1px, a step of the card's colour that shows on the pad; 1px dashed Down Grey when down. Load is a frame outside the card, across a 2px gap: 2px amber at 70–99%, 3px red at 100% and over.
- **Internal Padding:** 10px 11px; fixed 120px height.
- **Content:** component icon and id (Title, 700, in the component's name colour), a two-line pencil note (type, then config such as "1 × medium"), and a load row pinned to the bottom: "load" and the percentage in mono, coloured by state, over the load bar.
- **Selected:** 2px pen outline, 3px offset.

### Load bar
A 6px bar on a 0–200% track (Track colour). Fill is ink, amber or red by state up to 100%; past 100% the fill is a 135° red/Failure Wash hatch (2px stripes) meaning dropped requests. Two 12px ticks cross it: dotted at the 70% target, solid at 100%. Past 200% a skewed break mark with red edges sits at the end. Percentages are floored for display so a value never rounds across the 70% or 100% line.

### Worked lines and pen lines
Mono 12px text written directly on the pad under each card, knocked out with a 2px pad-coloured ground so the ruling does not cross the figures. Red when requests are dropped. Below the working, proposed fixes ("→ 3 instances", "+$200/mo") or applied changes ("changed: 1 → 3 instances") are written in semibold pen blue. Edge labels use the same style, red with "→ failing" on failing edges, pencil on idle ones.

### Results column
Graphs, not paragraphs. Leads with a headline of a few words, then one bar of succeeded against failed (hatched) requests. Then: Load (every component on the 0–200% bar, busiest first), Fix it (load now and after, with the cost change), If it fails (a grid of what stops, always with the word), Monthly cost (bars in each category's colour). Every row is name, bar, value, and pressing it opens the component. Explanations sit behind a disclosure, and the worked sums live on the pad and in the component's own panel. Screen readers also get the full verdict sentence.

### Navigation (component palette)
Grouped list (Traffic, Compute, Data, Messaging) with Section group heads, 36px rows, each with its own component icon (a duotone drawing on a swatch of its category's colour; `src/components/icons.tsx`), and pencil "later" items for components not yet available.

### Failure banner and legend
The failure banner spans the pad top: Failure Wash ground, 1px red border, sentence with the failed part in bold red, and a plain Restore button. The legend sits at the pad's bottom-left on Raised Pad with a rule border, explaining fill colours, the hatch and the ticks in words.

## Do's and Don'ts

### Do:
- **Do** write the working beside every load figure in Overpass Mono, in the form `offered ÷ capacity = load%`, with the consequence on the next line.
- **Do** use pen blue for selection, primary actions, proposed fixes and what fixes changed, and nothing else.
- **Do** keep amber and red for engine-reported load and failure, always paired with a word, dash pattern or hatch.
- **Do** place every canvas element on 20px multiples and draw the stage at 1:1, scaling only when the pad cannot hold it.
- **Do** show instance count as stacked card outlines offset 4px and 8px.
- **Do** say "unbounded" or "n/a" with a reason when the engine has no stable figure.
- **Do** draw arrows as inline SVG strokes and write ceiling as "round up (…)".

### Don't:
- **Don't** use shadows, blur or gradient surfaces; depth is paper tone and 1px rules.
- **Don't** use radii other than 3px (2px inside the segmented control).
- **Don't** set prose, headings or labels in Overpass Mono.
- **Don't** type arrow or ceiling glyphs into rendered text; Overpass does not have them.
- **Don't** hard-code a colour in a component; use a token, so both modes work.
- **Don't** add eyebrow lines or kicker labels above headings; sections are a ruled heading and content.
- **Don't** add KPI tiles, pastel status badges or tinted cards; status lives on the component and its working.
