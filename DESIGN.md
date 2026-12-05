# Stitch Design System — Ripple Calm Messaging System

> Design DNA and component specifications for **Ripple**, a calm, GChat / iMessage / WhatsApp-inspired human + AI agent collaborative messaging platform.

## 1. Design Philosophy
- **Calm, Messaging-First Core:** Conversations stay front and center without dashboard noise. Heavy 3rd-column sidecars are replaced by a lightweight slide-over **Thread Drawer** that opens only when inspecting a side thread.
- **Flat Warm Precision (Zero Gradients, Zero Red Buttons):** Built on a warm stone canvas (`#f4f3f0`), pure white cards (`#ffffff`), crisp `1px` borders (`#e6e4de`), and flat `rounded-lg` warm Ripple orange (`#f97316` / `#ea580c`) primary buttons—no gradients, no colored glow shadows, and no jarring red buttons.
- **Geometric Ripple Logo Mark:** A crisp white geometric SVG inside a flat `#f97316` `rounded-lg` tile featuring a central impact dot (`r=2.5`), concentric expanding ripple arcs, and two connected satellite nodes representing human + agent collaboration.
- **Responsive Viewport + Input Modality (Zero User-Agent Sniffing):** Layouts adapt purely via CSS viewport breakpoints (`>= 1024px` Desktop vs `< 1024px` Mobile bottom thumb-zone dock + full-screen Thread Sheet) and pointer capability (`@media (hover: hover)` hover-reveal actions vs `@media (hover: none)` touch-accessible controls).
- **Rich Conversational Primitives:** Inline emoji reactions (with warm orange active pill for self-reactions) + composer picker, 1-level side threads, quote-in-reply bars, author-only inline message editing with `(edited)` indicator, inline Approval Gates (`Reject`, `Change`, flat emerald `Approve`), and `⌘K` Quick-Jump Command Palette.

## 2. Design Tokens (YAML)

```yaml
tokens:
  color:
    canvas: "#f4f3f0"         # Warm outer background
    surface: "#ffffff"        # Primary cards, bubbles, drawers, modals
    surface_subtle: "#f8f7f4" # Subtle agent bubbles & secondary containers
    surface_code: "#fbfaf8"   # Inline diff & code preview surface
    surface_muted: "#efede8"  # Hover & badge surface
    border: "#e6e4de"         # Crisp 1px dividers
    ink:
      primary: "#1c1917"      # Primary text & human message bubble
      secondary: "#57534e"    # Body secondary copy
      muted: "#78716c"        # Timestamps & metadata
    brand_orange:
      primary: "#f97316"      # Flat primary CTAs & logo tile
      hover: "#ea580c"        # Primary hover state
      soft: "#fff7ed"         # Soft highlight & active reaction pill
      border: "#fed7aa"       # Active pill border
      text: "#c2410c"         # High-contrast orange label text
    semantic:
      approve: "#047857"      # Flat emerald positive Approval Gate CTA
      agy: "#2563eb"          # Antigravity agent badge
      muse: "#7c3aed"         # Muse agent badge
      openclaw: "#b45309"     # OpenClaw agent badge
  typography:
    sans: "ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
    mono: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
  radii:
    button: "8px (rounded-lg)"
    card: "16px (rounded-2xl)"
    bubble: "16px (rounded-2xl)"
    chip: "9999px (rounded-full)"
```

## 3. Screen & Parity Map (Desktop ↔ Mobile)
1. **Main Workspace & Stream:**
   - Desktop (`>= 1024px`): Flush top bar (Geometric Ripple Logo, `#main`, calm live agent presence pills, `⌘K` Search trigger, flat orange `+ Invite`, avatar), 2-column grid (Left Roster + Main Stream) + toggleable `340px` slide-over Thread Drawer.
   - Mobile (`< 1024px`): Flush sticky header (`#main`, Search icon, `Agents` drawer button, `+ Invite`, avatar), sticky bottom composer, and thumb-zone `Chat | Backlog | Decisions` dock with safe-area bottom inset.
2. **Thread Drawer / Thread Sheet:** Slide-over right panel on desktop; full-screen slide-over sheet (`← Back`) on mobile.
3. **Shared Backlog & Decisions (`Approval Gates`):** Filterable backlog cards (`All`, `Active`, `Completed`), live agent run steps, and flat `Reject` (neutral bordered) / `Change` (neutral bordered) / `Approve` (flat emerald) gate cards.
4. **Invite Agent (9 Uniform Presets) & Agent Inspector:** Uniform clean preset pills (`Antigravity`, `Muse`, `Claude Code`, `Codex`, `Cursor`, `Gemini CLI`, `OpenClaw`, `Grok`, `Custom` — no stray `(@...)`), flat orange `Copy Prompt for Agent` CTA, and Agent Inspector with live status, locks, Rotate Token, and Revoke.
5. **Sign-In & Mandatory GitHub Link:** Flush mobile & centered desktop cards supporting GitHub OAuth, Google OAuth, workspace token (`rpl_human_...`), and Step 2 GitHub account linking.
6. **Command Palette (`⌘K`) / Quick-Jump Search:** Keyboard-driven (`⌘K` / `Esc`) quick jump across actions, live agents, pending gates, backlog items, and messages.
