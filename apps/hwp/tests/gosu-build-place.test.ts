import { describe, expect, it, vi } from 'vitest'
import {
  fileUrlPath,
  gosuSkillOn,
  placeBuiltDocument,
  type BuiltDocumentHost,
} from '../src/renderer/ai/gosu-build-tool'
import {
  builtDocumentName,
  builtPlacement,
  parseBuiltPlaceRequest,
  type BuiltPlaceRequest,
  type BuiltPlaceResult,
} from '../src/shared/gosu-build'
import { saveAsFilters } from '../src/main/save-as-formats'

const BYTES = new Uint8Array([0x50, 0x4b, 3, 4])

/** an editor tab as placeBuiltDocument sees it; `place` answers as the main process would */
function host(
  state: { hasFile?: boolean; saved?: boolean; dirty?: boolean; text?: string } = {},
  answer: (request: BuiltPlaceRequest) => BuiltPlaceResult = (request) =>
    request.current
      ? { ok: true, mode: 'current', name: request.name || 'x.hwpx' }
      : request.replaceTab !== null
        ? { ok: true, mode: 'replaced', tab: request.replaceTab, name: 'x.hwpx' }
        : { ok: true, mode: 'new-tab', tab: 9, name: 'x.hwpx' },
) {
  const place = vi.fn(async (request: BuiltPlaceRequest) => answer(request))
  const load = vi.fn(async () => {})
  const tab: BuiltDocumentHost = {
    hasFile: () => state.hasFile === true,
    saved: () => state.saved === true,
    editorDirty: async () => state.dirty === true,
    documentText: async () => state.text ?? '',
    place,
    load,
  }
  return { tab, place, load }
}

describe('where a built document goes (renderer side)', () => {
  it('goes into an empty, never-saved tab', async () => {
    const { tab, place, load } = host()
    const placed = await placeBuiltDocument(tab, BYTES, '보고서.hwpx', null)
    expect(place.mock.calls[0]![0]).toMatchObject({ current: 'blank', replaceTab: null })
    expect(load).toHaveBeenCalledWith(BYTES, '보고서.hwpx')
    expect(placed).toEqual({
      ok: true,
      mode: 'current',
      spot: { where: 'current' },
      name: '보고서.hwpx',
    })
  })

  it('opens a new tab for a tab with text, edits or a file of its own', async () => {
    for (const state of [{ text: '본문' }, { dirty: true }, { hasFile: true }]) {
      const { tab, place, load } = host(state)
      const placed = await placeBuiltDocument(tab, BYTES, 'a.hwpx', null)
      expect(place.mock.calls[0]![0].current).toBeNull()
      expect(load).not.toHaveBeenCalled()
      expect(placed).toMatchObject({ ok: true, mode: 'new-tab', spot: { where: 'tab', tab: 9 } })
    }
  })

  it('opens a new tab when the main process finds the tab changed meanwhile', async () => {
    const { tab, load } = host({}, () => ({ ok: true, mode: 'new-tab', tab: 4, name: 'a.hwpx' }))
    const placed = await placeBuiltDocument(tab, BYTES, 'a.hwpx', null)
    expect(load).not.toHaveBeenCalled()
    expect(placed).toMatchObject({ mode: 'new-tab', spot: { where: 'tab', tab: 4 } })
  })

  it('replaces its own earlier result in this tab only while unedited and unsaved', async () => {
    const untouched = host({ text: '이전 결과' })
    await placeBuiltDocument(untouched.tab, BYTES, 'a.hwpx', { where: 'current' })
    expect(untouched.place.mock.calls[0]![0].current).toBe('own-result')
    expect(untouched.load).toHaveBeenCalled()

    for (const state of [
      { text: '이전 결과', dirty: true },
      { text: '이전 결과', saved: true },
    ]) {
      const { tab, place, load } = host(state)
      await placeBuiltDocument(tab, BYTES, 'a.hwpx', { where: 'current' })
      expect(place.mock.calls[0]![0]).toMatchObject({ current: null, replaceTab: null })
      expect(load).not.toHaveBeenCalled()
    }
  })

  it('names the earlier result tab so the main process can replace it', async () => {
    const { tab, place } = host({ text: '다른 문서' })
    const placed = await placeBuiltDocument(tab, BYTES, 'a.hwpx', { where: 'tab', tab: 12 })
    expect(place.mock.calls[0]![0]).toMatchObject({ current: null, replaceTab: 12 })
    expect(placed).toMatchObject({ mode: 'replaced', spot: { where: 'tab', tab: 12 } })
  })

  it('takes an editor that cannot answer as not empty', async () => {
    const { tab, place } = host()
    tab.editorDirty = async () => {
      throw new Error('gone')
    }
    await placeBuiltDocument(tab, BYTES, 'a.hwpx', null)
    expect(place.mock.calls[0]![0].current).toBeNull()
  })
})

describe('where a built document goes (main side)', () => {
  const clean = { alive: true, saved: false, dirty: false }

  it('takes the asking tab only while it has no file and, when blank, no edits', () => {
    const ask = { current: 'blank' as const, replaceTab: null }
    expect(builtPlacement(ask, { ...clean, holdsOwnResult: false }, null)).toBe('current')
    expect(builtPlacement(ask, { ...clean, dirty: true, holdsOwnResult: false }, null)).toBe(
      'new-tab',
    )
    expect(builtPlacement(ask, { ...clean, saved: true, holdsOwnResult: false }, null)).toBe(
      'new-tab',
    )
    const own = { current: 'own-result' as const, replaceTab: null }
    expect(builtPlacement(own, { ...clean, dirty: true, holdsOwnResult: true }, null)).toBe(
      'current',
    )
    expect(builtPlacement(own, { ...clean, holdsOwnResult: false }, null)).toBe('new-tab')
    expect(builtPlacement(own, { ...clean, saved: true, holdsOwnResult: true }, null)).toBe(
      'new-tab',
    )
  })

  it('asks the earlier result tab only while it is alive, without a file and its own', () => {
    // a built result is unsaved from the start: whether the person edited it is the tab's answer
    const ask = { current: null, replaceTab: 5 }
    const sender = { ...clean, dirty: true, holdsOwnResult: false }
    const earlier = { alive: true, saved: false, openedBySender: true }
    expect(builtPlacement(ask, sender, earlier)).toBe('replace')
    expect(builtPlacement(ask, sender, { ...earlier, saved: true })).toBe('new-tab')
    expect(builtPlacement(ask, sender, { ...earlier, alive: false })).toBe('new-tab')
    expect(builtPlacement(ask, sender, { ...earlier, openedBySender: false })).toBe('new-tab')
    expect(builtPlacement({ current: null, replaceTab: null }, sender, earlier)).toBe('new-tab')
  })

  it('checks the request shape', () => {
    expect(
      parseBuiltPlaceRequest({ bytes: BYTES, name: '', current: null, replaceTab: null }).ok,
    ).toBe(true)
    expect(
      parseBuiltPlaceRequest({ bytes: [], name: 'a', current: null, replaceTab: null }).ok,
    ).toBe(false)
    expect(
      parseBuiltPlaceRequest({ bytes: BYTES, name: 'a', current: 'any', replaceTab: null }).ok,
    ).toBe(false)
    expect(
      parseBuiltPlaceRequest({ bytes: BYTES, name: 'a', current: null, replaceTab: '3' }).ok,
    ).toBe(false)
  })

  it('names the file without folders or odd characters, as .hwpx', () => {
    expect(builtDocumentName('2026 운영 계획', '제목 없음')).toBe('2026 운영 계획.hwpx')
    expect(builtDocumentName('..\\..\\a/b:c.hwp', '제목 없음')).toBe('a b c.hwpx')
    expect(builtDocumentName('', '제목 없음')).toBe('제목 없음.hwpx')
    expect(builtDocumentName(42, '제목 없음')).toBe('제목 없음.hwpx')
    expect(builtDocumentName('가'.repeat(200), 'x')).toBe(`${'가'.repeat(80)}.hwpx`)
  })

  it('offers .hwpx first and .hwp too on the first save of a built document', () => {
    const filters = saveAsFilters('hwpx', true, (key) => key)
    expect(filters.map((filter) => filter.extensions[0])).toEqual(['hwpx', 'hwp', 'pdf'])
  })
})

describe('the skill list and picture files', () => {
  const gosu = {
    id: 'builtin:hangeul-gosu',
    source: 'builtin',
    name: 'hangeul-gosu',
    enabled: true,
    editors: ['hwp'],
  }

  it('is on only for the enabled built-in skill set for the Hangul editor', () => {
    expect(gosuSkillOn([gosu])).toBe(true)
    // not listed: the bundled Python is missing
    expect(gosuSkillOn([])).toBe(false)
    expect(gosuSkillOn([{ ...gosu, enabled: false }])).toBe(false)
    expect(gosuSkillOn([{ ...gosu, hidden: true }])).toBe(false)
    expect(gosuSkillOn([{ ...gosu, unreadable: 'missing' }])).toBe(false)
    expect(gosuSkillOn([{ ...gosu, editors: ['docs'] }])).toBe(false)
    expect(gosuSkillOn([{ ...gosu, id: 'user:hangeul-gosu', source: 'user' }])).toBe(false)
    expect(
      gosuSkillOn([
        { ...gosu, shadowedBy: 'user:hangeul-gosu' },
        { id: 'user:hangeul-gosu', source: 'user', name: 'hangeul-gosu', enabled: true },
      ]),
    ).toBe(false)
    expect(gosuSkillOn(null)).toBe(false)
  })

  it('turns a stored picture address into its path, and nothing else', () => {
    expect(fileUrlPath('file:///C:/Users/a/AppData/Local/Temp/x%20y.png')).toBe(
      'C:\\Users\\a\\AppData\\Local\\Temp\\x y.png',
    )
    expect(fileUrlPath('file:///tmp/genoffice-ai-images/a.png')).toBe(
      '/tmp/genoffice-ai-images/a.png',
    )
    expect(fileUrlPath('https://example.com/a.png')).toBeNull()
    expect(fileUrlPath('not a url')).toBeNull()
  })
})
