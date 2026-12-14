import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import zlib from 'node:zlib'
import { parse } from 'csv-parse/sync'
import { pinyin } from 'pinyin-pro'
// Shared with the client so the dictionary and the query parser use the same
// tone-mark conversion. `npm run data:build` runs this file with tsx.
import { toNumberedPinyin } from '../src/lib/pinyin-text.ts'

const ROOT = process.cwd()
const SRC = path.join(ROOT, 'data', 'sources')
const OUT = path.join(ROOT, 'public', 'data')
const STROKE_SRC = path.join(ROOT, 'node_modules', 'hanzi-writer-data')
const STROKE_OUT = path.join(OUT, 'strokes')

for (const file of [
  'cedict.txt.gz',
  'CVDICT.u8',
  'hsk30.csv',
  'hsk30-chars.csv',
  'zh_cn_50k.txt',
]) {
  if (!fs.existsSync(path.join(SRC, file))) {
    console.error(`Missing data/sources/${file}. Run \`npm run data:fetch\` first.`)
    process.exit(1)
  }
}

fs.mkdirSync(OUT, { recursive: true })
fs.mkdirSync(STROKE_OUT, { recursive: true })
fs.mkdirSync(path.join(ROOT, 'public', 'licenses'), { recursive: true })

const HAN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/
const isHan = (ch) => HAN.test(ch)

function tradVariants(value) {
  return String(value ?? '')
    .split(/[/|]/)
    .map((variant) => variant.trim())
    .filter(Boolean)
}

function hasStrokeForChar(ch) {
  return fs.existsSync(path.join(STROKE_SRC, `${ch}.json`))
}

function hasStrokeForAll(value) {
  return [...value].filter(isHan).every(hasStrokeForChar)
}

// HSK's traditional column sometimes lists variants ("裡/裏/里"). Prefer the
// first variant that we can actually draw, so practice never hits missing data.
function pickTrad(value, fallback) {
  const variants = tradVariants(value)
  if (!variants.length) return fallback
  return variants.find(hasStrokeForAll) ?? variants[0]
}

function toFlat(value) {
  return String(value)
    .replace(/u:/g, 'v')
    .replace(/[üǖǘǚǜ]/g, 'v')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z]/g, '')
    .toLowerCase()
}

function toInitials(value) {
  return pinyin(value, { type: 'array', pattern: 'first' })
    .map((part) => toFlat(part)[0] ?? '')
    .join('')
}

function displayPinyin(value) {
  return pinyin(value, { type: 'array' }).join(' ')
}

const CROSS_REFERENCE =
  /^(?:(?:old |ancient |archaic |literary )?variant of|see|abbr\. for|used in|same as|also written|also pr\.|erhua variant|opposite:|biến thể(?: cũ)? của|dạng cũ của|cổ của|viết tắt của|dùng trong|xem|tương tự|cũng viết|cũng đọc là|tương phản:)/i
const SURNAME_DEFINITION = /^(?:surname\b|họ(?:\s|\[|$))/i

function isCrossReference(value) {
  return CROSS_REFERENCE.test(value)
}

function isSurnameDefinition(value) {
  return SURNAME_DEFINITION.test(value)
}

function cleanDefinition(raw) {
  let d = raw.trim()
  if (!d) return ''
  // Drop classifier and licence noise; they are not meanings.
  if (/^(CL|LT):/i.test(d)) return ''
  d = d.replace(/\s+/g, ' ')
  if (d.length > 180) d = d.slice(0, 177).trimEnd() + '…'
  return d
}

function parseCedictFile(file, { gzip = false } = {}) {
  const raw = gzip
    ? zlib.gunzipSync(fs.readFileSync(file)).toString('utf8')
    : fs.readFileSync(file, 'utf8')
  const bySimpPinyin = new Map()
  const bySimpPinyinNum = new Map()
  const bySimp = new Map()
  let count = 0

  const add = (map, key, entry) => {
    const list = map.get(key)
    if (list) list.push(entry)
    else map.set(key, [entry])
  }

  for (const rawLine of raw.split('\n')) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#') || line.startsWith('%')) continue
    const m = line.match(/^(\S+)\s+(\S+)\s+\[([^\]]+)\]\s+\/(.*)\/$/)
    if (!m) continue
    const [, trad, simp, py, defsRaw] = m
    const defs = defsRaw.split('/').filter(Boolean)
    if (!defs.length) continue
    const entry = {
      trad,
      simp,
      pinyin: py,
      flat: toFlat(py),
      numbered: toNumberedPinyin(py, { fillNeutral: true }),
      // CC-CEDICT capitalises proper nouns (Ming2 vs ming2), which is a useful
      // signal when several readings collapse to the same toneless spelling.
      proper: /[A-Z]/.test(py),
      defs,
    }
    add(bySimpPinyin, `${simp}|${entry.flat}`, entry)
    if (entry.numbered) add(bySimpPinyinNum, `${simp}|${entry.numbered}`, entry)
    add(bySimp, simp, entry)
    count++
  }
  return { bySimpPinyin, bySimpPinyinNum, bySimp, count }
}

function parseReference(ref) {
  if (!ref) return null
  // HSK rows sometimes list more than one CEDICT reference, separated by "/".
  // Keep every alternative so the dictionary ranker can pick the useful one
  // (台 tái points at both the classical pronoun and 臺 platform).
  const refs = []
  for (const part of String(ref).split('/')) {
    const m = part.match(/^(.+?)\|(.+?)\[([^\]]+)\]$/)
    if (!m) continue
    const num = m[3].replace(/\s+/g, '')
    refs.push({
      trad: m[1],
      simp: m[2],
      flat: toFlat(m[3]),
      num,
      numbered: toNumberedPinyin(num, { fillNeutral: true }),
    })
  }
  if (!refs.length) return null
  return { ...refs[0], refs }
}

function scoreDictionaryEntry(entry, ref) {
  let score = 0

  const refs = ref?.refs ?? (ref ? [ref] : [])
  for (const reference of refs) {
    const refNumbered =
      reference.numbered ??
      toNumberedPinyin(reference.num, { fillNeutral: true })
    if (entry.numbered === refNumbered) score += 6
    if (entry.simp === reference.simp) score += 1
    if (reference.trad && entry.trad === reference.trad) score += 2
  }

  // A lowercase reading is a normal word; a capitalised one is a proper noun.
  if (!entry.proper) score += 4

  const first = entry.defs[0] ?? ''
  if (isCrossReference(first) || isSurnameDefinition(first)) score -= 2
  else score += 2
  if (entry.defs.every((definition) => isSurnameDefinition(definition))) score -= 2

  // Main dictionary entries list more senses; variant stubs usually list one.
  score += Math.min(entry.defs.length, 14) * 0.2
  // Simplified characters often inherit their common meaning from a
  // traditional form (乾→干, 裡→里, 後→后, 臺→台).
  if (entry.trad !== entry.simp) score += 0.8
  return score
}

function collectDictionaryEntries(dict, simp, numbered, flat, ref) {
  const pool = []
  const seenEntries = new Set()
  const addList = (list) => {
    if (!list) return
    for (const entry of list) {
      if (seenEntries.has(entry)) continue
      seenEntries.add(entry)
      pool.push(entry)
    }
  }

  // Prefer the exact HSK reading, then the exact toned reading. Only when
  // neither exists do we fall back to the toneless form or any reading, so
  // fā (发) does not inherit the meanings of fà (髮).
  const exact = []
  if (ref) {
    for (const reference of ref.refs ?? [ref]) {
      const refNumbered =
        reference.numbered ??
        toNumberedPinyin(reference.num, { fillNeutral: true })
      const list = dict.bySimpPinyinNum.get(`${reference.simp}|${refNumbered}`)
      if (list?.length) exact.push(...list)
    }
  }
  if (numbered) {
    const list = dict.bySimpPinyinNum.get(`${simp}|${numbered}`)
    if (list?.length) exact.push(...list)
  }
  if (exact.length) {
    addList(exact)
    return pool
  }

  if (flat) addList(dict.bySimpPinyin.get(`${simp}|${flat}`))
  if (!pool.length) addList(dict.bySimp.get(simp))
  return pool
}

/**
 * Merge every dictionary entry that shares the requested reading. The most
 * common reading is ranked first and cross-reference stubs are dropped, so a
 * character like 明 shows "bright" instead of "surname Ming". Definitions from
 * lower-ranked entries (proper nouns, rarer variants) stay available for the
 * "all meanings" sheet.
 */
function resolveDefs(dict, simp, numbered, flat, ref, limit = 12) {
  const pool = collectDictionaryEntries(dict, simp, numbered, flat, ref)
  if (!pool.length) return []

  const sorted = [...pool].sort(
    (a, b) => scoreDictionaryEntry(b, ref) - scoreDictionaryEntry(a, ref),
  )
  const seen = new Set()
  const out = []

  const addDefinitions = (allowCrossReferences) => {
    for (const entry of sorted) {
      for (const raw of entry.defs) {
        const definition = cleanDefinition(raw)
        if (!definition || seen.has(definition)) continue
        if (!allowCrossReferences && isCrossReference(definition)) continue
        seen.add(definition)
        out.push(definition)
        if (out.length >= limit) return true
      }
    }
    return false
  }

  addDefinitions(false)
  // If every definition was a cross-reference (rare variant-only readings),
  // keep them rather than showing nothing.
  if (!out.length) addDefinitions(true)
  return out.slice(0, limit)
}

console.log('Parsing dictionaries…')
const en = parseCedictFile(path.join(SRC, 'cedict.txt.gz'), { gzip: true })
const vi = parseCedictFile(path.join(SRC, 'CVDICT.u8'))
console.log(`  CC-CEDICT: ${en.count} entries`)
console.log(`  CVDICT:    ${vi.count} entries`)

console.log('Parsing HSK 3.0 lists…')
const wordRows = parse(fs.readFileSync(path.join(SRC, 'hsk30.csv'), 'utf8'), {
  columns: true,
  skip_empty_lines: true,
})
const charRows = parse(fs.readFileSync(path.join(SRC, 'hsk30-chars.csv'), 'utf8'), {
  columns: true,
  skip_empty_lines: true,
})

const levelOf = (value) => (String(value).trim() === '7-9' ? 7 : Number(value) || 7)
const charLevelMap = new Map(charRows.map((row) => [row.Hanzi, levelOf(row.Level)]))

// Prefer the HSK word-list reading for single characters. It reflects the
// reading learners meet first (了 le, 地 de, 得 de, 行 xíng, ...), while
// pinyin-pro alone can pick a less common standalone reading.
const singleCharWords = new Map()
for (const row of wordRows) {
  const simp = row.Simplified.trim()
  if (simp.length !== 1) continue
  const level = levelOf(row.Level)
  const existing = singleCharWords.get(simp)
  if (!existing || level < existing.level) {
    singleCharWords.set(simp, {
      pinyin: row.Pinyin.trim(),
      level,
      trad: row.Traditional?.trim(),
      ref: parseReference(row.CEDICT),
    })
  }
}

const freqLines = fs.readFileSync(path.join(SRC, 'zh_cn_50k.txt'), 'utf8').split('\n')
const freqMap = new Map()
freqLines.forEach((line, i) => {
  const [word] = line.trim().split(/\s+/)
  if (word && !freqMap.has(word)) freqMap.set(word, i + 1)
})

console.log('Loading stroke data…')
const strokeCounts = new Map()
const availableStrokes = new Set()
for (const row of charRows) {
  const ch = row.Hanzi
  const src = path.join(STROKE_SRC, `${ch}.json`)
  if (!fs.existsSync(src)) continue
  const data = JSON.parse(fs.readFileSync(src, 'utf8'))
  const dest = path.join(STROKE_OUT, `${ch}.json`)
  fs.writeFileSync(dest, JSON.stringify(data))
  strokeCounts.set(ch, data.medians.length)
  availableStrokes.add(ch)
}

// Include any Han characters that appear in HSK words but are not in the 3,000-char list.
for (const row of wordRows) {
  for (const ch of row.Simplified) {
    if (!isHan(ch) || availableStrokes.has(ch)) continue
    const src = path.join(STROKE_SRC, `${ch}.json`)
    if (!fs.existsSync(src)) continue
    const data = JSON.parse(fs.readFileSync(src, 'utf8'))
    fs.writeFileSync(path.join(STROKE_OUT, `${ch}.json`), JSON.stringify(data))
    strokeCounts.set(ch, data.medians.length)
    availableStrokes.add(ch)
  }
}
console.log(`  ${availableStrokes.size} characters with stroke data`)

function ensureStroke(ch) {
  if (strokeCounts.has(ch)) return strokeCounts.get(ch)
  const src = path.join(STROKE_SRC, `${ch}.json`)
  if (!fs.existsSync(src)) return null
  const data = JSON.parse(fs.readFileSync(src, 'utf8'))
  fs.writeFileSync(path.join(STROKE_OUT, `${ch}.json`), JSON.stringify(data))
  strokeCounts.set(ch, data.medians.length)
  availableStrokes.add(ch)
  return data.medians.length
}

console.log('Building entries…')
const entries = []
const seen = new Set()

// Characters
for (const row of charRows) {
  const ch = row.Hanzi
  if (!isHan(ch)) continue
  const wordForm = singleCharWords.get(ch)
  const display = wordForm?.pinyin || displayPinyin(ch)
  const flat = toFlat(wordForm?.pinyin ?? pinyin(ch, { toneType: 'none' }))
  const numbered = toNumberedPinyin(display, { fillNeutral: true })
  const id = `c:${ch}`
  if (seen.has(id)) continue
  seen.add(id)
  const enDefs = resolveDefs(en, ch, numbered, flat, wordForm?.ref ?? null)
  const viDefs = resolveDefs(vi, ch, numbered, flat, wordForm?.ref ?? null)
  entries.push({
    id,
    type: 'char',
    simp: ch,
    trad: pickTrad(wordForm?.trad ?? row.Traditional, ch),
    pinyin: display,
    pinyinFlat: flat,
    pinyinNumbered: numbered,
    initials: toInitials(ch),
    en: enDefs,
    vi: viDefs,
    hsk: levelOf(row.Level),
    freq: freqMap.get(ch) ?? 50000 + entries.length,
    strokes: strokeCounts.get(ch) ?? 0,
  })
}

// Words, deduplicated by simplified + pinyin
const wordGroups = new Map()
for (const row of wordRows) {
  const simp = row.Simplified.trim()
  if (!simp) continue
  const py = row.Pinyin.trim()
  // Keep tone distinctions: 得 dé and 得 de are different words.
  const key = `${simp}|${py.replace(/\s+/g, '')}`
  const group = wordGroups.get(key)
  if (group) {
    group.level = Math.min(group.level, levelOf(row.Level))
    if (row.POS) group.pos.add(row.POS)
    if (row.Traditional) group.trad = group.trad || row.Traditional
    if (row.CEDICT) group.ref = group.ref || parseReference(row.CEDICT)
  } else {
    wordGroups.set(key, {
      simp,
      trad: row.Traditional || simp,
      pinyin: py,
      level: levelOf(row.Level),
      pos: new Set(row.POS ? [row.POS] : []),
      ref: parseReference(row.CEDICT),
    })
  }
}

const charEntryKeys = new Set(entries.map((entry) => `${entry.simp}|${entry.pinyin}`))

for (const group of wordGroups.values()) {
  const { simp, pinyin: py } = group
  const flat = toFlat(py)
  const numbered = toNumberedPinyin(py, { fillNeutral: true })
  // A one-character word that duplicates the character entry adds no value.
  // Alternate readings (e.g. 行 háng) are kept.
  if (simp.length === 1 && charEntryKeys.has(`${simp}|${py}`)) continue
  const id = `w:${simp}:${py.replace(/\s+/g, '')}`
  if (seen.has(id)) continue
  seen.add(id)
  const enDefs = resolveDefs(en, simp, numbered, flat, group.ref)
  const viDefs = resolveDefs(vi, simp, numbered, flat, group.ref)
  const chars = [...simp].filter(isHan)
  const strokeTotal = chars.reduce((sum, ch) => sum + (strokeCounts.get(ch) ?? 0), 0)
  entries.push({
    id,
    type: 'word',
    simp,
    trad: pickTrad(group.trad, simp),
    pinyin: py,
    pinyinFlat: flat,
    pinyinNumbered: numbered,
    initials: toInitials(simp),
    en: enDefs,
    vi: viDefs,
    hsk: group.level,
    freq: freqMap.get(simp) ?? 50000 + entries.length,
    strokes: strokeTotal,
    pos: [...group.pos].join('/'),
  })
}

// Add common words outside HSK 3.0 (top 5,000 frequency list). This catches
// everyday phrases like 你好 that the official word list treats as phrases.
const existingSimp = new Set(entries.map((e) => e.simp))
let commonAdded = 0
for (const [word, rank] of freqMap) {
  if (rank > 5000 || commonAdded >= 2500) break
  if (word.length < 2 || word.length > 4) continue
  const chars = [...word]
  if (!chars.every(isHan)) continue
  if (existingSimp.has(word)) continue
  const py = displayPinyin(word)
  const flat = toFlat(py)
  const numbered = toNumberedPinyin(py, { fillNeutral: true })
  const enDefs = resolveDefs(en, word, numbered, flat, null)
  if (!enDefs.length) continue
  const viDefs = resolveDefs(vi, word, numbered, flat, null)
  const strokeCountsForWord = chars.map(ensureStroke)
  if (strokeCountsForWord.some((n) => !n)) continue
  const id = `w:${word}:${flat}`
  if (seen.has(id)) continue
  seen.add(id)
  const charLevels = chars.map((ch) => charLevelMap.get(ch)).filter(Boolean)
  const inferredLevel = charLevels.length === chars.length ? Math.min(...charLevels) : 0
  entries.push({
    id,
    type: 'word',
    simp: word,
    trad: pickTrad(en.bySimp.get(word)?.[0]?.trad ?? word, word),
    pinyin: py,
    pinyinFlat: flat,
    pinyinNumbered: numbered,
    initials: toInitials(word),
    en: enDefs,
    vi: viDefs,
    hsk: inferredLevel,
    freq: rank,
    strokes: strokeCountsForWord.reduce((sum, n) => sum + n, 0),
    pos: '',
  })
  existingSimp.add(word)
  commonAdded++
}
console.log(`  + ${commonAdded} common non-HSK words`)

// Resolve rare traditional variants inside words to the drawable character
// form we already chose for the single-character entry. For example 哗然 is
// listed as 譁然, but the character entry uses 嘩 (which has stroke data).
const charTradMap = new Map()
for (const entry of entries) {
  if (entry.type === 'char' && entry.trad && entry.trad !== entry.simp) {
    charTradMap.set(entry.simp, entry.trad)
  }
}

for (const entry of entries) {
  if (entry.type !== 'word') continue
  const simpChars = [...entry.simp]
  const tradChars = [...entry.trad]
  if (simpChars.length !== tradChars.length) continue
  entry.trad = tradChars
    .map((tradChar, index) => {
      if (hasStrokeForChar(tradChar)) return tradChar
      const mapped = charTradMap.get(simpChars[index])
      return mapped && hasStrokeForChar(mapped) ? mapped : tradChar
    })
    .join('')
}

// Traditional forms are often more complex than their simplified counterparts,
// so stroke totals are counted separately. This pass also copies stroke data
// for every traditional character the dictionary can display.
for (const entry of entries) {
  const tradChars = [...entry.trad].filter(isHan)
  const counts = tradChars.map(ensureStroke)
  entry.tradStrokes =
    counts.length > 0 && counts.every((count) => count)
      ? counts.reduce((sum, count) => sum + count, 0)
      : entry.strokes
}

const hskOrder = (hsk) => (hsk === 0 ? 99 : hsk)
entries.sort((a, b) => {
  if (hskOrder(a.hsk) !== hskOrder(b.hsk)) return hskOrder(a.hsk) - hskOrder(b.hsk)
  if (a.freq !== b.freq) return a.freq - b.freq
  return a.simp.length - b.simp.length
})

const payload = {
  version: 4,
  generatedAt: new Date().toISOString(),
  sources: {
    dictionaryEn: 'CC-CEDICT (CC BY-SA 4.0)',
    dictionaryVi: 'CVDICT (CC BY-SA 4.0)',
    hsk: 'HSK 3.0 (2021), via ivankra/hsk30, derived from elkmovie/hsk30 and shawkynasr/HSK-official-Query-System (MIT)',
    frequency: 'FrequencyWords zh_cn_50k (CC BY-SA 4.0, OpenSubtitles 2018)',
    strokes: 'Make Me a Hanzi / hanzi-writer-data (Arphic Public License)',
  },
  entries,
}

fs.writeFileSync(path.join(OUT, 'entries.json'), JSON.stringify(payload))
fs.writeFileSync(path.join(OUT, 'stroke-available.json'), JSON.stringify([...availableStrokes].sort()))

// Copy the Arphic license alongside the data, as required by the license.
const arphic = path.join(STROKE_SRC, 'ARPHICPL.TXT')
if (fs.existsSync(arphic)) {
  fs.copyFileSync(arphic, path.join(ROOT, 'public', 'licenses', 'ARPHICPL.TXT'))
}

const sourceFiles = [
  ['cedict.txt.gz', 'https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz'],
  ['CVDICT.u8', 'https://github.com/ph0ngp/CVDICT'],
  ['hsk30.csv', 'https://github.com/ivankra/hsk30'],
  ['hsk30-chars.csv', 'https://github.com/ivankra/hsk30'],
  ['zh_cn_50k.txt', 'https://github.com/hermitdave/FrequencyWords'],
]
const manifest = sourceFiles.map(([file, url]) => {
  const buf = fs.readFileSync(path.join(SRC, file))
  return {
    file,
    url,
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    bytes: buf.length,
  }
})
fs.writeFileSync(path.join(SRC, 'SOURCE.json'), JSON.stringify(manifest, null, 2))
fs.writeFileSync(path.join(OUT, 'SOURCE.json'), JSON.stringify(manifest, null, 2))

const size = fs.statSync(path.join(OUT, 'entries.json')).size
const chars = entries.filter((e) => e.type === 'char').length
const words = entries.filter((e) => e.type === 'word').length
console.log(`  ${entries.length} entries (${chars} chars, ${words} words)`)
console.log(`  entries.json: ${(size / 1024 / 1024).toFixed(2)} MB`)
console.log(`  missing EN: ${entries.filter((e) => !e.en.length).length}`)
console.log(`  missing VI: ${entries.filter((e) => !e.vi.length).length}`)
console.log('Done.')
