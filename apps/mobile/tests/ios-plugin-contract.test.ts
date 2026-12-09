import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SWIFT_PLUGIN = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'src-tauri',
  'plugins',
  'tauri-plugin-ieum-mobile',
  'ios',
  'Sources',
  'IeumFilePlugin.swift',
)

describe('iOS IeumFilePlugin contracts', () => {
  const source = readFileSync(SWIFT_PLUGIN, 'utf8')

  it('hooks Tao AppDelegate and TaoSceneDelegate URL entry points into enqueueIncomingUrl', () => {
    expect(source).toContain('NSClassFromString("AppDelegate")')
    expect(source).toContain('UIApplicationDelegate.application(_:open:options:)')
    expect(source).toContain('NSClassFromString("TaoSceneDelegate")')
    expect(source).toContain('UISceneDelegate.scene(_:willConnectTo:options:)')
    expect(source).toContain('UISceneDelegate.scene(_:openURLContexts:)')
    expect(source).toContain('enqueueIncomingUrlCommand')
    expect(source).toContain('startAccessingSecurityScopedResource()')
    expect(source).toContain('ieum:incoming-document')
    expect(source).toContain('__ieumIncomingPending')
  })

  it('recreates and persists stale security-scoped bookmarks and returns refreshed URIs', () => {
    expect(source).toContain('bookmarkDataIsStale: &stale')
    expect(source).toContain('regenerateBookmark(for: url)')
    expect(source).toContain('ieum-refreshed-bookmarks.json')
    expect(source).toContain('payload["refreshedUri"] = resolved.bookmark')
    expect(source).toContain('"uri": location.token')
  })

  it('pins WKWebView scrollView offset across KVO and iOS keyboard notifications', () => {
    expect(source).toContain('scrollView.contentInsetAdjustmentBehavior = .never')
    expect(source).toContain('scrollView.layer.removeAnimation(forKey: "bounds")')
    expect(source).toContain('UIResponder.keyboardWillShowNotification')
    expect(source).toContain('UIResponder.keyboardDidShowNotification')
    expect(source).toContain('UIResponder.keyboardWillChangeFrameNotification')
  })

  it('presents UIActivityViewController as a native sheet on iPhone and centered popover on iPad', () => {
    const start = source.indexOf('private func presentShareSheet(')
    expect(start).toBeGreaterThan(-1)
    const end = source.indexOf('\n    private func ', start + 1)
    const body = end > start ? source.slice(start, end) : source.slice(start)
    expect(body).toContain('UIDevice.current.userInterfaceIdiom != .phone')
    expect(body).toContain('popover.permittedArrowDirections = []')
  })
})
