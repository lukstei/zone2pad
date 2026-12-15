# Split Chip

Design world for the Zone2Pad app. One screen, one dominant number, one
chart, one strip of sixty segments. Everything else is a hairline.

## World

A telemetry console, not a dashboard. Near-black ground, paper-white ink, a single
hi-vis yellow reserved for the body's live signal, and hairline rules instead of
cards. Nothing floats, nothing glows, nothing is rounded. The only ornament is the
split strip at the foot of the screen — sixty segments, one per minute, filling as
the session runs.

- **Ground** `#0B0C0A` — near-black with a green cast, never pure black.
- **Ink** `#F2F1EC` — warm paper white for the numeral, values, active nav.
- **Hi-vis** `#D9FF57` — the heart-rate numeral and filled strip segments only.
- **Cool** `#6FD3E8` — speed trace, warm-up shading, below-zone segments.
- **Signal** `#FF6A3D` — above-zone segments and error text only.
- **Hairline** `#2A2B24` — every divider, panel edge, and chart gridline.

## Type

Archivo for interface text, Chivo Mono for labels, values, and axes. One UI size
(14 px); hierarchy comes from case, tracking, and weight, never from size. Minimum
font size across the dashboard is 12 px (`0.75rem`). Passive labels and units are
12 px mono, uppercase, 0.1 em tracking, 1.3 line-height. Navigation tabs, alert
titles, panel headings, and live telemetry status cues are 13 px (`0.8125rem`) mono,
weight 500, uppercase, 0.08 em tracking. Secondary readouts (speed, incline,
distance, average HR) are 28 px (`1.75rem`), weight 500. Numerals are tabular
everywhere.

The heart-rate numeral is the single exception: `clamp(96px, 13vw, 190px)`, weight
500, tracking −0.045em, line-height 0.78, hi-vis.

## Layout

Header 60 px: wordmark left, three text tabs right, active tab is a filled ink
block. Content is a 1600 px max column with 24 px gutters.

Live is a two-column grid — a 380 px readout column and a fluid chart column. The
readout column stacks the numeral, zone chip, and warm-up line above a 2×2 readout
grid (speed, incline, distance, average HR). The chart fills the remaining height.
The split strip spans the full width beneath both, with elapsed and remaining
captions in mono. Setup is a single collapsed row at the bottom; it expands to a
four-field grid only while idle.

History and Debug reuse the same hairline panel: a 1 px top rule, a mono label,
content. No card fills, no shadows, no nested panels.

## Signature move

The split strip. Sixty segments, two-pixel gaps, one per minute. Filled segments
take the zone colour of the sample nearest that minute — hi-vis in zone 2, cool in
warm-up or below zone, signal above zone. Unfilled segments are 10 % ink. It is
the only place where the palette is allowed to be loud, and it is the first thing
the eye should land on after the numeral.

## Rules

- Hi-vis is rationed: heart-rate numeral, filled strip segments, nothing else.
- No cards, no shadows, no blur, no gradients, no radii above 2 px.
- Charts: ink HR trace 1.6 px, cool speed trace 1 px, dashed hairline grid, no
  axis lines, no dots, mono 12 px ticks.
- Errors and above-zone states use signal text on a signal hairline, never a fill.
- Motion is limited to colour and opacity transitions on hover; no entrance
  animation, no chart animation.
- Dark only. There is no light theme.

## Accessibility

Body text `#F2F1EC` on `#0B0C0A` is 17:1. Muted labels `#8A8A80` are 5.4:1, above
the 4.5:1 floor at 12 px. Cool and signal on ground are both above 4.5:1. Every
state that uses colour alone (zone, warm-up, above-zone) is also stated in mono
text next to it, and the strip carries a text alternative with the elapsed count.
