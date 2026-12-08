/**
 * Window-less page rendering of a Hangul document with the app's own engine:
 *
 *   <app binary> --headless-render-pages <in.hwpx> <outdir>
 *
 * Writes one SVG per page into <outdir> as r00.svg, r01.svg, … (zero-based,
 * at least two digits), prints exactly one stdout line `pages N` and exits 0.
 * Any failure prints nothing on stdout, one short line on stderr and exits
 * non-zero (1 bad arguments, 2 input file problem, 3 render failure: the
 * `--headless-export` codes). External tools (the hangeul-gosu skill's
 * render.py) depend on this contract byte for byte. (Electron itself writes
 * one empty CRLF line to stdout at startup on Windows, before any app code;
 * readers skip empty lines.)
 *
 * The renderer is the vendored rhwp core the HWP editor and file reading use;
 * nothing here changes the engine. This file has no Electron import so the
 * whole run is testable; index.ts supplies the engine and does the exit.
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'

import { HEADLESS_EXIT } from '@genoffice/electron-utils'
import { rhwpWasmPath } from '@genoffice/file-parse'

export const HEADLESS_RENDER_PAGES_FLAG = '--headless-render-pages'

export type RenderPagesArgv =
  | { kind: 'none' }
  | { kind: 'error'; message: string }
  | { kind: 'run'; input: string; outDir: string }

/**
 * Finds the flag anywhere in argv (a packaged binary has it at [1], a dev
 * electron at [2] after the app path) and takes exactly the two arguments
 * after it. Paths are taken as given: they may hold spaces, the caller passes
 * argv without a shell.
 */
export function parseHeadlessRenderPagesArgv(argv: readonly string[]): RenderPagesArgv {
  const at = argv.indexOf(HEADLESS_RENDER_PAGES_FLAG)
  if (at < 0) return { kind: 'none' }
  const rest = argv.slice(at + 1)
  const usage = `usage: ${HEADLESS_RENDER_PAGES_FLAG} <input.hwpx> <outdir>`
  if (rest.length !== 2) {
    return { kind: 'error', message: `expected 2 arguments, got ${rest.length}; ${usage}` }
  }
  const [input, outDir] = rest
  if (!input || !outDir || input.startsWith('--') || outDir.startsWith('--')) {
    return { kind: 'error', message: usage }
  }
  return { kind: 'run', input, outDir }
}

/** The file name of page `index` (zero-based): r00.svg, r01.svg, … r100.svg. */
export function renderedPageName(index: number): string {
  return `r${String(index).padStart(2, '0')}.svg`
}

const PAGE_FILE = /^r\d{2,}\.svg$/

/** One opened document, as much of the engine as this run needs. */
export interface RenderablePages {
  pageCount(): number
  renderPageSvg(index: number): string
  free?(): void
}

/** Opens document bytes with the engine (loaded on first call). */
export type OpenForRender = (bytes: Uint8Array) => Promise<RenderablePages>

/**
 * The real opener: the vendored rhwp core with its wasm found the way file
 * reading finds it (node_modules in dev, Resources/wasm when packaged).
 */
export function rhwpOpenForRender(wasmPath: () => string = rhwpWasmPath): OpenForRender {
  let ready: Promise<typeof import('@rhwp/core')> | null = null
  return async (bytes) => {
    ready ??= (async () => {
      const mod = await import('@rhwp/core')
      // the bytes are handed over: left to itself the engine fetches its wasm by URL
      await mod.default({ module_or_path: readFileSync(wasmPath()) })
      return mod
    })()
    const mod = await ready
    return new mod.HwpDocument(bytes)
  }
}

/** Disk access, injected so the run is testable without touching the filesystem. */
export interface RenderPagesFs {
  isFile(path: string): boolean
  isDirectory(path: string): boolean
  exists(path: string): boolean
  read(path: string): Uint8Array
  mkdirp(path: string): void
  list(dir: string): string[]
  remove(path: string): void
  write(path: string, text: string): void
}

const realFs: RenderPagesFs = {
  isFile: (path) => existsSync(path) && statSync(path).isFile(),
  isDirectory: (path) => existsSync(path) && statSync(path).isDirectory(),
  exists: existsSync,
  read: (path) => new Uint8Array(readFileSync(path)),
  mkdirp: (path) => mkdirSync(path, { recursive: true }),
  list: (dir) => readdirSync(dir),
  remove: (path) => unlinkSync(path),
  write: (path, text) => writeFileSync(path, text, 'utf-8'),
}

export type RenderPagesOutcome =
  | { ok: true; pages: number; outDir: string; files: string[] }
  | { ok: false; code: number; message: string }

/** The engine throws plain strings (some in Korean); the caller gets one short line. */
function engineMessage(thrown: unknown): string {
  const message = thrown instanceof Error ? thrown.message : String(thrown)
  return message.replace(/\s+/g, ' ').trim() || 'unknown engine error'
}

/**
 * Renders every page of `input` into `outDir`. Page files left there by an
 * earlier run (r??.svg) are removed first so the folder holds exactly N pages;
 * nothing else in the folder is touched.
 */
export async function runHeadlessRenderPages(
  args: { input: string; outDir: string },
  open: OpenForRender,
  fs: RenderPagesFs = realFs,
): Promise<RenderPagesOutcome> {
  const input = resolve(args.input)
  const outDir = resolve(args.outDir)
  if (!fs.exists(input)) {
    return { ok: false, code: HEADLESS_EXIT.inputError, message: `input file not found: ${input}` }
  }
  if (!fs.isFile(input)) {
    return { ok: false, code: HEADLESS_EXIT.inputError, message: `input is not a file: ${input}` }
  }
  if (fs.exists(outDir) && !fs.isDirectory(outDir)) {
    return {
      ok: false,
      code: HEADLESS_EXIT.badArgs,
      message: `output path is not a directory: ${outDir}`,
    }
  }
  let bytes: Uint8Array
  try {
    bytes = fs.read(input)
  } catch (err) {
    return {
      ok: false,
      code: HEADLESS_EXIT.inputError,
      message: `cannot read input: ${engineMessage(err)}`,
    }
  }
  let doc: RenderablePages
  try {
    doc = await open(bytes)
  } catch (err) {
    return {
      ok: false,
      code: HEADLESS_EXIT.conversionFailure,
      message: `cannot open document: ${engineMessage(err)}`,
    }
  }
  try {
    const pages = doc.pageCount()
    if (!Number.isInteger(pages) || pages < 1) {
      return {
        ok: false,
        code: HEADLESS_EXIT.conversionFailure,
        message: `document has no pages to render`,
      }
    }
    const svgs: string[] = []
    for (let i = 0; i < pages; i++) svgs.push(doc.renderPageSvg(i))
    fs.mkdirp(outDir)
    for (const name of fs.list(outDir)) {
      if (PAGE_FILE.test(name)) fs.remove(join(outDir, name))
    }
    const files = svgs.map((svg, i) => {
      const path = join(outDir, renderedPageName(i))
      fs.write(path, svg)
      return path
    })
    return { ok: true, pages, outDir, files }
  } catch (err) {
    return {
      ok: false,
      code: HEADLESS_EXIT.conversionFailure,
      message: `render failed: ${engineMessage(err)}`,
    }
  } finally {
    try {
      doc.free?.()
    } catch {
      /* the process exits next */
    }
  }
}

/** The single stdout line of a successful run. */
export function renderPagesStdoutLine(pages: number): string {
  return `pages ${pages}\n`
}

/** The single stderr line of a failed run. */
export function renderPagesStderrLine(message: string): string {
  return `${HEADLESS_RENDER_PAGES_FLAG}: ${message.replace(/\s+/g, ' ').trim()}\n`
}

export interface RenderCommandHost {
  isPackaged: boolean
  /** process.execPath */
  execPath: string
  /** app.getAppPath(): the folder a dev electron was launched with */
  appPath: string
}

/**
 * The argv prefix that starts this mode from outside (what the env var
 * GOSU_RENDER_CMD holds as JSON); the caller appends `<in.hwpx> <outdir>` and
 * runs it without a shell. A packaged app is its own binary; an unpacked dev
 * run is the electron binary plus the app folder (as `electron <dir>` starts it).
 */
export function headlessRenderPagesCommand(host: RenderCommandHost): {
  argv: string[]
  json: string
} {
  const argv = host.isPackaged
    ? [host.execPath, HEADLESS_RENDER_PAGES_FLAG]
    : [host.execPath, host.appPath, HEADLESS_RENDER_PAGES_FLAG]
  return { argv, json: JSON.stringify(argv) }
}

/** Name prefix of the throwaway Chromium profile each run makes in temp. */
export const RENDER_PROFILE_PREFIX = 'ieumoffice-render-'

/** Profiles younger than this may belong to a run still going and are left alone. */
const STALE_PROFILE_MS = 10 * 60_000

/**
 * Chromium writes its profile again while the process shuts down, after any
 * app code could delete it, so a run cannot remove its own. Each run removes
 * the ones earlier runs left in `tempDir` instead; at most a few recent ones
 * stay. Returns the folders removed.
 */
export function sweepStaleRenderProfiles(
  tempDir: string,
  keep: string | null,
  now: number = Date.now(),
): string[] {
  const removed: string[] = []
  let names: string[]
  try {
    names = readdirSync(tempDir)
  } catch {
    return removed
  }
  for (const name of names) {
    if (!name.startsWith(RENDER_PROFILE_PREFIX)) continue
    const path = join(tempDir, name)
    if (keep && resolve(path) === resolve(keep)) continue
    try {
      const info = statSync(path)
      if (!info.isDirectory() || now - info.mtimeMs < STALE_PROFILE_MS) continue
      rmSync(path, { recursive: true, force: true })
      removed.push(path)
    } catch {
      // held by a live process or already gone: the next run tries again
    }
  }
  return removed
}
