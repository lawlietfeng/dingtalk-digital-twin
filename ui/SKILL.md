---
name: lawliet-html-design
description: Create standalone single-file HTML pages for sharing arbitrary ideas while preserving lawliet's distinctive watercolor art style. Use for prototypes, experiments, visual demos, and small interactive pages; do not use for multi-page applications or framework-based production systems.
---

# Lawliet Watercolor HTML Design

## Project palette override

This project uses a green and blue palette instead of rose/pink. Keep the watercolor, paper, serif, and calm-motion language, but use sage green and blue accents. Do not use pink or rose accents in this product.


Create every standalone page as a recognizable lawliet work: warm handmade paper, transparent watercolor washes, soft organic surfaces, elegant typography, generous whitespace, and calm interactions.

## Priority order

When requirements conflict, use this order:

1. Keep the three signature anchors: warm paper with grain, translucent watercolor colors with soft card treatment, and serif typography.
2. Preserve the requested content and useful interaction.
3. Let the composition and small details adapt to the idea.
4. Check for style drift before delivery.

Do not add a footer signature. The user explicitly requested that the `Made by lawliet` signature be removed.

## Technical constraints

- Deliver one `.html` file that works when opened directly from the filesystem.
- Use inline CSS and vanilla JavaScript only.
- Do not use CDN, external packages, frameworks, remote fonts, or remote images.
- Generate visual effects with CSS gradients, CSS variables, inline SVG, and SVG filters.
- Prefer semantic class names and reusable CSS variables over utility-class sprawl.
- Keep lightweight interactions when useful; never add backend, authentication, or complex application logic by default.
- Support mobile and desktop without horizontal overflow.

## Visual identity

The mood is warm, natural, handmade, artistic, quiet, and slightly experimental. The watercolor effect should be visible but restrained: the page should feel like content painted on paper, not like a children's illustration.

### Color system

```css
:root {
  --paper: #faf6f0;
  --paper-secondary: #f3ede4;
  --ink: #5a3e3e;
  --rose: #d4a0a0;
  --cerulean: #7bb8d4;
  --sage: #8cc5a8;
  --lavender: #c3a0d4;
  --ochre: #e8c87a;
}
```

- Use `--paper` as the default page background and `--ink` for primary text.
- Use no more than two accent colors on a page.
- Keep colors translucent and layered; avoid large solid fills.
- Do not use pure black, neon colors, or arbitrary saturated colors.
- Use a light theme by default; do not create dark mode unless explicitly requested.

### Typography

Use serif typography for titles, body copy, buttons, and form controls. Use sans-serif only for technical details, data, or dense metadata. Never use monospace or uppercase text.

```css
:root {
  --font-serif: ui-serif, Georgia, "Songti SC", "STSong", serif;
  --font-sans: ui-sans-serif, system-ui, -apple-system, sans-serif;
}
```

Use generous line-height, relaxed letter spacing, and a clear hierarchy. Keep body text reasonably narrow and readable.

### Paper and watercolor

- Add a subtle paper grain overlay using an inline SVG `feTurbulence` filter.
- Use low-opacity `radial-gradient` washes for section backgrounds and accents.
- Use radial gradients on primary buttons to suggest pigment pooling from the center outward.
- Keep the paper texture and washes subtle enough that text remains clear.

### Cards and surfaces

When content needs grouping, use soft organic cards:

- large rounded corners, approximately `24px` or more
- one-pixel, low-opacity same-palette border
- very soft same-palette shadow
- surface color close to the paper background
- generous internal padding

Do not turn every block into a card, use strong white floating panels, or nest cards unnecessarily.

### Optional wet-paper translucency

Standard glassmorphism is not the visual language of this skill. When a floating layer needs extra separation, a restrained "wet-paper" variant may be used:

```css
.wet-paper-panel {
  background: rgb(250 246 240 / 68%);
  border: 1px solid rgb(212 160 160 / 16%);
  backdrop-filter: blur(10px) saturate(88%);
  -webkit-backdrop-filter: blur(10px) saturate(88%);
  box-shadow: 0 8px 32px rgb(212 160 160 / 12%);
}
```

Use it only for occasional floating layers such as modals, popovers, or compact overlays—not as the default treatment for every card. Keep the surface warm and translucent, use low blur, and provide a solid warm-paper fallback for browsers without `backdrop-filter`.

Never pair this effect with dark backgrounds, cold white or blue-purple glass, strong highlights, rainbow borders, or a futuristic floating-window aesthetic.

## Interaction language

Use slow, calm motion with `transition: 500ms–700ms ease-in-out`.

- Hover: never scale or translate. Use a soft colored shadow that spreads outward and a slight paper tint change.
- Active: use a subtle inset shadow. Do not use aggressive scale-down.
- Focus: keep a visible but gentle outline or same-palette focus shadow.
- Respect `prefers-reduced-motion` when adding non-essential animation.

Use vanilla JavaScript only for useful lightweight behavior such as tabs, expand/collapse, simple modals, form feedback, or visual demonstrations.

## Layout

Use a fixed outer shell with flexible content:

- navigation is optional
- keep a controlled content width
- use generous vertical spacing and breathing room
- choose the composition based on the idea; do not force every page into one template
- keep the footer signature visually quiet

## Prohibited patterns

- hard offset shadows such as `shadow-[2px_2px_0px...]`
- borders thicker than one pixel
- pure black backgrounds or high-saturation neon colors
- monospace fonts
- uppercase text
- generic purple-blue gradients
- gradient text
- standard glassmorphism as the default surface treatment
- bounce, elastic, or aggressive motion
- decorative effects that reduce content clarity
- external dependencies or remote assets

## Build workflow

1. Understand the idea and choose a suitable content structure.
2. Create the standalone HTML shell and define CSS variables.
3. Establish the paper background, grain, typography, and spacing.
4. Build the content-specific composition and soft card surfaces.
5. Add restrained watercolor washes and useful vanilla-JS interactions.
7. Check mobile and desktop layouts for overflow and broken hierarchy.
7. Before delivery, verify the three signature anchors, color limits, prohibited patterns, and direct-file usability.

## Delivery standard

The result must be immediately shareable as a single HTML file, visually recognizable as lawliet's work, and flexible enough to present different ideas without becoming a repeated template.
