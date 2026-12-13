# Design record

## Read

Product and documentation website for developers evaluating and installing RustDB. Composed technical editorial style. Energy 2, rhythm 2, motion 1. The home page allows motion 2 for one product demonstration; documentation stays still.

## Decisions and reasons

| Area | Decision | Reason |
|---|---|---|
| Palette | Warm canvas `#F6F4EF`, white panels, near-black text, one copper accent (`#994320` light, `#F1A17B` dark). | The accent marks an action or the current selection and nothing else, so readers learn what is clickable. |
| Status colours | Five status hues (released, in progress, next, research, blocked), each always paired with its text label and a dot or square marker. | Colour is never the only carrier of meaning. |
| Typography | IBM Plex Sans for reading, IBM Plex Mono for code, query output, and technical values. Self-hosted latin subsets, SIL OFL licences in `site/assets/fonts/`. | One sans and one mono family with clear letterforms; consistent rendering across operating systems without a third-party font request. |
| Type scale | Body 17px / 1.6. Hero 40 to 76px fluid. Page titles 32 to 48px. Section headings 26 to 36px. Metadata 14px minimum. Code 14.5px. | Matches the brief; metadata stays readable. |
| Spacing | 4, 8, 12, 16, 24, 32, 48, 64, 96px. Sections 96px desktop, 48px mobile. Container 1200px, gutters 32 / 20 / 16px. | Whitespace separates decisions and reading tasks rather than decorating. |
| Header | 68px desktop, 60px mobile, sticky, `scroll-padding-top` set from the same variable. | Anchors and focus are never hidden under the header. |
| Radius | 4px technical surfaces, 6px controls, 8px dialog. Pills only for status labels. | Quiet, consistent geometry. |
| Motif | Table rules, source annotations, and real query output. | Specific to a database; no circuits, glowing cubes, or invented diagrams. |
| Motion | 140ms control transitions, 220ms panels, smooth scrolling only without reduced-motion preference. No scroll-driven or looping animation. | Nothing essential waits on animation. |
| Theme | Light default following `prefers-color-scheme`, persisted toggle, applied by a blocking external script before CSS to avoid a flash under the strict CSP. | Works without inline scripts. |

Rejected: gradient or glow backgrounds, glass panels, decorative icon sets, stock illustration, animated grids, a fake terminal. None has a reader benefit here.

## Contrast

`node scripts/site/check-contrast.mjs` measures every token pair the components use, in both themes. Result at the design-system commit: 56 of 56 pairs meet 4.5:1 (text) or 3:1 (boundaries, focus, chart marks).

## Components defined once

Header and primary nav, mobile menu, search dialog, buttons, code block with copy, output block, data table in a labelled scroll region, notice, status label, disclosure, docs sidebar, on-page outline, pager, footer.
