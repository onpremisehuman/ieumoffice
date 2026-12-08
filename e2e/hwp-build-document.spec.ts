import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { closeAndSaveVideo, launchShell, screenshotPath, waitForPageWithUrl } from './helpers'

/**
 * The Hangul editor's AI builds a document with build_document (hangeul-gosu)
 * against a scripted model: into the empty new tab it was asked in, and,
 * once the person has edited that result, into a new tab. No subscription
 * program and no Python run: the model, the skill list (hangeul-gosu on) and
 * the build channel are replaced in the main process; the build answers a
 * fixture .hwpx as the built document.
 */

const SPEC = JSON.parse(
  readFileSync(
    join(
      __dirname,
      '..',
      'apps',
      'shell',
      'resources',
      'builtin-skills',
      'hangeul-gosu',
      'samples',
      'spec_report_box.json',
    ),
    'utf8',
  ),
) as Record<string, unknown>

const BUILT = join(
  __dirname,
  '..',
  'apps',
  'hwp',
  'tests',
  'fixtures',
  'generated-form-tables.hwpx',
)

const BUILD_CALL = {
  type: 'tool-call',
  toolCall: { id: 'call-build', name: 'build_document', input: { spec: SPEC, name: '보고서' } },
}

/** The skill list says hangeul-gosu is on; the model and the build are scripted. */
async function scriptApp(app: ElectronApplication): Promise<void> {
  await app.evaluate(
    ({ ipcMain, webContents }, { call }) => {
      const proto = Object.getPrototypeOf(webContents.getAllWebContents()[0]) as {
        send: (channel: string, ...args: unknown[]) => void
      }
      const realSend = proto.send
      proto.send = function (this: unknown, channel: string, ...args: unknown[]) {
        if (channel === 'ai:subscription-changed') return
        return realSend.call(this, channel, ...args)
      }
      const statuses = {
        'claude-code': { provider: 'claude-code', state: 'ready', meteredAccepted: false },
        codex: { provider: 'codex', state: 'not-installed', meteredAccepted: false },
      }
      for (const channel of ['ai:subscription-statuses', 'ai:subscription-recheck']) {
        ipcMain.removeHandler(channel)
        ipcMain.handle(channel, () => statuses)
      }
      ipcMain.removeHandler('skills:list')
      ipcMain.handle('skills:list', () => [
        {
          id: 'builtin:hangeul-gosu',
          source: 'builtin',
          name: 'hangeul-gosu',
          title: '한글 고수',
          description: 'Hangul documents from a spec',
          enabled: true,
          editors: ['hwp'],
        },
      ])
      const seen: Array<{ messages: unknown[]; tools?: Array<{ name: string }> }> = []
      ;(globalThis as unknown as { __aiRequests: unknown[] }).__aiRequests = seen
      ipcMain.removeHandler('ai:stream')
      ipcMain.handle(
        'ai:stream',
        (
          event,
          request: { requestId: string; messages: unknown[]; tools?: Array<{ name: string }> },
        ) => {
          seen.push(request)
          const last = JSON.stringify(request.messages[request.messages.length - 1] ?? '')
          const reply = last.includes('BUILD-TURN')
            ? [call, { type: 'done' }]
            : [{ type: 'delta', text: 'Done.' }, { type: 'done' }]
          setTimeout(() => {
            for (const chunk of reply as Array<Record<string, unknown>>) {
              realSend.call(event.sender, 'ai:stream-chunk', {
                requestId: request.requestId,
                ...chunk,
              })
            }
          }, 200)
        },
      )
      for (const wc of webContents.getAllWebContents()) {
        if (!wc.isDestroyed()) realSend.call(wc, 'ai:subscription-changed', statuses)
      }
    },
    { call: BUILD_CALL },
  )
}

/** The build channel answers the fixture as the built document (once the editor registered it). */
async function scriptBuild(app: ElectronApplication): Promise<void> {
  await app.evaluate(
    ({ ipcMain }, { built }) => {
      const bytes = new Uint8Array(built)
      const specs: string[] = []
      ;(globalThis as unknown as { __specs: string[] }).__specs = specs
      ipcMain.removeHandler('hwp:gosu-build')
      ipcMain.handle('hwp:gosu-build', (_e, request: { spec: string }) => {
        specs.push(request.spec)
        return {
          ok: true,
          bytes,
          pages: 1,
          pages_from: 'renderer',
          fitted: true,
          check: { must_fix: 0, to_review: 0 },
          messages: [],
        }
      })
    },
    { built: Array.from(readFileSync(BUILT)) },
  )
}

const aiRequests = (
  app: ElectronApplication,
): Promise<Array<{ messages: unknown[]; tools?: Array<{ name: string }> }>> =>
  app.evaluate(
    () =>
      (
        globalThis as unknown as {
          __aiRequests: Array<{ messages: unknown[]; tools?: Array<{ name: string }> }>
        }
      ).__aiRequests,
  )

async function ask(page: Page, text: string): Promise<void> {
  if ((await page.locator('.ai-dock.collapsed').count()) > 0) {
    await page.locator('.ai-rail').click()
  }
  await page.locator('.ai-input-box textarea').fill(text)
  await page.locator('.ai-send-btn').click()
  await expect(page.locator('.ai-msg-streaming')).toHaveCount(0, { timeout: 60_000 })
}

test.describe('Hangul AI build_document (scripted model)', () => {
  test('builds into the empty tab, then into a new tab once the result was edited', async () => {
    test.setTimeout(300_000)
    const launched = await launchShell({ onboardingSeen: true, videoDir: 'hwp-build-document' })
    const { app, page: shell } = launched
    try {
      await scriptApp(app)
      await shell.evaluate(() =>
        (window as never as { aiOffice: { newHwp(): Promise<void> } }).aiOffice.newHwp(),
      )
      const hwp = await waitForPageWithUrl(app, '://hwp/')
      await hwp.waitForSelector('.hwp-app[data-phase="ready"]', { timeout: 90_000 })
      await scriptBuild(app)
      const editorTabs = shell.locator('.tab-bar .tab-item:not(.tab-home)')
      await expect(editorTabs).toHaveCount(1)

      // ── an empty new tab: the result becomes its document
      await ask(hwp, 'BUILD-TURN: 운영 계획 보고서를 만들어 줘')
      await expect.poll(async () => (await aiRequests(app)).length).toBeGreaterThanOrEqual(2)
      let requests = await aiRequests(app)
      expect(requests[0]!.tools?.map((tool) => tool.name)).toContain('build_document')
      expect(JSON.stringify(requests[1]!.messages)).toContain('It is now the document of this tab')
      const specs = await app.evaluate(
        () => (globalThis as unknown as { __specs: string[] }).__specs,
      )
      expect(JSON.parse(specs[0]!)).toEqual(SPEC)
      await expect(editorTabs).toHaveCount(1)
      await expect(editorTabs.first()).toContainText('보고서')
      await hwp.screenshot({ path: screenshotPath('hwp-build-document-here') })

      // ── the person edits the result: the next build opens a new tab
      const box = (await hwp.locator('.hwp-editor-host iframe').boundingBox())!
      await hwp.mouse.click(box.x + box.width * 0.4, box.y + 300)
      await hwp.keyboard.press('x')
      // the editor passes the edit on to the panel's next check
      await hwp.waitForTimeout(1_000)
      const before = (await aiRequests(app)).length
      await ask(hwp, 'BUILD-TURN: 한 번 더 만들어 줘')
      await expect
        .poll(async () => (await aiRequests(app)).length)
        .toBeGreaterThanOrEqual(before + 2)
      requests = await aiRequests(app)
      expect(JSON.stringify(requests[before + 1]!.messages)).toContain('It opened in a new tab')
      await expect(editorTabs).toHaveCount(2)
      await shell.screenshot({ path: screenshotPath('hwp-build-document-new-tab') })
    } finally {
      await closeAndSaveVideo(launched, 'hwp-build-document')
    }
  })
})
