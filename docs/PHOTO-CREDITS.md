# Landing-page photography credits (I-7, 2026-11)

Every image on the marketing landing page (`index.html`) is self-hosted under
`images/` as WebP (or SVG for vector art). No remote image URLs are referenced
from the page. Each file is listed below with what is known about its source.

> Provenance note: these are assets already in the repository. The licence,
> author and retrieval date for some were not recorded at capture time. Those
> fields are marked **CONFIRM** — the owner must verify the licence permits
> commercial use and modification before the page ships, or replace the file
> with a known-licence image. Do not invent a licence.

| File | Used on | Format | ~Size | Source / photographer | Licence | Date retrieved |
|---|---|---|---|---|---|---|
| `hero-crane-sky.webp` | Hero background (`#top`) | WebP 1600×900 | 36 KB | Owner-supplied | **CONFIRM** (must allow commercial use + modification) | — |
| `site-overview-clean.webp` | Photo band "whole job from above" | WebP 1600×900 | 124 KB | Owner-supplied | **CONFIRM** | — |
| `finished-interior-living.webp` | Interior photo band | WebP 1200×896 | 106 KB | Owner-supplied | **CONFIRM** | — |
| `hero-landing.webp` | (retired from hero; kept on disk) | WebP | 80 KB | Owner-supplied | **CONFIRM** | — |
| `site-blueprint.webp` | (retired from photo band; kept on disk) | WebP 1600×900 | 120 KB | Owner-supplied | **CONFIRM** | — |
| `hero-globe-poster.svg` | Hero globe poster (vector) | SVG | — | First-party illustration | First-party (no third-party licence) | — |
| `office-project-desk.webp` | Used on `about.html` / contact | WebP | 56 KB | Owner-supplied | **CONFIRM** | — |
| `contact-desk.webp` | Used on `contact.html` | WebP | 68 KB | Owner-supplied | **CONFIRM** | — |
| `completed-kitchen.webp` | Used on `about.html` | WebP | 64 KB | Owner-supplied | **CONFIRM** | — |

## Constraints applied (T-PHOTOS gate)

- All images are local (`images/...`); no `http(s)://` image references on the page.
- Each is `< 150 KB` at its largest served size (largest is `site-overview-clean.webp` at 124 KB).
- Every photo carries `width` + `height` (no layout shift) and descriptive `alt`.
- Photo-band and below-the-fold photos use `loading="lazy"`; the hero uses
  `fetchpriority="high"` as the LCP element.
- A dark gradient overlay (`.hero-overlay` / `.pb-overlay`) keeps overlaid text
  at >= 4.5:1 contrast.
- No identifiable people, brand logos, or third-party trademarks appear in the
  chosen frames (verify per image before ship — **CONFIRM** items above).

## Action required before merge

1. Confirm the licence of every **CONFIRM** image permits commercial use and
   modification, or swap in a known-licence (e.g. Unsplash/Pexels CC0 or
   a purchased licence) photograph of skyscrapers / large construction works.
2. Record photographer + retrieval date in the table above for each confirmed image.

## Obsidian workspace gallery

These first-party desktop screenshots show the My MaNaGeR project interface at 1440 × 925. They are generated from the real application by `tools/capture-landing-shots.cjs`, which seeds a synthetic editable project built from `tools/fixtures/gantt-bank.json` with the clock fixed to 3 February 2027 09:00. The demo project's `lastBackedUpAt` watermark equals its `updatedAt` (the same shape a real file backup writes), so the header's "Backed up" state comes from the application's own backup check, not from a hardcoded label. The captures contain no customer project data or third-party photography.

- `images/workspace-dash.webp` shows the project overview and priority actions for **Riverside Bank Renovation** (international default, USD).
- `images/workspace-gantt.webp` shows the programme and phase milestones.
- `images/workspace-kan.webp` shows tasks by status. Each fixture task's `assignedTo` is its example assignee.
- `images/workspace-risk.webp`, `images/workspace-wbs.webp` and `images/workspace-ai.webp` show sample risks, work packages and the AI Assistant panel with the project's intelligence options.
- `images/workspace-phone.webp` shows the dashboard in a 390 × 840 phone viewport. The desktop and phone screens use the same synthetic snapshot on 3 February 2027.
- `images/workspace-dash-jm.webp`, `images/workspace-gantt-jm.webp`, `images/workspace-kan-jm.webp`, `images/workspace-risk-jm.webp`, `images/workspace-wbs-jm.webp`, `images/workspace-ai-jm.webp` and `images/workspace-phone-jm.webp` are the confirmed-JM regional variants for **Kingston Bank Renovation** (JMD). The landing page swaps to them only when `/api/landing-region` answers `jm`; every other visitor keeps the international set.
- `images/readme/workspace-{dash,gantt,kan,wbs}.webp` are copies of the international screens used by the repository README artwork.
