import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Lightbulb,
  PenLine,
  Play,
  RotateCcw,
  Settings2,
  Undo2,
} from 'lucide-react'
import { pinyin } from 'pinyin-pro'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CharacterStrip } from '../components/CharacterStrip'
import { FavoriteButton } from '../components/FavoriteButton'
import { CollectionButton } from '../components/CollectionButton'
import { PracticeCanvas } from '../components/PracticeCanvas'
import { StrokeOrderPlayer } from '../components/StrokeOrderPlayer'
import {
  Badge,
  Button,
  Card,
  EmptyState,
  IconButton,
  Segmented,
  Sheet,
  Toggle,
} from '../components/ui'
import { loadEntries } from '../lib/data'
import { findEntry, practiceCharacters } from '../lib/search'
import { toScript } from '../lib/script'
import { getReferenceStrokes, loadStrokeData, matchStroke } from '../lib/strokes'
import { useSettings } from '../store/settings'
import type {
  Entry,
  GhostMode,
  GridStyle,
  Point,
  Script,
  StrokeData,
} from '../types'

function firstMeaning(entry: Entry | undefined, language: 'en' | 'vi') {
  if (!entry) return undefined
  const primary = language === 'vi' ? entry.vi[0] : entry.en[0]
  const fallback = language === 'vi' ? entry.en[0] : entry.vi[0]
  return primary ?? fallback
}

function allMeanings(entry: Entry | undefined, language: 'en' | 'vi') {
  if (!entry) return []
  const primary = language === 'vi' ? entry.vi : entry.en
  const fallback = language === 'vi' ? entry.en : entry.vi
  return primary.length ? primary : fallback
}

export function Practice() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const text = searchParams.get('text') ?? ''

  const language = useSettings((state) => state.language)
  const script = useSettings((state) => state.script)
  const setScript = useSettings((state) => state.setScript)
  const ghost = useSettings((state) => state.ghost)
  const setGhost = useSettings((state) => state.setGhost)
  const grid = useSettings((state) => state.grid)
  const setGrid = useSettings((state) => state.setGrid)
  const blendOutline = useSettings((state) => state.blendOutline)
  const setBlendOutline = useSettings((state) => state.setBlendOutline)
  const showNumbers = useSettings((state) => state.showNumbers)
  const setShowNumbers = useSettings((state) => state.setShowNumbers)
  const hints = useSettings((state) => state.hints)
  const setHints = useSettings((state) => state.setHints)
  const autoAdvance = useSettings((state) => state.autoAdvance)
  const setAutoAdvance = useSettings((state) => state.setAutoAdvance)
  const sound = useSettings((state) => state.sound)
  const setSound = useSettings((state) => state.setSound)
  const leniency = useSettings((state) => state.leniency)
  const setLeniency = useSettings((state) => state.setLeniency)
  const hintAfter = useSettings((state) => state.hintAfter)
  const setHintAfter = useSettings((state) => state.setHintAfter)

  const [entries, setEntries] = useState<Entry[]>([])
  const [strokeData, setStrokeData] = useState<StrokeData | null>(null)
  const [strokeLoading, setStrokeLoading] = useState(true)
  const [acceptedStrokes, setAcceptedStrokes] = useState<Point[][]>([])
  const [completed, setCompleted] = useState<Set<number>>(new Set())
  const [mistakes, setMistakes] = useState(0)
  const [currentMistakes, setCurrentMistakes] = useState(0)
  const [hintRequested, setHintRequested] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [watchOpen, setWatchOpen] = useState(false)
  const [meaningsTarget, setMeaningsTarget] = useState<'char' | 'text' | null>(
    null,
  )
  const [successFlashKey, setSuccessFlashKey] = useState(0)
  const acceptedRef = useRef<Point[][]>([])

  const displayText = useMemo(() => toScript(text, script, entries), [entries, script, text])
  const canonicalText = useMemo(
    () => toScript(displayText, 'simplified', entries),
    [displayText, entries],
  )
  const characters = useMemo(() => practiceCharacters(displayText), [displayText])
  const requestedIndex = Number(searchParams.get('i') ?? '0')
  const charIndex = Math.max(
    0,
    Math.min(
      Number.isFinite(requestedIndex) ? requestedIndex : 0,
      Math.max(characters.length - 1, 0),
    ),
  )
  const currentChar = characters[charIndex]

  useEffect(() => {
    loadEntries()
      .then((data) => setEntries(data.entries))
      .catch(() => setEntries([]))
  }, [])

  useEffect(() => {
    let cancelled = false
    if (!currentChar) return
    setStrokeLoading(true)
    setStrokeData(null)
    loadStrokeData(currentChar)
      .then((data) => {
        if (!cancelled) {
          setStrokeData(data)
          setStrokeLoading(false)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setStrokeData(null)
          setStrokeLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [currentChar])

  const referenceStrokes = useMemo(
    () => (strokeData ? getReferenceStrokes(strokeData) : []),
    [strokeData],
  )

  const triggerSuccessFlash = useCallback(() => {
    setSuccessFlashKey((key) => key + 1)
  }, [])

  const resetStrokes = useCallback(() => {
    acceptedRef.current = []
    setAcceptedStrokes([])
    setCurrentMistakes(0)
    setHintRequested(false)
  }, [])

  useEffect(() => {
    resetStrokes()
    setMistakes(0)
  }, [currentChar, resetStrokes])

  useEffect(() => {
    setCompleted(new Set())
    setMistakes(0)
  }, [displayText])

  const goToIndex = useCallback(
    (next: number) => {
      if (next < 0 || next >= characters.length) return
      navigate(`/practice?text=${encodeURIComponent(text)}&i=${next}`, {
        replace: true,
      })
    },
    [characters.length, navigate, text],
  )

  const markCompleted = useCallback(
    (index: number) => {
      setCompleted((current) => {
        const next = new Set(current)
        next.add(index)
        return next
      })
      if (autoAdvance && index < characters.length - 1) {
        window.setTimeout(() => goToIndex(index + 1), 1000)
      }
    },
    [autoAdvance, characters.length, goToIndex],
  )

  const handleStroke = useCallback(
    (stroke: Point[]) => {
      const strokeIndex = acceptedRef.current.length
      const reference = referenceStrokes[strokeIndex]
      if (!reference) return false

      const result = matchStroke(stroke, reference, {
        guide: ghost !== 'off',
        size: 1024,
        padding: 0,
        leniency,
        acceptedUser: acceptedRef.current,
        acceptedReference: referenceStrokes.slice(0, strokeIndex),
      })

      if (result.ok) {
        acceptedRef.current = [...acceptedRef.current, stroke]
        setAcceptedStrokes(acceptedRef.current)
        setCurrentMistakes(0)
        setHintRequested(false)
        if (sound && typeof navigator.vibrate === 'function') navigator.vibrate(8)
        if (acceptedRef.current.length === referenceStrokes.length) {
          markCompleted(charIndex)
          triggerSuccessFlash()
        }
        return true
      }

      setMistakes((value) => value + 1)
      setCurrentMistakes((value) => value + 1)
      if (sound && typeof navigator.vibrate === 'function') navigator.vibrate([18, 28, 18])
      return false
    },
    [charIndex, ghost, leniency, markCompleted, referenceStrokes, sound, triggerSuccessFlash],
  )

  const handleUndo = useCallback(() => {
    if (!acceptedRef.current.length) return
    acceptedRef.current = acceptedRef.current.slice(0, -1)
    setAcceptedStrokes(acceptedRef.current)
    setCurrentMistakes(0)
    setHintRequested(false)
    setCompleted((current) => {
      const next = new Set(current)
      next.delete(charIndex)
      return next
    })
  }, [charIndex])

  const handleRestart = useCallback(() => {
    resetStrokes()
    setMistakes(0)
    setCompleted((current) => {
      const next = new Set(current)
      next.delete(charIndex)
      return next
    })
  }, [charIndex, resetStrokes])

  const handleMarkCorrect = useCallback(() => {
    const reference = referenceStrokes[acceptedRef.current.length]
    if (!reference) return
    acceptedRef.current = [...acceptedRef.current, reference]
    setAcceptedStrokes(acceptedRef.current)
    setCurrentMistakes(0)
    setHintRequested(false)
    if (acceptedRef.current.length === referenceStrokes.length) {
      markCompleted(charIndex)
      triggerSuccessFlash()
    }
  }, [charIndex, markCompleted, referenceStrokes, triggerSuccessFlash])

  const textEntry = useMemo(() => findEntry(entries, text), [entries, text])
  const charEntry = useMemo(
    () => (currentChar ? findEntry(entries, currentChar) : undefined),
    [currentChar, entries],
  )
  const textMeaning = firstMeaning(textEntry, language)
  const charMeaning = firstMeaning(charEntry, language)
  const meaningEntry = meaningsTarget === 'text' ? textEntry : charEntry
  const meaningDisplay =
    (meaningsTarget === 'text' ? displayText : currentChar) ?? ''
  const meaningList = allMeanings(meaningEntry, language)

  const favoriteType =
    textEntry?.type === 'word' ? 'word' : characters.length > 1 ? 'sentence' : 'char'
  const favoriteText = textEntry?.simp ?? canonicalText
  const favoritePinyin = textEntry?.pinyin ?? pinyin(displayText, { toneType: 'symbol' })

  const isComplete =
    referenceStrokes.length > 0 && acceptedStrokes.length >= referenceStrokes.length
  const showHint = hintRequested || (hints && currentMistakes >= hintAfter)
  const hintIndex = acceptedStrokes.length

  if (!characters.length) {
    return (
      <div className="animate-fade-up space-y-4">
        <IconButton label={t('common.back')} onClick={() => navigate(-1)}>
          <ArrowLeft className="h-5 w-5" />
        </IconButton>
        <EmptyState
          title={t('search.empty')}
          description={t('search.emptyHint')}
          icon={<PenLine className="h-6 w-6" />}
          action={
            <Button variant="soft" onClick={() => navigate('/')}>
              {t('errors.goHome')}
            </Button>
          }
        />
      </div>
    )
  }

  return (
    <div className="animate-fade-up space-y-3.5">
      <div className="flex items-center gap-1.5">
        <IconButton label={t('common.back')} onClick={() => navigate(-1)}>
          <ArrowLeft className="h-5 w-5" />
        </IconButton>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-muted">
            {t('practice.progress', {
              current: charIndex + 1,
              total: characters.length,
            })}
          </p>
          <h1 className="hanzi truncate text-xl font-bold leading-tight text-ink">
            {displayText}
          </h1>
        </div>
        <FavoriteButton
          type={favoriteType}
          text={favoriteText}
          pinyin={favoritePinyin}
          meaning={textMeaning}
        />
        <CollectionButton
          type={favoriteType}
          text={favoriteText}
          pinyin={favoritePinyin}
          meaning={textMeaning}
        />
        <IconButton label={t('practice.settings')} onClick={() => setSettingsOpen(true)}>
          <Settings2 className="h-5 w-5" />
        </IconButton>
      </div>

      <CharacterStrip
        characters={characters}
        currentIndex={charIndex}
        completed={completed}
        onSelect={goToIndex}
      />

      <div className="flex items-center justify-between gap-2">
        <Segmented
          value={ghost}
          onChange={(value: GhostMode) => setGhost(value)}
          options={[
            { value: 'full', label: t('practice.ghostFull') },
            { value: 'next', label: t('practice.ghostNext') },
            { value: 'off', label: t('practice.ghostOff') },
          ]}
        />
        <div className="text-right">
          <p className="text-xs font-semibold text-ink">
            {t('practice.stroke')} {Math.min(hintIndex + 1, referenceStrokes.length || 1)}
            <span className="text-muted"> / {referenceStrokes.length || '…'}</span>
          </p>
          <p className="text-xs text-muted">
            {t('common.mistakes')}: {mistakes}
          </p>
        </div>
      </div>

      <div className="relative">
        {strokeLoading ? (
          <div className="mx-auto aspect-square w-full max-w-[min(86vw,380px)] animate-pulse-soft rounded-3xl border border-line bg-surface-2/60" />
        ) : strokeData ? (
          <PracticeCanvas
            data={strokeData}
            ghost={ghost}
            grid={grid}
            blendOutline={blendOutline}
            successFlashKey={successFlashKey}
            showNumbers={showNumbers}
            acceptedStrokes={acceptedStrokes}
            hintVisible={showHint && !isComplete}
            hintIndex={hintIndex}
            onStroke={handleStroke}
            disabled={isComplete}
          />
        ) : (
          <EmptyState
            title={t('practice.noStrokeData')}
            description={t('practice.noStrokeDataHint')}
            icon={<PenLine className="h-6 w-6" />}
          />
        )}

      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <IconButton
            label={t('common.hint')}
            onClick={() => setHintRequested(true)}
            disabled={isComplete || !strokeData}
            className="bg-accent-soft text-ink hover:bg-accent-soft hover:brightness-105 disabled:opacity-45"
          >
            <Lightbulb className="h-4 w-4" />
          </IconButton>
          <IconButton
            label={t('common.undo')}
            onClick={handleUndo}
            disabled={!acceptedStrokes.length}
            className="disabled:opacity-45"
          >
            <Undo2 className="h-4 w-4" />
          </IconButton>
          <IconButton
            label={t('common.restart')}
            onClick={handleRestart}
            className="disabled:opacity-45"
          >
            <RotateCcw className="h-4 w-4" />
          </IconButton>
        </div>
        <div className="flex items-center gap-1">
          {currentMistakes >= 4 && !isComplete ? (
            <Button variant="outline" size="sm" onClick={handleMarkCorrect}>
              {t('practice.markCorrect')}
            </Button>
          ) : null}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setWatchOpen(true)}
            disabled={!strokeData}
          >
            <Play className="h-4 w-4" />
            {t('common.watch')}
          </Button>
        </div>
      </div>

      <Card className="p-3.5">
        <div className="flex items-start gap-3">
          <div className="hanzi grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-accent-soft text-3xl font-medium text-ink">
            {currentChar}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="text-lg font-semibold text-ink">{currentChar}</span>
              <span className="text-base font-semibold text-accent">
                {charEntry?.pinyin ?? pinyin(currentChar ?? '', { toneType: 'symbol' })}
              </span>
              <Badge tone={charEntry?.hsk === 0 ? 'neutral' : 'sage'}>
                {charEntry?.hsk === 0
                  ? t('common.common')
                  : charEntry?.hsk
                    ? `HSK ${charEntry.hsk}`
                    : t('common.noDefinition')}
              </Badge>
            </div>
            <button
              type="button"
              onClick={() => setMeaningsTarget('char')}
              title={t('practice.allMeanings')}
              className="mt-1 flex w-full items-start gap-2 text-left text-sm leading-relaxed text-muted transition hover:text-ink"
            >
              <span className="min-w-0 flex-1">
                {charMeaning ?? t('common.noDefinition')}
              </span>
              <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted/60" />
            </button>
            <p className="mt-1 text-xs font-medium text-muted">
              {referenceStrokes.length}{' '}
              {t('common.strokes', { count: referenceStrokes.length })}
            </p>
          </div>
        </div>
        {displayText.length > 1 ? (
          <div className="mt-3 border-t border-line/60 pt-2.5">
            <p className="hanzi text-base font-medium text-ink">{displayText}</p>
            <p className="mt-0.5 text-sm text-accent">{favoritePinyin}</p>
            {textMeaning ? (
              <button
                type="button"
                onClick={() => setMeaningsTarget('text')}
                title={t('practice.allMeanings')}
                className="mt-0.5 flex w-full items-start gap-2 text-left text-sm leading-relaxed text-muted transition hover:text-ink"
              >
                <span className="min-w-0 flex-1">{textMeaning}</span>
                <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted/60" />
              </button>
            ) : null}
          </div>
        ) : null}
      </Card>

      <div className="flex items-center justify-between gap-2 px-1">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => goToIndex(charIndex - 1)}
          disabled={charIndex <= 0}
        >
          <ChevronLeft className="h-4 w-4" />
          {t('common.previous')}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => goToIndex(charIndex + 1)}
          disabled={charIndex >= characters.length - 1}
        >
          {t('common.next')}
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>

      <Sheet
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        title={t('practice.settings')}
      >
        <div className="space-y-5">
          <div>
            <p className="mb-2 text-xs font-semibold text-muted">{t('practice.ghost')}</p>
            <Segmented
              className="w-full"
              value={ghost}
              onChange={(value: GhostMode) => setGhost(value)}
              options={[
                { value: 'full', label: t('practice.ghostFull') },
                { value: 'next', label: t('practice.ghostNext') },
                { value: 'off', label: t('practice.ghostOff') },
              ]}
            />
            <p className="mt-2 text-sm leading-relaxed text-muted">
              {ghost === 'full'
                ? t('practice.ghostFullHint')
                : ghost === 'next'
                  ? t('practice.ghostNextHint')
                  : t('practice.ghostOffHint')}
            </p>
          </div>

          <div>
            <p className="mb-2 text-xs font-semibold text-muted">{t('settings.script')}</p>
            <Segmented
              className="w-full"
              value={script}
              onChange={(value: Script) => setScript(value)}
              options={[
                { value: 'simplified', label: t('settings.scriptSimplified') },
                { value: 'traditional', label: t('settings.scriptTraditional') },
              ]}
            />
          </div>

          <div>
            <p className="mb-2 text-xs font-semibold text-muted">{t('practice.grid')}</p>
            <Segmented
              className="w-full"
              value={grid}
              onChange={(value: GridStyle) => setGrid(value)}
              options={[
                { value: 'rice', label: t('practice.gridRice') },
                { value: 'field', label: t('practice.gridField') },
                { value: 'none', label: t('practice.gridNone') },
              ]}
            />
          </div>

          <div>
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-muted">{t('practice.leniency')}</p>
              <span className="text-xs font-semibold text-ink">{leniency.toFixed(1)}</span>
            </div>
            <input
              type="range"
              min={0.6}
              max={2}
              step={0.1}
              value={leniency}
              onChange={(event) => setLeniency(Number(event.target.value))}
              className="mt-2 w-full"
              style={{ accentColor: 'var(--accent)' }}
            />
            <div className="flex justify-between text-xs text-muted">
              <span>Strict</span>
              <span>Lenient</span>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-muted">{t('practice.hintAfter')}</p>
              <span className="text-xs font-semibold text-ink">{hintAfter}</span>
            </div>
            <input
              type="range"
              min={0}
              max={5}
              step={1}
              value={hintAfter}
              onChange={(event) => setHintAfter(Number(event.target.value))}
              className="mt-2 w-full"
              style={{ accentColor: 'var(--accent)' }}
            />
          </div>

          <div className="divide-y divide-line/60">
            <Toggle
              checked={blendOutline}
              onChange={setBlendOutline}
              label={t('practice.blendOutline')}
              description={t('practice.blendOutlineHint')}
            />
            <Toggle
              checked={showNumbers}
              onChange={setShowNumbers}
              label={t('practice.showNumbers')}
            />
            <Toggle checked={hints} onChange={setHints} label={t('practice.hints')} />
            <Toggle
              checked={autoAdvance}
              onChange={setAutoAdvance}
              label={t('practice.autoAdvance')}
            />
            <Toggle checked={sound} onChange={setSound} label={t('settings.sound')} />
          </div>
        </div>
      </Sheet>

      <Sheet
        open={watchOpen}
        onClose={() => setWatchOpen(false)}
        title={t('practice.watchOrder')}
      >
        {strokeData ? (
          <div className="space-y-3">
            <p className="text-center text-xs text-muted">{t('practice.watchHint')}</p>
            <StrokeOrderPlayer character={currentChar} data={strokeData} grid={grid} />
          </div>
        ) : null}
      </Sheet>

      <Sheet
        open={meaningsTarget !== null}
        onClose={() => setMeaningsTarget(null)}
        title={t('practice.allMeanings')}
      >
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <div
              className={`hanzi grid min-h-14 min-w-14 shrink-0 place-items-center rounded-2xl bg-accent-soft px-3 font-medium text-ink ${
                meaningDisplay.length > 1 ? 'text-2xl' : 'text-3xl'
              }`}
            >
              {meaningDisplay}
            </div>
            <div className="min-w-0">
              <p className="text-base font-semibold text-accent">
                {meaningEntry?.pinyin ??
                  pinyin(meaningDisplay, { toneType: 'symbol' })}
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                <Badge tone={meaningEntry?.hsk === 0 ? 'neutral' : 'sage'}>
                  {meaningEntry?.hsk === 0
                    ? t('common.common')
                    : meaningEntry?.hsk
                      ? `HSK ${meaningEntry.hsk}`
                      : t('common.noDefinition')}
                </Badge>
                {meaningList.length ? (
                  <span className="text-xs text-muted">
                    {t('practice.meaningsCount', { count: meaningList.length })}
                  </span>
                ) : null}
              </div>
            </div>
          </div>
          {meaningList.length ? (
            <ol className="divide-y divide-line/60 overflow-hidden rounded-2xl border border-line/70">
              {meaningList.map((meaning, index) => (
                <li key={`${index}-${meaning}`} className="flex gap-3 px-3.5 py-3">
                  <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-accent-soft text-[11px] font-bold text-accent">
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1 text-sm leading-relaxed text-ink">
                    {meaning}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-sm leading-relaxed text-muted">
              {t('common.noDefinition')}
            </p>
          )}
        </div>
      </Sheet>
    </div>
  )
}
