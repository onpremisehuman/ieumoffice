/**
 * Building a Hangul document from a hangeul-gosu JSON spec (the built-in skill's
 * `tools/build.py`), run by the main process with the bundled Python.
 *
 * The editor sends the spec as JSON text, a map of picture ids to files the app
 * chose (never paths the AI wrote) and a token it can cancel the run with. A
 * spec names a picture only as the object `{"image": "<id>"}` with an id from
 * that map; every other path-like string in the spec is refused.
 *
 * No Electron or Node import: the renderer, the editor's main side and the
 * shell's runner share these shapes.
 */

export interface GosuBuildRequest {
  /** the run's own name, unique within the tab while it runs; `gosuCancel(token)` ends it */
  token: string
  /** the hangeul-gosu spec as JSON text (docs/spec.md of the skill) */
  spec: string
  /** picture id → absolute path of a file the app picked; only ids the spec uses are read */
  images?: Record<string, string>
}

/** The check counts of `--check`: "고칠 것" and "살펴볼 것" */
export interface GosuCheckCounts {
  must_fix: number
  to_review: number
}

export interface GosuBuildSuccess {
  ok: true
  /** the built .hwpx */
  bytes: Uint8Array
  /** page count; null when neither the renderer nor the estimate gave one */
  pages: number | null
  /** where `pages` came from: the app's page renderer or the skill's estimate */
  pages_from: 'renderer' | 'estimate' | null
  /** whether the renderer filled the pages and tidied tail lines */
  fitted: boolean
  /** the check's counts; null when the check's output could not be read */
  check: GosuCheckCounts | null
  /** notes for people (mostly Korean, from the skill) */
  messages: string[]
}

/**
 * Why a build gave no document:
 * - `unavailable`   the bundled Python is missing or failed its self-check, or this window has no runner
 * - `invalid-request` the request itself is malformed (token, spec or images of the wrong type)
 * - `invalid-spec`  the spec is not JSON, or not an object
 * - `rejected-paths` the spec holds paths, `$data` file reads or a preset given as a path (`keys` lists where)
 * - `unknown-image` the spec names a picture id the request did not supply (`keys` lists where)
 * - `bad-image`     a supplied picture file is not an absolute path to a readable picture file
 * - `cancelled`     the run was cancelled (by token, tab close or app quit)
 * - `build-failed`  the skill could not build the document (its reasons are in `messages`)
 * - `failed`        the app could not prepare or run the build
 */
export type GosuBuildFailureReason =
  | 'unavailable'
  | 'invalid-request'
  | 'invalid-spec'
  | 'rejected-paths'
  | 'unknown-image'
  | 'bad-image'
  | 'cancelled'
  | 'build-failed'
  | 'failed'

export interface GosuBuildFailure {
  ok: false
  reason: GosuBuildFailureReason
  messages: string[]
  /** spec locations behind `rejected-paths` / `unknown-image`, e.g. `blocks[3][1].scene` */
  keys?: string[]
}

export type GosuBuildResult = GosuBuildSuccess | GosuBuildFailure

const MAX_TOKEN_CHARS = 200

/** Checks the shape of a request that came over IPC; returns it typed, or why it is refused. */
export function parseGosuBuildRequest(
  raw: unknown,
): { ok: true; request: GosuBuildRequest } | { ok: false; message: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, message: 'the request must be an object' }
  }
  const { token, spec, images } = raw as Record<string, unknown>
  if (typeof token !== 'string' || !token || token.length > MAX_TOKEN_CHARS) {
    return { ok: false, message: `token must be a string of 1 to ${MAX_TOKEN_CHARS} characters` }
  }
  if (typeof spec !== 'string') return { ok: false, message: 'spec must be JSON text' }
  const map: Record<string, string> = {}
  if (images !== undefined && images !== null) {
    if (typeof images !== 'object' || Array.isArray(images)) {
      return { ok: false, message: 'images must map picture ids to file paths' }
    }
    for (const [id, path] of Object.entries(images as Record<string, unknown>)) {
      if (!id || typeof path !== 'string' || !path) {
        return { ok: false, message: `images["${id}"] must be a file path` }
      }
      map[id] = path
    }
  }
  return { ok: true, request: { token, spec, images: map } }
}
