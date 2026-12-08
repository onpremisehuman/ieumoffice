/**
 * The app's instance of the bundled Python check (see ./bundled-python.ts
 * for the folder layout and the status shape).
 */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { app } from 'electron'
import { createBundledPython, type BundledPythonStatus, type RunResult } from './bundled-python'

export {
  BUNDLED_PYTHON_ENV,
  BUNDLED_PYTHON_OFF_ENV,
  type BundledPythonStatus,
} from './bundled-python'

const STDERR_TAIL = 2000

/** Runs the interpreter without a shell or window; resolves (never rejects) with its outcome. */
export function runPython(exe: string, args: string[], timeoutMs: number): Promise<RunResult> {
  return new Promise((resolve) => {
    let stderr = ''
    let settled = false
    const finish = (r: RunResult): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(r)
    }
    const child = spawn(exe, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
      shell: false,
    })
    const timer = setTimeout(() => {
      child.kill()
      finish({ code: null, detail: `timed out after ${timeoutMs} ms` })
    }, timeoutMs)
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-STDERR_TAIL)
    })
    child.on('error', (err) => finish({ code: null, detail: err.message }))
    child.on('close', (code) => finish({ code, detail: stderr.trim() }))
  })
}

let instance: ReturnType<typeof createBundledPython> | null = null

function bundledPython(): ReturnType<typeof createBundledPython> {
  instance ??= createBundledPython({
    platform: process.platform,
    arch: process.arch,
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    appPath: app.getAppPath(),
    env: process.env,
    exists: existsSync,
    run: runPython,
  })
  return instance
}

/** Starts the self-check in the background (app launch); never blocks. */
export function startBundledPythonCheck(): void {
  bundledPython().start()
}

/** The run's verdict; awaits the self-check if it is still running. */
export function bundledPythonStatus(): Promise<BundledPythonStatus> {
  return bundledPython().status()
}
