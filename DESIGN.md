# DESIGN.md: IaaS Console PT PAL Indonesia

## Identity & Direction
- **Product:** Private Cloud IaaS Console (Multi-Tenant Hybrid Hypervisor Orchestrator: Proxmox VE & VMware vSphere)
- **Owner:** Divisi Teknologi Informasi, PT PAL Indonesia (Persero)
- **Audience:** Internal infrastructure administrators (`ADMIN`) and VM operators (`OPERATOR`) performing daily compute provisioning, telemetry checks, console access, backup/restore, cross-hypervisor VM migration, and billing audits.
- **Visual Language:** Maritime-Industrial Operational-Editorial Light Workspace. Bright paper-white data surfaces (`#FFFFFF`) on a warm limestone canvas (`#F3F1EC`), anchored by a Deep Naval Hull command rail sidebar (`#0F1C2E`), crisp 1px architectural hairline dividers (`#D9D4CA`), high-contrast ink typography, and a single PT PAL maritime navy accent (`#0B3D91`). Zero gradients, zero glows, zero glassmorphism blur, zero floating card elevation shadows.

## Three Dials
- `Dial: ENERGY 2 / RHYTHM 2 / MOTION 1`
- **ENERGY 2 (Balanced Authority):** Deep naval hull navigation contrast paired with bright, quiet operational workspaces so live cluster state, VM telemetry, migration progress, and tables remain unmistakable and calm to scan.
- **RHYTHM 2 (Balanced):** Consistent utilitarian grid with deliberate structural contrast between unified flat metric strips, full-width bordered data tables, expandable detail panels, and compact toolbars.
- **MOTION 1 (Hover states only):** Crisp border and background state changes on hover, active, and focus; spinner animation restricted strictly to active loading indicators. All motion halts under `prefers-reduced-motion: reduce`.

## Palette (WCAG AA+ Verified)
- **Workspace Neutrals:**
  - Page canvas (Warm Limestone): `#F3F1EC`
  - Elevated / primary data surface (panels, tables, modals): `#FFFFFF`
  - Subtle surface (table headers, filter bar fill): `#EAE6DD`
  - Deck surface (topbar, modal header/footer, secondary strips): `#FAF9F6`
  - Hairline border: `#D9D4CA`
  - Stronger hover/input border: `#BFB8AB`
  - Primary text: `#131A26` (17.4:1 on `#FFFFFF`)
  - Secondary text: `#364152` (10.3:1 on `#FFFFFF`)
  - Muted text: `#4B5666` (7.4:1 on `#FFFFFF`, 7.1:1 on `#FAF9F6`)
- **Command Rail (Sidebar):**
  - Naval Hull rail background: `#0F1C2E`
  - Rail footer: `#0B1624`
  - Rail hover: `#192B44`
  - Rail active tab fill: `#FFFFFF` (with `#0B3D91` text and 2px maritime navy left indicator)
  - Rail text: `#D8E1EC` (muted label `#9FB0C7`)
  - Rail border: `#233652`
- **Primary Accent (1 deliberate accent):**
  - PT PAL Maritime Navy: `#0B3D91` (9.9:1 white text contrast)
  - Accent hover: `#082D6E`
  - Active tint background: `#EAF1FB` (8.5:1 text contrast with `#0B3D91`)
  - Accent border: `#BDD2F2`
- **Semantic Status (used only on real status indicators and destructive actions):**
  - Running / Success: `#14532D` on `#ECFDF5` (border `#BBF7D0`)
  - Warning / Warm / Cutover Ready: `#78350F` on `#FFFBEB` (border `#F5D08A`)
  - Error / Danger: `#991B1B` on `#FEF2F2` (border `#FECACA`)

## Typography
- **Single Typeface (Owner Direction):** `Plus Jakarta Sans` (weights 400, 500, 600, 700; fallback: system sans-serif) applied uniformly across all headings, body text, tables, metrics, badges, and identifiers as requested by the product owner, with `font-variant-numeric: tabular-nums` enforced globally so numbers and tokens align cleanly.
- **No Faux-Bold:** Maximum weight capped at `700` to prevent synthetic bold distortion.

## Structural Rules & Identity Motif
- **Identity Motif:** Horizontal `3px` Maritime Keel / Waterline datum rules on the brand nameplate, page title blocks, lead KPI cap, and detail panel cap, paired with a crisp `2px` maritime-navy (`#0B3D91`) left indicator bar on the active sidebar navigation item, sharp architectural corners (`2px` badges, `4px` controls, `6px` panels/tables/modals), and hairline `1px` borders.
- **One Focal Point per Screen:** On Overview, the live VM operational table leads below a compact unified KPI strip; on Login, the centered sign-in form is the sole focal point without marketing hero clutter; on resource pages (VMs, Backups, Migration Center), the primary operational table leads.
- **Elevation Policy:** Flat borders by default. Shadows are reserved exclusively for floating overlay layers (modals and toast notifications) so they separate clearly from underlying tables.
- **Icons:** Utility icons from `lucide-react` are used solely for functional controls (close, refresh, copy, delete, expand/collapse) with `aria-hidden="true"` paired with text or `aria-label`. No decorative illustrations or unrequested generated assets.
- **Assets:** Keep the existing official `/pt-pal-logo.png` asset with explicit dimensions.
