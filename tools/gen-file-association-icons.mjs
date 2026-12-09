/**
 * Generates every file-type icon the app ships, from one drawing defined in
 * this script:
 *
 *   apps/shell/src/renderer/src/assets/file-<type>.svg
 *       the home screen, Drive browser and tab strip icons (imported by
 *       Home.tsx, DriveBrowser.tsx and TabBar.tsx)
 *   apps/shell/build/<type>.ico / <type>.icns
 *       the per-type document icons electron-builder bakes into the OS file
 *       associations (apps/shell/electron-builder.cjs fileAssociations `icon`
 *       field) and that build/installer.nsh points the Open-With ProgIds at
 *   apps/shell/src/main/assets/menu-<type>.png / menu-<type>@2x.png
 *       the native window-menu icons (16 px and its retina copy)
 *   apps/<app>/src/renderer/assets/file-<kind>.png (and the mind map's and
 *   the EPUB editor's src/renderer/ai/assets copies)
 *       the AI panel's attachment-card icons, one identical set per editor
 *
 * The icons form one family: a white page with rounded corners and a solid
 * colored spine on the left. Each format's page shows a miniature of such a
 * document (DETAIL_LARGE / DETAIL_SMALL, decision 0225), so formats are told
 * apart by shape even without their color, never by a vendor's logo,
 * monogram or signature glyph. The attachment kinds that are not one format
 * (image, video, audio, plain document, unknown file) keep one bold
 * pictogram on the same page.
 *
 * Each SVG holds three drawings an embedded media query picks from by the
 * size the image is drawn at (media queries inside an SVG evaluate against
 * its own viewport): up to SMALL_MAX_PX a 16 px drawing on whole pixels with
 * a narrower spine and heavier pictogram, up to LARGE_MIN_PX a mid-size
 * drawing, and the full drawing from there. One file therefore serves the
 * 16 px tab and the 256 px Explorer view alike.
 *
 * The Hangul syllable on the HWP icon is converted to outlines from
 * Pretendard Bold (SIL OFL 1.1, packages/ui/template-fonts, listed in
 * NOTICE), so the icons do not depend on the fonts installed where they are
 * shown.
 *
 * Edit the FORMATS / GENERIC tables or the drawing below, never the generated
 * files, then run:
 *   node tools/gen-file-association-icons.mjs
 *
 * Optional: `--preview <file.png>` also writes a contact sheet (every icon at
 * 16/20/24/32/48/64/96/256 px on light and dark backgrounds); `--no-write`
 * skips writing into the repo. The sheet is never part of the repo.
 *
 * The SVG is rasterized with the system Chrome (or Edge) through
 * playwright-core. The ICO and ICNS containers are written by hand (the same
 * container code as tools/gen-brand-assets.mjs), so the script runs on any
 * host OS.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import opentype from 'opentype.js'
import { chromium } from 'playwright-core'
import { PNG } from 'pngjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const GLYPH_FONT = join(root, 'packages/ui/template-fonts/Pretendard-Bold.otf')

// ── the family ──────────────────────────────────────────────────────────────

/**
 * One entry per format icon: the spine and pictogram color, and the
 * pictogram. Formats that share an icon (xlsm/xls/csv/tsv on xlsx, hwpx on
 * hwp, htm on html, markdown on md, odt on docx, drawio/dio/vsdx and the
 * draw.io pictures on diagram) are mapped in Home.tsx,
 * DriveBrowser.tsx and electron-builder.cjs. The colors are one palette of
 * similar lightness and chroma, our own and away from any vendor's brand
 * color.
 */
const FORMATS = {
  docx: { color: '#5160BE', picto: 'paragraphs' }, // indigo
  xlsx: { color: '#2A8572', picto: 'cells' }, // teal green
  pptx: { color: '#C27630', picto: 'slide' }, // amber
  pdf: { color: '#B84A5C', picto: 'stamp' }, // crimson
  hwp: { color: '#2E7FAA', picto: 'syllable' }, // cyan blue
  md: { color: '#4A5568', picto: 'hash' }, // slate
  html: { color: '#8257B6', picto: 'tag' }, // violet
  mindmap: { color: '#B04E83', picto: 'nodes' }, // berry
  epub: { color: '#8E5B3E', picto: 'book' }, // leather brown
  diagram: { color: '#7A8B2C', picto: 'flow' }, // olive
  whiteboard: { color: '#2B8A9E', picto: 'board' }, // ocean teal
  txt: { color: '#858D9B', picto: 'lines' }, // gray
  json: { color: '#977A2E', picto: 'braces' }, // ochre
}

/** Attachment kinds that are not a single format. */
const GENERIC = {
  image: { color: '#4A8A3E', picto: 'picture' }, // leaf green
  video: { color: '#6E5AAE', picto: 'play' }, // blue violet
  voice: { color: '#C25A3C', picto: 'wave' }, // terracotta
  document: { color: '#858D9B', picto: 'lines' }, // gray
  general: { color: '#A0A7B2', picto: 'none' }, // light gray
}

// Rendered sizes (CSS px) up to SMALL_MAX_PX draw the 16 px drawing, from
// LARGE_MIN_PX the full drawing, the mid-size one between.
const SMALL_MAX_PX = 23.98
const LARGE_MIN_PX = 40

const PAGE_FILL = '#FFFFFF'
// a hairline and a soft shadow set the white page off a light background
const EDGE_COLOR = '#0F172A'
const SHADOW_COLOR = '#0F172A'

// ── outputs ─────────────────────────────────────────────────────────────────

const SVG_DIR = 'apps/shell/src/renderer/src/assets'
const BUILD_DIR = 'apps/shell/build'
const MENU_DIR = 'apps/shell/src/main/assets'
const MENU_TYPES = [
  'docx',
  'xlsx',
  'pptx',
  'pdf',
  'md',
  'html',
  'mindmap',
  'hwp',
  'epub',
  'diagram',
  'whiteboard',
]

/** attachment-card file name -> icon key (FORMATS or GENERIC) */
const ATTACHMENT_ICONS = {
  'file-word.png': 'docx',
  'file-excel.png': 'xlsx',
  'file-ppt.png': 'pptx',
  'file-pdf.png': 'pdf',
  'file-image.png': 'image',
  'file-video.png': 'video',
  'file-voice.png': 'voice',
  'file-document.png': 'document',
  'file-general.png': 'general',
}
/** editor asset folder -> the attachment icons that folder carries */
const ATTACHMENT_DIRS = {
  'apps/docs/src/renderer/assets': Object.keys(ATTACHMENT_ICONS),
  'apps/sheets/src/renderer/assets': Object.keys(ATTACHMENT_ICONS),
  'apps/slides/src/renderer/assets': Object.keys(ATTACHMENT_ICONS),
  'apps/html/src/renderer/assets': Object.keys(ATTACHMENT_ICONS),
  'apps/hwp/src/renderer/assets': Object.keys(ATTACHMENT_ICONS).filter(
    (name) => name !== 'file-video.png' && name !== 'file-voice.png',
  ),
  'apps/mindmap/src/renderer/ai/assets': Object.keys(ATTACHMENT_ICONS).filter(
    (name) => name !== 'file-video.png' && name !== 'file-voice.png',
  ),
  'apps/epub/src/renderer/ai/assets': Object.keys(ATTACHMENT_ICONS).filter(
    (name) => name !== 'file-video.png' && name !== 'file-voice.png',
  ),
  'apps/whiteboard/src/renderer/ai/assets': Object.keys(ATTACHMENT_ICONS).filter(
    (name) => name !== 'file-video.png' && name !== 'file-voice.png',
  ),
}
// The cards draw these at 22-26 CSS px; the 48 px bitmap is the 2x copy.
const ATTACHMENT_CSS_PX = 24

const WIN_SIZES = [16, 24, 32, 48, 64, 128, 256]
// macOS icons carry the standard app-icon grid margin (824/1024 content, same
// treatment as build/icon-mac.png) so they sit at the same optical size as
// neighboring icons in Finder. Windows icons are conventionally full-bleed.
const MAC_CONTENT_RATIO = 824 / 1024
// ICNS entries in the order iconutil writes them: [OSType, canvas px, format].
// The two smallest slots must be packed ARGB; the rest are embedded PNGs.
const ICNS_ENTRIES = [
  ['ic12', 64, 'png'],
  ['ic07', 128, 'png'],
  ['ic13', 256, 'png'],
  ['ic08', 256, 'png'],
  ['ic04', 16, 'argb'],
  ['ic14', 512, 'png'],
  ['ic09', 512, 'png'],
  ['ic05', 32, 'argb'],
  ['ic10', 1024, 'png'],
  ['ic11', 32, 'png'],
]

// ── drawing ─────────────────────────────────────────────────────────────────
// 256-unit canvas. The 16 px drawing keeps the page and spine edges on the
// 16-unit grid (one pixel at 16 px) so the menu and tab icons stay crisp.

const num = (value) => Number(value.toFixed(2))

function roundedRectPath({ left, top, right, bottom, radius: r }) {
  return [
    `M${left + r} ${top}`,
    `H${right - r}`,
    `A${r} ${r} 0 0 1 ${right} ${top + r}`,
    `V${bottom - r}`,
    `A${r} ${r} 0 0 1 ${right - r} ${bottom}`,
    `H${left + r}`,
    `A${r} ${r} 0 0 1 ${left} ${bottom - r}`,
    `V${top + r}`,
    `A${r} ${r} 0 0 1 ${left + r} ${top}`,
    'Z',
  ].join('')
}

/** The spine: the page's left part up to x = `spine`, following its rounded left corners. */
function spinePath({ left, top, bottom, radius: r }, spine) {
  return [
    `M${left + r} ${top}`,
    `H${spine}`,
    `V${bottom}`,
    `H${left + r}`,
    `A${r} ${r} 0 0 1 ${left} ${bottom - r}`,
    `V${top + r}`,
    `A${r} ${r} 0 0 1 ${left + r} ${top}`,
    'Z',
  ].join('')
}

const glyphFont = opentype.parse(readFileSync(GLYPH_FONT).buffer)

/** One character's outline as a path element, scaled to fit and centered in a box. */
function fittedGlyph(char, { x, y, w, h }, fill) {
  const path = glyphFont.getPath(char, 0, 0, 100)
  const box = path.getBoundingBox()
  const scale = Math.min(w / (box.x2 - box.x1), h / (box.y2 - box.y1))
  const left = x + (w - (box.x2 - box.x1) * scale) / 2 - box.x1 * scale
  const top = y + (h - (box.y2 - box.y1) * scale) / 2 - box.y1 * scale
  return `<path transform="translate(${num(left)} ${num(top)}) scale(${num(scale)})" d="${path.toPathData(2)}" fill="${fill}"/>`
}

/**
 * The pictogram vocabulary, drawn in box `b` with color `fg` and stroke
 * width `sw`; `bg` is the page color (for cut-outs). `small` is the 16 px
 * drawing, which drops detail that cannot survive at that size.
 */
function pictogram(kind, b, fg, bg, sw, small) {
  const X = (u) => num(b.x + b.w * u)
  const Y = (u) => num(b.y + b.h * u)
  const stroke = (d, width = sw, color = fg) =>
    `<path d="${d}" stroke="${color}" stroke-width="${num(width)}" stroke-linecap="round" stroke-linejoin="round"/>`
  const line = (x1, y1, x2, y2, width = sw) => stroke(`M${X(x1)} ${Y(y1)}L${X(x2)} ${Y(y2)}`, width)
  const rect = (x, y, w, h, r, fill = fg) =>
    `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" rx="${num(r)}" fill="${fill}"/>`
  switch (kind) {
    case 'paragraphs':
      // a heading over body text
      return (
        line(0.06, 0.16, 0.62, 0.16, sw * 1.25) +
        line(0.06, 0.5, 0.94, 0.5) +
        line(0.06, 0.84, 0.78, 0.84)
      )
    case 'lines':
      return (
        line(0.06, 0.2, 0.94, 0.2, sw * 0.8) +
        line(0.06, 0.5, 0.94, 0.5, sw * 0.8) +
        line(0.06, 0.8, 0.6, 0.8, sw * 0.8)
      )
    case 'cells': {
      // four cells
      const gap = small ? 16 : Math.max(sw * 0.5, 8)
      const r = small ? 6 : sw * 0.5
      const cw = (b.w - gap) / 2
      const ch = (b.h - gap) / 2
      let out = ''
      for (const i of [0, 1]) {
        for (const j of [0, 1]) out += rect(b.x + i * (cw + gap), b.y + j * (ch + gap), cw, ch, r)
      }
      return out
    }
    case 'slide':
      // a slide with a rising line; at 16 px a screen on a stand
      if (small) {
        return rect(X(0), Y(0.16), b.w, b.h * 0.6, sw * 0.6) + line(0.5, 0.76, 0.5, 0.94, sw * 0.9)
      }
      return (
        rect(X(0), Y(0.1), b.w, b.h * 0.8, sw * 0.9) +
        stroke(
          `M${X(0.26)} ${Y(0.66)}L${X(0.44)} ${Y(0.46)}L${X(0.58)} ${Y(0.56)}L${X(0.76)} ${Y(0.34)}`,
          sw * 0.7,
          bg,
        )
      )
    case 'stamp': {
      // a finished page: text lines and a stamp
      const radius = b.w * (small ? 0.2 : 0.17)
      return (
        line(0.06, 0.14, 0.94, 0.14) +
        line(0.06, 0.46, 0.7, 0.46) +
        (small ? '' : line(0.06, 0.78, 0.4, 0.78)) +
        `<circle cx="${num(X(1) - radius)}" cy="${num(Y(1) - radius)}" r="${num(radius)}" fill="${fg}"/>`
      )
    }
    case 'syllable':
      // a plain Hangul syllable, Korean text and nothing more; at 16 px the
      // outline turns to a blot, so its two letters are drawn as strokes there
      if (small) {
        return stroke(
          `M${X(0.06)} ${Y(0.16)}H${X(0.46)}Q${X(0.46)} ${Y(0.68)} ${X(0.08)} ${Y(0.92)}` +
            `M${X(0.78)} ${Y(0.04)}V${Y(0.96)}M${X(0.78)} ${Y(0.5)}H${X(0.98)}`,
          sw * 0.9,
        )
      }
      return fittedGlyph('가', { x: b.x, y: b.y - b.h * 0.04, w: b.w, h: b.h * 1.08 }, fg)
    case 'hash':
      return stroke(
        `M${X(0.4)} ${Y(0.04)}L${X(0.3)} ${Y(0.96)}M${X(0.76)} ${Y(0.04)}L${X(0.66)} ${Y(0.96)}` +
          `M${X(0.08)} ${Y(0.33)}H${X(0.96)}M${X(0.04)} ${Y(0.67)}H${X(0.92)}`,
      )
    case 'tag':
      return stroke(
        `M${X(0.3)} ${Y(0.2)}L${X(0.04)} ${Y(0.5)}L${X(0.3)} ${Y(0.8)}M${X(0.7)} ${Y(0.2)}L${X(0.96)} ${Y(0.5)}L${X(0.7)} ${Y(0.8)}` +
          (small ? '' : `M${X(0.58)} ${Y(0.12)}L${X(0.42)} ${Y(0.88)}`),
      )
    case 'braces': {
      const brace = (side) => {
        const bx = (u) => (side < 0 ? X(u) : X(1 - u))
        return (
          `M${bx(0.36)} ${Y(0.06)}C${bx(0.22)} ${Y(0.06)} ${bx(0.22)} ${Y(0.12)} ${bx(0.22)} ${Y(0.22)}V${Y(0.38)}` +
          `C${bx(0.22)} ${Y(0.45)} ${bx(0.16)} ${Y(0.5)} ${bx(0.06)} ${Y(0.5)}C${bx(0.16)} ${Y(0.5)} ${bx(0.22)} ${Y(0.55)} ${bx(0.22)} ${Y(0.62)}` +
          `V${Y(0.78)}C${bx(0.22)} ${Y(0.88)} ${bx(0.22)} ${Y(0.94)} ${bx(0.36)} ${Y(0.94)}`
        )
      }
      return stroke(brace(-1) + brace(1))
    }
    case 'nodes': {
      // three nodes: a root and two children
      const rootRadius = b.w * (small ? 0.2 : 0.17)
      const childRadius = b.w * (small ? 0.16 : 0.13)
      const [rx, ry] = [X(0.2), Y(0.5)]
      const children = [
        [X(0.8), Y(0.18)],
        [X(0.8), Y(0.82)],
      ]
      return (
        stroke(
          children
            .map(([x, y]) => `M${rx} ${ry}C${X(0.5)} ${ry} ${X(0.5)} ${y} ${x} ${y}`)
            .join(''),
          sw * 0.8,
        ) +
        `<circle cx="${rx}" cy="${ry}" r="${num(rootRadius)}" fill="${fg}"/>` +
        children
          .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${num(childRadius)}" fill="${fg}"/>`)
          .join('')
      )
    }
    case 'book': {
      // an open book: two pages bowed from the spine, with lines of text
      // cut out of them; at 16 px the pages alone
      const page = (side) => {
        const px = (u) => (side < 0 ? X(u) : X(1 - u))
        return (
          `<path d="M${px(0.02)} ${Y(0.2)}Q${px(0.25)} ${Y(0.06)} ${px(0.46)} ${Y(0.16)}` +
          `V${Y(0.94)}Q${px(0.25)} ${Y(0.84)} ${px(0.02)} ${Y(0.96)}Z" fill="${fg}"/>`
        )
      }
      const text = small
        ? ''
        : [0.42, 0.62]
            .map(
              (y) =>
                `M${X(0.12)} ${Y(y)}L${X(0.36)} ${Y(y - 0.04)}M${X(0.64)} ${Y(y - 0.04)}L${X(0.88)} ${Y(y)}`,
            )
            .join('')
      return page(-1) + page(1) + (text ? stroke(text, sw * 0.6, bg) : '')
    }
    case 'flow': {
      // a flowchart: boxes joined by elbow connectors; at 16 px two boxes
      if (small) {
        return (
          rect(X(0), Y(0), b.w * 0.5, b.h * 0.36, 8) +
          rect(X(0.5), Y(0.64), b.w * 0.5, b.h * 0.36, 8) +
          stroke(`M${X(0.25)} ${Y(0.36)}V${Y(0.82)}H${X(0.5)}`, sw * 0.9)
        )
      }
      const r = sw * 0.5
      return (
        rect(X(0.27), Y(0.02), b.w * 0.46, b.h * 0.3, r) +
        rect(X(0), Y(0.68), b.w * 0.4, b.h * 0.3, r) +
        rect(X(0.6), Y(0.68), b.w * 0.4, b.h * 0.3, r) +
        stroke(
          `M${X(0.5)} ${Y(0.32)}V${Y(0.5)}M${X(0.2)} ${Y(0.68)}V${Y(0.5)}H${X(0.8)}V${Y(0.68)}`,
          sw * 0.7,
        )
      )
    }
    case 'board': {
      // a whiteboard frame with a sticky card and a freehand curve
      if (small) {
        return (
          rect(X(0.02), Y(0.06), b.w * 0.44, b.h * 0.44, 6) +
          stroke(`M${X(0.14)} ${Y(0.84)}Q${X(0.5)} ${Y(0.54)} ${X(0.94)} ${Y(0.76)}`, sw * 0.95)
        )
      }
      const r = sw * 0.55
      return (
        rect(X(0.04), Y(0.04), b.w * 0.42, b.h * 0.42, r) +
        rect(X(0.56), Y(0.1), b.w * 0.38, b.h * 0.3, r) +
        stroke(
          `M${X(0.08)} ${Y(0.84)}C${X(0.32)} ${Y(0.56)} ${X(0.62)} ${Y(0.96)} ${X(0.94)} ${Y(0.64)}`,
          sw * 0.85,
        )
      )
    }
    case 'picture':
      // a picture: a hill and a sun cut out of a filled frame
      return (
        rect(X(0), Y(0.1), b.w, b.h * 0.8, sw * 0.9) +
        `<path d="M${X(0.12)} ${Y(0.78)}L${X(0.42)} ${Y(0.44)}L${X(0.62)} ${Y(0.64)}L${X(0.74)} ${Y(0.54)}L${X(0.88)} ${Y(0.78)}Z" fill="${bg}"/>` +
        (small
          ? ''
          : `<circle cx="${X(0.72)}" cy="${Y(0.3)}" r="${num(b.w * 0.08)}" fill="${bg}"/>`)
      )
    case 'play': {
      // a play mark cut out of a filled frame
      const t = Math.min(b.w, b.h) * 0.2
      const cx = X(0.53)
      const cy = Y(0.5)
      return (
        rect(X(0), Y(0.1), b.w, b.h * 0.8, sw * 0.9) +
        `<path d="M${num(cx - t * 0.8)} ${num(cy - t)}L${num(cx + t)} ${num(cy)}L${num(cx - t * 0.8)} ${num(cy + t)}Z" fill="${bg}" stroke="${bg}" stroke-width="${num(sw * 0.4)}" stroke-linejoin="round"/>`
      )
    }
    case 'wave': {
      // a sound wave: rounded bars
      const heights = small ? [0.5, 1, 0.6] : [0.4, 0.8, 1, 0.6, 0.34]
      const step = b.w / heights.length
      const bw = Math.min(step * 0.6, sw * 1.2)
      return heights
        .map((h, i) => {
          const bh = Math.max(bw, b.h * h * 0.9)
          return rect(X(0) + step * i + (step - bw) / 2, Y(0.5) - bh / 2, bw, bh, bw / 2)
        })
        .join('')
    }
    default:
      return ''
  }
}

/*
 * The formats' content drawings (decision 0225): instead of one bold symbol,
 * each format shows a miniature of what such a document looks like, so the
 * icons stay apart without their color (heading and paragraphs, a sheet with
 * a header row, a slide with bars, a stamped page, a "가" heading over a
 * table ...). The page and spine around them are unchanged (0052).
 *
 * DETAIL_LARGE draws in 64-unit coordinates inside box `b` (the page's text
 * area, see detailBox) and is scaled by 4 into the 256 viewBox; DETAIL_SMALL
 * draws on the 16 px grid (scaled by 16), content between x 5.5 and 14.5.
 * Light grays are page ink, not theme colors: the page is always white.
 */
const INK_LIGHT = '#C3C8D0'
const INK_DARK = '#8E96A3'
const STICKY_AMBER = '#E0A02A'

/** `color` mixed onto the white page at strength `a` (solid, so every renderer agrees). */
function tint(color, a) {
  const n = Number.parseInt(color.slice(1), 16)
  const mix = (c) => Math.round(255 - (255 - c) * a)
  const hex = (c) => mix(c).toString(16).padStart(2, '0')
  return `#${hex(n >> 16)}${hex((n >> 8) & 255)}${hex(n & 255)}`
}

const R = (x, y, w, h, fill, r = 0, extra = '') =>
  `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" rx="${num(r)}" fill="${fill}"${extra ? ` ${extra}` : ''}/>`
const outlined = (stroke, width) => `stroke="${stroke}" stroke-width="${width}"`
const L = (x1, y1, x2, y2, stroke, width) =>
  `<path d="M${num(x1)} ${num(y1)}L${num(x2)} ${num(y2)}" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round"/>`
const P = (d, stroke, width, fill = 'none') =>
  `<path d="${d}" stroke="${stroke}" stroke-width="${width}" fill="${fill}" stroke-linecap="round" stroke-linejoin="round"/>`
const textLines = (x, y, w, n, gap, h = 2.6, last = 0.6, fill = INK_LIGHT) =>
  Array.from({ length: n }, (_, i) =>
    R(x, y + i * gap, i === n - 1 ? w * last : w, h, fill, h / 2),
  ).join('')

const DETAIL_LARGE = {
  docx: (b, c) =>
    R(b.x, b.y, b.w * 0.62, 4.6, c, 2.3) +
    textLines(b.x, b.y + 10, b.w, 4, 5.6) +
    textLines(b.x + 4, b.y + 34, b.w - 4, 3, 5.6, 2.6, 0.5),
  txt: (b) => textLines(b.x, b.y + 2, b.w, 8, 5.4, 2.4, 0.55, INK_DARK),
  xlsx: (b, c) => {
    const h = b.h - 4
    const cw = (b.w - 7) / 3
    const rh = (h - 7) / 6
    let out =
      R(b.x, b.y, b.w, h, '#FFFFFF', 1.5, outlined(INK_LIGHT, 1.2)) +
      R(b.x, b.y, b.w, 7, tint(c, 0.28), 1.5) +
      R(b.x, b.y, 7, h, tint(c, 0.28), 1.5)
    for (let i = 0; i < 3; i++)
      out += L(b.x + 7 + i * cw, b.y, b.x + 7 + i * cw, b.y + h, INK_LIGHT, 1.1)
    for (let i = 1; i < 6; i++)
      out += L(b.x, b.y + 7 + i * rh, b.x + b.w, b.y + 7 + i * rh, INK_LIGHT, 1.1)
    return out + R(b.x + 7 + cw, b.y + 7 + rh * 2, cw, rh, 'none', 0, outlined(c, 2.4))
  },
  pptx: (b, c) => {
    const h = b.w * 0.72
    const bx = b.x + b.w * 0.52
    const by = b.y + h - 4
    const thumb = (i, stroke, width) =>
      R(
        b.x + b.w * 0.35 * i,
        b.y + h + 5,
        b.w * 0.3,
        b.w * 0.2,
        '#FFFFFF',
        1.2,
        outlined(stroke, width),
      )
    return (
      R(b.x, b.y, b.w, h, '#FFFFFF', 2, outlined(INK_LIGHT, 1.4)) +
      R(b.x + 4, b.y + 4, b.w * 0.4, 3.4, c, 1.7) +
      R(b.x + 4, b.y + 10, b.w * 0.34, 2.2, INK_LIGHT, 1.1) +
      R(b.x + 4, b.y + 14, b.w * 0.26, 2.2, INK_LIGHT, 1.1) +
      R(bx, by - 5, 3.6, 5, tint(c, 0.55), 1) +
      R(bx + 4.8, by - 8.5, 3.6, 8.5, tint(c, 0.75), 1) +
      R(bx + 9.6, by - 12, 3.6, 12, c, 1) +
      thumb(0, INK_LIGHT, 1.2) +
      thumb(1, INK_LIGHT, 1.2) +
      thumb(2, c, 1.6)
    )
  },
  pdf: (b, c) => {
    const cx = b.x + b.w - 6.5
    const cy = b.y + b.h - 8
    return (
      R(b.x, b.y, b.w * 0.7, 4, INK_DARK, 2) +
      textLines(b.x, b.y + 9, b.w, 3, 5.4) +
      R(b.x - 1.5, b.y + 24.2, b.w * 0.8, 5.2, tint(c, 0.3), 1.5) +
      textLines(b.x, b.y + 25.5, b.w * 0.75, 1, 5) +
      textLines(b.x, b.y + 31, b.w * 0.7, 2, 5.4) +
      `<circle cx="${num(cx)}" cy="${num(cy)}" r="6.5" stroke="${c}" stroke-width="2.2"/>` +
      `<circle cx="${num(cx)}" cy="${num(cy)}" r="2.6" fill="${c}"/>`
    )
  },
  hwp: (b, c) => {
    const y = b.y + 15
    return (
      fittedGlyph('가', { x: b.x, y: b.y, w: 11, h: 10.5 }, c) +
      R(b.x + 14, b.y + 3.5, b.w - 14, 3.2, INK_DARK, 1.6) +
      R(b.x, y, b.w, 15, '#FFFFFF', 1, outlined(INK_LIGHT, 1.2)) +
      R(b.x, y, b.w, 5, tint(c, 0.3), 1) +
      L(b.x + b.w * 0.36, y, b.x + b.w * 0.36, y + 15, INK_LIGHT, 1.1) +
      L(b.x, y + 10, b.x + b.w, y + 10, INK_LIGHT, 1.1) +
      textLines(b.x, b.y + 35, b.w, 2, 5.4)
    )
  },
  md: (b, c) =>
    fittedGlyph('#', { x: b.x - 0.5, y: b.y + 0.5, w: 8.5, h: 9.5 }, c) +
    R(b.x + 10, b.y + 3.5, b.w - 10, 3.6, INK_DARK, 1.8) +
    [0, 1, 2]
      .map(
        (i) =>
          `<circle cx="${num(b.x + 2)}" cy="${num(b.y + 17 + i * 6)}" r="1.7" fill="${c}"/>` +
          R(b.x + 6, b.y + 15.7 + i * 6, (b.w - 6) * (i === 1 ? 0.6 : 0.85), 2.6, INK_LIGHT, 1.3),
      )
      .join('') +
    R(b.x, b.y + 34, b.w, 11, tint(c, 0.16), 2) +
    L(b.x + 3.5, b.y + 38, b.x + b.w * 0.55, b.y + 38, INK_DARK, 1.8) +
    L(b.x + 3.5, b.y + 42, b.x + b.w * 0.4, b.y + 42, INK_DARK, 1.8),
  html: (b, c) =>
    R(b.x, b.y, b.w, b.h - 6, '#FFFFFF', 2.5, outlined(INK_LIGHT, 1.3)) +
    R(b.x, b.y, b.w, 7, tint(c, 0.22), 2.5) +
    [0, 1, 2]
      .map(
        (i) =>
          `<circle cx="${num(b.x + 3.5 + i * 3.6)}" cy="${num(b.y + 3.5)}" r="1.2" fill="${i ? INK_DARK : c}"/>`,
      )
      .join('') +
    P(
      `M${num(b.x + b.w * 0.32)} ${b.y + 17}l-6 5.5 6 5.5M${num(b.x + b.w * 0.68)} ${b.y + 17}l6 5.5-6 5.5M${num(b.x + b.w * 0.56)} ${b.y + 15}l-4.5 15`,
      c,
      2.6,
    ) +
    textLines(b.x + 4, b.y + 34, b.w - 8, 2, 4.6, 2.2),
  mindmap: (b, c) => {
    const cx = b.x + b.w / 2
    const cy = b.y + b.h / 2 - 2
    const leaves = [
      [b.x + 1, b.y + 6],
      [b.x + b.w - 10, b.y + 6],
      [b.x + 1, b.y + b.h - 12],
      [b.x + b.w - 10, b.y + b.h - 12],
    ]
    return (
      leaves
        .map(([x, y]) =>
          P(
            `M${num(cx)} ${num(cy)}C${num(cx)} ${num(y + 2)} ${num(x + 4)} ${num(y + 2)} ${num(x + 4)} ${num(y + 2)}`,
            tint(c, 0.7),
            1.6,
          ),
        )
        .join('') +
      leaves.map(([x, y]) => R(x, y, 8, 4, '#FFFFFF', 2, outlined(c, 1.5))).join('') +
      R(cx - 8, cy - 4.5, 16, 9, c, 4.5)
    )
  },
  epub: (b, c) => {
    const y = b.y + 5
    const h = b.h - 14
    const mx = b.x + b.w / 2
    return (
      P(
        `M${num(b.x)} ${y + 2}Q${num(b.x + b.w * 0.25)} ${y - 1} ${num(mx)} ${y + 3}Q${num(b.x + b.w * 0.75)} ${y - 1} ${num(b.x + b.w)} ${y + 2}` +
          `V${y + h}Q${num(b.x + b.w * 0.75)} ${y + h - 3} ${num(mx)} ${y + h + 1}Q${num(b.x + b.w * 0.25)} ${y + h - 3} ${num(b.x)} ${y + h}Z`,
        INK_DARK,
        1.4,
        '#FFFFFF',
      ) +
      L(mx, y + 3, mx, y + h + 1, INK_DARK, 1.2) +
      textLines(b.x + 3, y + 8, b.w / 2 - 6, 4, 5, 2.2, 0.7) +
      textLines(mx + 3, y + 8, b.w / 2 - 6, 4, 5, 2.2, 0.5) +
      `<path d="M${num(b.x + b.w - 9)} ${y - 3}v12l3-2.5 3 2.5v-12z" fill="${c}"/>`
    )
  },
  diagram: (b, c) => {
    const cx = b.x + b.w / 2
    return (
      R(cx - 11, b.y, 22, 9, tint(c, 0.25), 2, outlined(c, 1.6)) +
      L(cx, b.y + 9, cx, b.y + 14, INK_DARK, 1.6) +
      `<path d="M${num(cx)} ${b.y + 14}l9 8-9 8-9-8z" fill="${c}"/>` +
      P(
        `M${num(cx - 9)} ${b.y + 22}H${num(b.x + 3)}V${b.y + 34}M${num(cx + 9)} ${b.y + 22}H${num(b.x + b.w - 3)}V${b.y + 34}`,
        INK_DARK,
        1.6,
      ) +
      R(b.x - 2, b.y + 34, 11, 8, '#FFFFFF', 2, outlined(c, 1.6)) +
      R(b.x + b.w - 9, b.y + 34, 11, 8, '#FFFFFF', 2, outlined(c, 1.6))
    )
  },
  whiteboard: (b, c) =>
    R(
      b.x,
      b.y + 2,
      13,
      13,
      tint(c, 0.35),
      1.5,
      `transform="rotate(-6 ${num(b.x + 6)} ${num(b.y + 8)})"`,
    ) +
    R(
      b.x + 14,
      b.y + 1,
      11,
      11,
      tint(STICKY_AMBER, 0.45),
      1.5,
      `transform="rotate(5 ${num(b.x + 19.5)} ${num(b.y + 6.5)})"`,
    ) +
    P(`M${num(b.x + 1)} ${b.y + 33}c5-9 9-9 12-2s8 7 13-3`, c, 2.4) +
    P(`M${num(b.x + 4)} ${b.y + 44}h${num(b.w - 12)}m-4-3.5l4 3.5-4 3.5`, INK_DARK, 1.8) +
    R(b.x + 15, b.y + 18, 10, 4, INK_LIGHT, 2),
  json: (b, c) =>
    fittedGlyph('{', { x: b.x - 1, y: b.y + 9, w: 8, h: 20 }, c) +
    fittedGlyph('}', { x: b.x + b.w - 8, y: b.y + 25, w: 8, h: 20 }, c) +
    [0, 1, 2]
      .map(
        (i) =>
          R(b.x + 9, b.y + 13 + i * 6, 3.5, 2.6, c, 1.3) +
          R(b.x + 14, b.y + 13 + i * 6, i === 1 ? 3 : 5, 2.6, INK_LIGHT, 1.3),
      )
      .join(''),
}

/*
 * The 16 px drawings. The page covers x 1..15 with its edge on the last
 * pixel and the spine up to x 5, so everything stays inside x 6..13 and
 * y 3..13: one clear pixel from the spine and from the edge, never cut off.
 */
const DETAIL_SMALL = {
  docx: (c) =>
    R(6, 3, 5, 2, c) +
    [6, 8, 10].map((y) => R(6, y, 7, 1, INK_DARK)).join('') +
    R(6, 12, 4, 1, INK_DARK),
  txt: () => [3, 5, 7, 9].map((y) => R(6, y, 7, 1, INK_DARK)).join('') + R(6, 11, 4, 1, INK_DARK),
  xlsx: (c) =>
    R(
      6,
      3,
      7,
      10,
      '#FFFFFF',
      0,
      outlined(INK_DARK, 1) + ' transform="translate(0.5 0.5) scale(0.93)"',
    ) +
    R(6, 3, 7, 2, tint(c, 0.55)) +
    R(6, 3, 2, 10, tint(c, 0.55)) +
    L(6, 8, 13, 8, INK_LIGHT, 1) +
    L(10.5, 5, 10.5, 13, INK_LIGHT, 1) +
    R(8.5, 8.5, 2, 2, c),
  pptx: (c) =>
    R(6.5, 3.5, 6, 5, '#FFFFFF', 0.5, outlined(c, 1)) +
    R(8, 6, 1, 2, c) +
    R(9.5, 5, 1, 3, c) +
    R(11, 4.5, 1, 3.5, c) +
    R(6, 10, 7, 1, INK_DARK) +
    R(6, 12, 4, 1, INK_DARK),
  pdf: (c) =>
    R(6, 3, 7, 1, INK_DARK) +
    R(6, 5, 7, 1, INK_DARK) +
    R(6, 7, 4, 1, INK_DARK) +
    `<circle cx="10.5" cy="11" r="1.9" stroke="${c}" stroke-width="1.1"/><circle cx="10.5" cy="11" r="0.6" fill="${c}"/>`,
  hwp: (c) =>
    fittedGlyph('가', { x: 6, y: 3, w: 7, h: 6.6 }, c) +
    R(6, 11, 7, 1, INK_DARK) +
    R(6, 13, 4, 1, INK_DARK),
  md: (c) =>
    fittedGlyph('#', { x: 6, y: 3, w: 4.5, h: 5 }, c) +
    R(11, 5, 2, 1, INK_DARK) +
    R(6, 10, 1, 1, c) +
    R(8, 10, 5, 1, INK_DARK) +
    R(6, 12, 1, 1, c) +
    R(8, 12, 3, 1, INK_DARK),
  html: (c) =>
    R(6.5, 3.5, 6, 9, '#FFFFFF', 0.5, outlined(INK_DARK, 1)) +
    R(7, 4, 5, 1.5, tint(c, 0.5)) +
    P('M8.6 7.5l-1.3 1.5 1.3 1.5M10.4 7.5l1.3 1.5-1.3 1.5', c, 1.1),
  mindmap: (c) =>
    P('M9.5 8L6.8 4.8M9.5 8L6.8 11.2M9.5 8L12.2 4.8M9.5 8L12.2 11.2', c, 0.9) +
    R(8, 7, 3, 2, c, 0.5) +
    [
      [6, 3.5],
      [6, 11],
      [11.5, 3.5],
      [11.5, 11],
    ]
      .map(([x, y]) => R(x, y, 1.5, 1.5, c))
      .join(''),
  epub: (c) =>
    P('M6.5 5Q8 4.3 9.5 5Q11 4.3 12.5 5V12Q11 11.3 9.5 12Q8 11.3 6.5 12Z', INK_DARK, 1, '#FFFFFF') +
    L(9.5, 5, 9.5, 12, INK_DARK, 0.8) +
    R(10.8, 3, 1.2, 3.5, c),
  diagram: (c) =>
    R(8, 3, 3, 2, c) +
    L(9.5, 5, 9.5, 6.3, INK_DARK, 0.9) +
    `<path d="M9.5 6.3l1.7 1.7-1.7 1.7-1.7-1.7z" fill="${c}"/>` +
    P('M7.8 8H6.8V11M11.2 8h1V11', INK_DARK, 0.9) +
    R(6, 11, 2, 2, c) +
    R(11, 11, 2, 2, c),
  whiteboard: (c) =>
    R(6, 3, 3, 3, tint(c, 0.6)) +
    R(10, 3, 3, 3, tint(STICKY_AMBER, 0.7)) +
    P('M6.5 11c1.2-2.2 2-2.2 3-.5s1.7 1.7 3-.8', c, 1.1),
  json: (c) =>
    fittedGlyph('{', { x: 6, y: 3.5, w: 2.8, h: 9 }, c) +
    fittedGlyph('}', { x: 10.2, y: 3.5, w: 2.8, h: 9 }, c) +
    R(9.1, 7.5, 0.8, 1, c),
}

/** The text area of a page geometry, in the 64-unit space DETAIL_LARGE draws in. */
function detailBox({ page, spine }) {
  const x = (spine + 18) / 4
  const y = (page.top + 26) / 4
  return { x, y, w: (page.right - 18) / 4 - x, h: (page.bottom - 22) / 4 - y }
}

/** Geometry of the three drawings. */
const SIZES = {
  // up to SMALL_MAX_PX: page 1..15 px wide with its 1 px edge inside, a
  // 4 px spine, a heavier pictogram
  small: {
    page: { left: 16, top: 0, right: 240, bottom: 256, radius: 40 },
    spine: 80,
    box: { x: 106, y: 64, w: 104, h: 128 },
    stroke: 22,
    edgeOpacity: 0.26,
    edgeWidth: 16,
    shadow: null,
  },
  // 24-39 px
  mid: {
    page: { left: 36, top: 12, right: 220, bottom: 244, radius: 36 },
    spine: 84,
    box: { x: 112, y: 80, w: 84, h: 96 },
    stroke: 18,
    edgeOpacity: 0.18,
    edgeWidth: 8,
    shadow: { dy: 3, blur: 4 },
  },
  // 40 px and up
  large: {
    page: { left: 40, top: 16, right: 216, bottom: 240, radius: 34 },
    spine: 82,
    box: { x: 112, y: 86, w: 80, h: 84 },
    stroke: 13,
    edgeOpacity: 0.12,
    edgeWidth: 4,
    shadow: { dy: 5, blur: 7 },
  },
}

function drawing(key, size) {
  const { color, picto } = FORMATS[key] ?? GENERIC[key]
  const geometry = SIZES[size]
  const outline = roundedRectPath(geometry.page)
  const shadowId = `shadow-${size}`
  let out = ''
  if (geometry.shadow) {
    out += `<defs><filter id="${shadowId}" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="${geometry.shadow.dy}" stdDeviation="${geometry.shadow.blur}" flood-color="${SHADOW_COLOR}" flood-opacity="0.14"/></filter></defs>`
  }
  out += `<path d="${outline}" fill="${PAGE_FILL}"${geometry.shadow ? ` filter="url(#${shadowId})"` : ''}/>`
  out += `<path d="${spinePath(geometry.page, geometry.spine)}" fill="${color}"/>`
  const detail = size === 'small' ? DETAIL_SMALL[key] : DETAIL_LARGE[key]
  if (detail && size === 'small') out += `<g transform="scale(16)">${detail(color)}</g>`
  else if (detail) out += `<g transform="scale(4)">${detail(detailBox(geometry), color)}</g>`
  else out += pictogram(picto, geometry.box, color, PAGE_FILL, geometry.stroke, size === 'small')
  // the edge runs just inside the page, so at 16 px it covers whole pixels
  const inset = geometry.edgeWidth / 2
  const edge = roundedRectPath({
    left: geometry.page.left + inset,
    top: geometry.page.top + inset,
    right: geometry.page.right - inset,
    bottom: geometry.page.bottom - inset,
    radius: geometry.page.radius - inset,
  })
  out += `<path d="${edge}" stroke="${EDGE_COLOR}" stroke-opacity="${geometry.edgeOpacity}" stroke-width="${geometry.edgeWidth}"/>`
  return out
}

function svgFor(key) {
  return [
    '<svg width="256" height="256" viewBox="0 0 256 256" fill="none" xmlns="http://www.w3.org/2000/svg">',
    '<!-- generated by tools/gen-file-association-icons.mjs: edit the script, not this file -->',
    '<style>.s,.m{display:none}' +
      `@media (max-width:${SMALL_MAX_PX}px){.l{display:none}.s{display:inline}}` +
      `@media (min-width:${SMALL_MAX_PX + 0.01}px) and (max-width:${LARGE_MIN_PX - 0.02}px){.l{display:none}.m{display:inline}}</style>`,
    `<g class="l">${drawing(key, 'large')}</g>`,
    `<g class="m">${drawing(key, 'mid')}</g>`,
    `<g class="s">${drawing(key, 'small')}</g>`,
    '</svg>',
    '',
  ].join('\n')
}

// ── containers ──────────────────────────────────────────────────────────────

/** ICO container with PNG-compressed entries (supported since Vista). */
function buildIco(entries) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2) // type: icon
  header.writeUInt16LE(entries.length, 4)
  const dir = Buffer.alloc(16 * entries.length)
  let offset = header.length + dir.length
  entries.forEach(({ size, png }, i) => {
    const o = i * 16
    dir.writeUInt8(size >= 256 ? 0 : size, o) // 0 means 256
    dir.writeUInt8(size >= 256 ? 0 : size, o + 1)
    dir.writeUInt8(0, o + 2) // palette
    dir.writeUInt8(0, o + 3) // reserved
    dir.writeUInt16LE(1, o + 4) // planes
    dir.writeUInt16LE(32, o + 6) // bpp
    dir.writeUInt32LE(png.length, o + 8)
    dir.writeUInt32LE(offset, o + 12)
    offset += png.length
  })
  return Buffer.concat([header, dir, ...entries.map((e) => e.png)])
}

/**
 * ICNS run-length coding for one 8-bit channel: a control byte below 128
 * copies the next (n + 1) literal bytes, a control byte of 128 or more repeats
 * the next byte (n - 125) times (runs of 3..130).
 */
function packIcnsChannel(channel) {
  const out = []
  const runLength = (from) => {
    let n = 1
    while (from + n < channel.length && n < 130 && channel[from + n] === channel[from]) n++
    return n
  }
  let i = 0
  while (i < channel.length) {
    const run = runLength(i)
    if (run >= 3) {
      out.push(run + 125, channel[i])
      i += run
      continue
    }
    const start = i
    while (i < channel.length && i - start < 128 && runLength(i) < 3) i++
    out.push(i - start - 1, ...channel.subarray(start, i))
  }
  return Buffer.from(out)
}

/** `ARGB` ICNS payload from straight-alpha RGBA pixels (planar A, R, G, B). */
function buildIcnsArgb(rgba) {
  const pixels = rgba.length / 4
  const planes = [3, 0, 1, 2].map((channelOffset) => {
    const plane = Buffer.alloc(pixels)
    for (let p = 0; p < pixels; p++) plane[p] = rgba[p * 4 + channelOffset]
    return packIcnsChannel(plane)
  })
  return Buffer.concat([Buffer.from('ARGB', 'latin1'), ...planes])
}

function buildIcns(chunks) {
  const parts = chunks.map(({ type, data }) => {
    const head = Buffer.alloc(8)
    head.write(type, 0, 4, 'latin1')
    head.writeUInt32BE(data.length + 8, 4)
    return Buffer.concat([head, data])
  })
  const body = Buffer.concat(parts)
  const head = Buffer.alloc(8)
  head.write('icns', 0, 4, 'latin1')
  head.writeUInt32BE(body.length + 8, 4)
  return Buffer.concat([head, body])
}

// ── rasterizing ─────────────────────────────────────────────────────────────

/** Prefer an installed Chrome, then Edge, then a Playwright-managed Chromium. */
async function launchBrowser() {
  const failures = []
  for (const options of [{ channel: 'chrome' }, { channel: 'msedge' }, {}]) {
    try {
      return await chromium.launch({ ...options, headless: true })
    } catch (error) {
      failures.push(`${options.channel ?? 'bundled chromium'}: ${String(error).split('\n')[0]}`)
    }
  }
  throw new Error(`No Chromium-based browser could be launched:\n  ${failures.join('\n  ')}`)
}

const dataUrl = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`

/**
 * Lays the SVG out as an <img> of contentSize CSS px, centered on a
 * transparent square of canvasSize CSS px, and screenshots it on a page whose
 * device scale factor sets the output resolution. Laying the image out at its
 * display size is what makes the SVG's media query pick the variant meant
 * for that size; the browser rasterizes the vector at the target resolution.
 * Returns the PNG and its straight-alpha RGBA pixels (for packed ICNS slots).
 */
async function rasterize(page, svg, canvasSize, contentSize) {
  await page.setViewportSize({ width: canvasSize, height: canvasSize })
  await page.setContent(
    `<body style="margin:0;background:transparent"><div style="width:${canvasSize}px;height:${canvasSize}px;display:flex;align-items:center;justify-content:center">` +
      `<img src="${dataUrl(svg)}" width="${contentSize}" height="${contentSize}"></div></body>`,
  )
  await page.locator('img').evaluate((img) => img.decode())
  const png = await page.screenshot({
    omitBackground: true,
    clip: { x: 0, y: 0, width: canvasSize, height: canvasSize },
  })
  return { png, rgba: PNG.sync.read(png).data }
}

// ── main ────────────────────────────────────────────────────────────────────

const args = process.argv.slice(2)
const previewFlag = args.indexOf('--preview')
const previewFile = previewFlag === -1 ? null : args[previewFlag + 1]
if (previewFlag !== -1 && !previewFile) throw new Error('--preview needs an output file path')
const writeRepo = !args.includes('--no-write')

function write(relativePath, data) {
  if (!writeRepo) return
  const target = join(root, relativePath)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, data)
  console.log(`wrote ${relativePath}`)
}

/** Contact sheet: every icon at the sizes the app and the OS draw it. */
async function writePreview(page, svgs, outFile) {
  const sizes = [16, 20, 24, 32, 48, 64, 96, 256]
  const row = (key, svg) =>
    `<div style="display:flex;align-items:flex-end;gap:14px;padding:8px 0"><div style="width:72px;font:12px sans-serif">${key}</div>` +
    sizes.map((s) => `<img src="${dataUrl(svg)}" width="${s}" height="${s}">`).join('') +
    '</div>'
  const block = (background, color) =>
    `<div style="background:${background};color:${color};padding:16px 24px">` +
    [...svgs].map(([key, svg]) => row(key, svg)).join('') +
    '</div>'
  await page.setViewportSize({ width: 1500, height: 900 })
  await page.setContent(
    `<body style="margin:0;display:flex">${block('#f3f3f3', '#1f1f1f')}${block('#1e1e1e', '#e8e8e8')}</body>`,
  )
  writeFileSync(outFile, await page.screenshot({ fullPage: true }))
  console.log(`wrote preview ${outFile}`)
}

const svgs = new Map(
  [...Object.keys(FORMATS), ...Object.keys(GENERIC)].map((key) => [key, svgFor(key)]),
)

const browser = await launchBrowser()
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 })
  // retina copies: laid out at the display size, rendered at twice the pixels
  const page2x = await browser.newPage({ deviceScaleFactor: 2 })

  for (const key of Object.keys(FORMATS)) {
    const svg = svgs.get(key)
    write(`${SVG_DIR}/file-${key}.svg`, svg)

    const win = []
    for (const size of WIN_SIZES) {
      win.push({ size, png: (await rasterize(page, svg, size, size)).png })
    }
    write(`${BUILD_DIR}/${key}.ico`, buildIco(win))

    const mac = new Map()
    for (const size of new Set(ICNS_ENTRIES.map(([, size]) => size))) {
      mac.set(size, await rasterize(page, svg, size, Math.round(size * MAC_CONTENT_RATIO)))
    }
    write(
      `${BUILD_DIR}/${key}.icns`,
      buildIcns(
        ICNS_ENTRIES.map(([type, size, format]) => ({
          type,
          data: format === 'argb' ? buildIcnsArgb(mac.get(size).rgba) : mac.get(size).png,
        })),
      ),
    )

    if (MENU_TYPES.includes(key)) {
      write(`${MENU_DIR}/menu-${key}.png`, (await rasterize(page, svg, 16, 16)).png)
      write(`${MENU_DIR}/menu-${key}@2x.png`, (await rasterize(page2x, svg, 16, 16)).png)
    }
  }

  const attachments = new Map()
  for (const [name, key] of Object.entries(ATTACHMENT_ICONS)) {
    const { png } = await rasterize(page2x, svgs.get(key), ATTACHMENT_CSS_PX, ATTACHMENT_CSS_PX)
    attachments.set(name, png)
  }
  for (const [dir, names] of Object.entries(ATTACHMENT_DIRS)) {
    for (const name of names) write(`${dir}/${name}`, attachments.get(name))
  }

  if (previewFile) await writePreview(page, svgs, resolve(previewFile))
} finally {
  await browser.close()
}
