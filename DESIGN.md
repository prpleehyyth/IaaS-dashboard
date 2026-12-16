# DESIGN.md: IaaS Console PT PAL Indonesia

## Identity & Direction
- **Product:** Private Cloud IaaS Console (Multi-Tenant Hybrid Hypervisor Orchestrator: Proxmox VE & VMware vSphere)
- **Owner:** Divisi Teknologi Informasi, PT PAL Indonesia (Persero)
- **Audience:** Internal infrastructure administrators (`ADMIN`) and VM operators (`OPERATOR`) performing daily compute provisioning, telemetry checks, console access, backup/restore, and billing audits.
- **Visual Language:** Light Utilitarian (terang dan tenang). Flat light surfaces including the sidebar, crisp 1px hairline dividers, high-contrast ink typography, and a single PT PAL maritime navy accent. Zero gradients, zero glows, zero glassmorphism blur, zero floating card elevation shadows.

## Three Dials
- `Dial: ENERGY 1 / RHYTHM 2 / MOTION 1`
- **ENERGY 1 (Calm):** Operational clarity first; quiet surfaces keep focus on live cluster state, VM telemetry, and tables.
- **RHYTHM 2 (Balanced):** Consistent utilitarian grid with deliberate structural contrast between unified flat metric strips, full-width bordered data tables, and compact toolbars.
- **MOTION 1 (Hover states only):** Crisp border and background state changes on hover/active/focus; no decorative fade-up, floating, bounce, or infinite pulse animations. All motion respects `prefers-reduced-motion: reduce`.

## Palette (WCAG AA+ Verified)
- **Neutrals:**
  - Page canvas: `#F7F8FA`
  - Elevated / primary surface (sidebar, panels, tables, modals): `#FFFFFF`
  - Subtle surface (table headers, filter bar fill, modal footer): `#F3F5F8`
  - Hairline border: `#DCE2EA`
  - Stronger hover/input border: `#B8C4D4`
  - Primary text: `#111827` (17.7:1 on `#FFFFFF`)
  - Secondary text: `#334155` (10.3:1 on `#FFFFFF`)
  - Muted text: `#4B5563` (7.5:1 on `#FFFFFF`, 7.0:1 on `#F7F8FA`)
- **Primary Accent (1 deliberate accent):**
  - PT PAL Maritime Navy: `#0B3D91` (9.9:1 white text contrast)
  - Accent hover: `#082D6E`
  - Active tint background: `#EEF4FC` (8.8:1 text contrast with `#0B3D91`)
  - Accent border: `#C5D9F5`
- **Semantic Status (used only on real status indicators and destructive actions):**
  - Running / Success: `#166534` on `#ECFDF5` (border `#BBF7D0`)
  - Warning / Warm backup: `#92400E` on `#FFFBEB` (border `#FDE68A`)
  - Error / Danger: `#991B1B` on `#FEF2F2` (border `#FECACA`)

## Typography
- **Single Typeface (Owner Direction):** `Plus Jakarta Sans` (weights 400, 500, 600, 700; fallback: system sans-serif) applied uniformly across all headings, body text, tables, metrics, badges, and identifiers as requested by the product owner, with `font-variant-numeric: tabular-nums` enforced globally so numbers align cleanly in tables and strips.
- **No Faux-Bold:** Maximum weight capped at `700` to prevent synthetic bold distortion.

## Structural Rules & Identity Motif
- **Identity Motif:** A crisp 2px maritime-navy (`#0B3D91`) left indicator bar on the active sidebar navigation item, paired with sharp utilitarian corners (`4px` controls/badges, `6px` panels/tables/modals) and hairline `1px` borders.
- **One Focal Point per Screen:** On Overview, the live VM operational table leads below a compact unified KPI strip; on Login, the centered sign-in form is the sole focal point without marketing hero clutter; on resource pages, the primary operational table leads.
- **Elevation Policy:** Flat borders by default. Shadows are reserved exclusively for floating overlay layers (modals and toast notifications) so they separate clearly from underlying tables.
- **Assets:** Keep the existing official `/pt-pal-logo.png` asset with explicit dimensions. No decorative illustrations or unrequested generated assets.
