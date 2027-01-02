---
name: OpenShark
description: Local-first chess review and practice
colors:
  background: "#0f1115"
  surface: "#14171d"
  panel: "#181c23"
  raised: "#20252f"
  control: "#2a313e"
  control-high: "#343d4d"
  ink: "#f3f5f8"
  muted: "#a0aab9"
  muted-dim: "#8d98aa"
  accent: "#7ec850"
  accent-light: "#98df68"
  accent-ink: "#112008"
  blue: "#4da1ff"
  orange: "#f07b3f"
  good: "#7bd65d"
  bad: "#ff8f85"
  warning: "#f5c34a"
typography:
  body:
    fontFamily: "Figtree, system-ui, -apple-system, 'Segoe UI', sans-serif"
    fontSize: "15px"
    lineHeight: 1.48
  review-title:
    fontFamily: "Figtree, system-ui, sans-serif"
    fontSize: "19px"
  score:
    fontFamily: "Figtree, system-ui, sans-serif"
    fontSize: "25px"
    lineHeight: 1.05
  label:
    fontFamily: "Figtree, system-ui, sans-serif"
    fontSize: "13.5px"
    fontWeight: 500
  code:
    fontFamily: "ui-monospace, Menlo, Consolas, monospace"
    fontSize: "13.5px"
    lineHeight: 1.45
rounded:
  r: "14px"
  r-sm: "10px"
  r-xs: "7px"
components:
  button-primary:
    backgroundColor: "linear-gradient(180deg, #8bd45d 0%, #74bc47 100%)"
    textColor: "{colors.accent-ink}"
    rounded: "{rounded.r-sm}"
    padding: "0 14px"
    height: "40px"
  button:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.ink}"
    rounded: "{rounded.r-sm}"
    padding: "0 14px"
    height: "40px"
  button-hover:
    backgroundColor: "{colors.control}"
  card:
    backgroundColor: "{colors.panel}"
    rounded: "{rounded.r}"
    padding: "15px 16px"
  input:
    backgroundColor: "#12151b"
    textColor: "{colors.ink}"
    rounded: "{rounded.r-sm}"
    padding: "0 11px"
    height: "40px"
---
# Design System: OpenShark

## Overview

**Creative North Star: "Obsidian Felt"**

OpenShark uses dark slate surfaces, green actions and selection, and colored move grades around a cleanly proportioned chessboard. Figtree and aligned numerical columns keep game information easy to scan. Twenty-four original pixel-art coach avatars (12 playable bot personalities plus 12 bonus chess and animal mascots) replace the old crab mascot across review, 404, and coach views.

**Key Characteristics:**
- Dark slate surfaces with restrained borders
- Green actions and selection
- Aligned, tabular game numbers
- A balanced, compact Review chessboard alongside the scorecard
- Selectable bot-avatar coaches (Vix default) and a dedicated landing page at `/`

## Colors

The palette combines dark slate layers with a lively chess green.

### Primary

- **Chess Green** (#7ec850) marks primary actions, focus and selection. Lighter green (#98df68) provides emphasis.
- **Deep Green Ink** (#112008) provides text on primary actions.

### Secondary

- **Blue** (#4da1ff) and **Orange** (#f07b3f) support game and data distinctions.
- **Good** (#7bd65d), **Bad** (#ff8f85) and **Warning** (#f5c34a) convey states alongside text.

### Neutral

- **Background** (#0f1115), **Surface** (#14171d), **Panel** (#181c23), **Raised** (#20252f), **Control** (#2a313e) and **Control High** (#343d4d) form the slate layers.
- **Ink** (#f3f5f8), **Muted** (#a0aab9) and **Muted Dim** (#8d98aa) establish text hierarchy.

## Typography

Figtree with system sans-serif fallbacks is the interface face. Monospace is used for editable notation. Tabular numerals align game data.

### Hierarchy

- **Workspace headline** uses a fluid 27px to 38px size and -0.035em tracking.
- **Review title** uses 19px. The scorecard heading uses 17px.
- **Score** uses 25px with a 1.05 line height.
- **Body** uses 15px with a 1.48 line height. Labels use 13.5px and weight 500.

## Layout

At 861px and above, a 200px side navigation sits alongside the workspace (hidden on the `#landing` hero page at `/`). At 1000px and above, the Review board is compactly proportioned (`clamp(320px, calc(100dvh - 296px), 460px)`) beside the 380px–460px report column, centered within 1080px so the entire board, player bars, nav dock, and scorecard feel balanced. Below 1000px the report and board occupy separate review modes (`max-width: 340px` on phone widths). At 560px and below, the latest match takes a full row and the scorecard tightens its columns. Interactive controls retain a 44px minimum height and bottom navigation links use 48–52px minimum height on small screens.

## Elevation & Depth

Slate layers and fine translucent borders do most of the structural work. Cards and floating surfaces use soft shadows, while mobile cards and panels suppress shadows.

**Shadow Vocabulary**

- Small (`0 2px 8px rgba(0, 0, 0, .28)`) for cards.
- Medium (`0 10px 28px rgba(0, 0, 0, .38)`) for review panels.
- Large (`0 24px 64px rgba(0, 0, 0, .58)`) for dialogs and popovers.

## Shapes

Rounded corners use 14px for cards, 10px for controls and 7px for smaller elements. Chips and progress tracks use pill ends. Subtle one-pixel borders separate adjacent slate surfaces.

## Components

- **Buttons** use 40px minimum height, 10px corners and 14px horizontal padding. Primary actions use a green gradient with dark green ink. Hover lightens or raises the surface, active presses scale slightly, and disabled controls reduce opacity.
- **Inputs** use a dark inset surface, a fine border and 10px corners. Focus changes the border to green and adds a soft green ring.
- **Cards** use a panel surface, 14px corners and 15px by 16px padding. The review scorecard instead uses open rows and dividers for compact comparison.
- **Navigation** uses a side rail on wider screens and bottom navigation on phones. Current destinations use a raised slate treatment and green indication.
- **Chips** use rounded pill shapes and compact bold text. Outcome variants combine color with text.
- **Review scorecard** aligns each grade with two player counts. Colored marks accompany grade names, and counts remain tappable to reach positions. The selected bot coach avatar accompanies the insight.

## Do's and Don'ts

### Do:
- **Do** use the selectable bot avatars (Vix default) and the established slate and green palette.
- **Do** pair grade colors with labels and counts.
- **Do** keep review controls reachable on phone and laptop.
- **Do** show game and analysis values from actual data.
- **Do** open `/` to the landing page and prompt sign-in when users initiate game review or username setup.

### Don't:
- **Don't** bring back the retired crab mascot or eyebrow kickers above headings.
- **Don't** fabricate move grades or game information.
