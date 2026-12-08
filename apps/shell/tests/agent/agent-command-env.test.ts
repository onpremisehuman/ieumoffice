import { describe, expect, it } from 'vitest'
import { dirname, join, resolve } from 'node:path'
import {
  RENDER_COMMAND_ENV,
  agentCommandEnvOf,
  appInstallDirs,
} from '../../src/main/agent/agent-command-env'

const AVAILABLE = {
  available: true,
  dir: join('/app', 'python'),
  binDir: join('/app', 'python', 'bin'),
  exe: join('/app', 'python', 'bin', 'python3'),
  env: { PYTHONDONTWRITEBYTECODE: '1' },
}

describe('the app runtime for agent sessions', () => {
  it('puts the Python folder first, sets its variable and the render command', () => {
    const env = agentCommandEnvOf(AVAILABLE, '["/app/ieum","--headless-render-pages"]', ['/app'])
    expect(env).toEqual({
      pathPrepend: [AVAILABLE.binDir],
      vars: {
        PYTHONDONTWRITEBYTECODE: '1',
        [RENDER_COMMAND_ENV]: '["/app/ieum","--headless-render-pages"]',
      },
      readableDirs: [AVAILABLE.dir, '/app'],
    })
    expect(RENDER_COMMAND_ENV).toBe('GOSU_RENDER_CMD')
  })

  it('keeps the byte-code switch even when the verdict carries no variables', () => {
    const env = agentCommandEnvOf({ ...AVAILABLE, env: undefined }, '[]', [])
    expect(env?.vars.PYTHONDONTWRITEBYTECODE).toBe('1')
  })

  it('adds nothing when the Python is unavailable', () => {
    expect(agentCommandEnvOf({ available: false, reason: 'missing' }, '[]', ['/app'])).toBe(
      undefined,
    )
  })

  it('names the install folder the render command reads', () => {
    const win = String.raw`C:\Program Files\IeumOffice\IeumOffice.exe`
    expect(
      appInstallDirs({ isPackaged: true, execPath: win, appPath: 'x', platform: 'win32' }),
    ).toEqual([join(win, '..')])
    const mac = '/Applications/IeumOffice.app/Contents/MacOS/IeumOffice'
    expect(
      appInstallDirs({ isPackaged: true, execPath: mac, appPath: 'x', platform: 'darwin' }),
    ).toEqual([resolve(mac, '..', '..')])
    expect(
      appInstallDirs({
        isPackaged: false,
        execPath: '/repo/node_modules/electron/dist/electron',
        appPath: '/repo/apps/shell',
        platform: 'linux',
      }),
    ).toEqual([dirname('/repo/node_modules/electron/dist/electron'), '/repo/apps/shell'])
  })
})
