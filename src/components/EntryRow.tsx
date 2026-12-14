import { ChevronRight } from 'lucide-react'
import { clsx } from 'clsx'
import { useTranslation } from 'react-i18next'
import { entryStrokes, entryText } from '../lib/script'
import { useSettings } from '../store/settings'
import type { Entry } from '../types'
import { Badge } from './ui'
import { CollectionButton } from './CollectionButton'
import { FavoriteButton } from './FavoriteButton'

function hskTone(hsk: number) {
  if (hsk === 0) return 'neutral' as const
  if (hsk <= 2) return 'sage' as const
  if (hsk <= 4) return 'butter' as const
  if (hsk <= 6) return 'lavender' as const
  return 'accent' as const
}

export function EntryRow({
  entry,
  onPractice,
  highlighted = false,
  preserveFocus = false,
}: {
  entry: Entry
  onPractice: (entry: Entry) => void
  highlighted?: boolean
  preserveFocus?: boolean
}) {
  const { t } = useTranslation()
  const language = useSettings((state) => state.language)
  const script = useSettings((state) => state.script)
  const primary = language === 'vi' ? entry.vi[0] : entry.en[0]
  const fallback = language === 'vi' ? entry.en[0] : entry.vi[0]
  const meaning = primary ?? fallback
  const usedFallback = !primary && Boolean(fallback)
  const display = entryText(entry, script)
  const strokes = entryStrokes(entry, script)

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onPractice(entry)}
      onMouseDown={
        preserveFocus ? (event) => event.preventDefault() : undefined
      }
      onPointerDown={
        preserveFocus ? (event) => event.preventDefault() : undefined
      }
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onPractice(entry)
        }
      }}
      aria-current={highlighted ? 'true' : undefined}
      className={clsx(
        'group flex w-full cursor-pointer items-center gap-3 px-2.5 py-2.5 text-left transition active:scale-[0.995]',
        highlighted ? 'rounded-xl bg-accent-soft/50' : 'hover:bg-surface-2/60',
      )}
    >
      <span className="hanzi grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-accent-soft/70 text-2xl font-medium text-ink">
        {display}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="hanzi truncate text-base font-semibold text-ink">
            {display}
          </span>
          <span className="truncate text-[13px] font-medium text-accent">{entry.pinyin}</span>
        </span>
        <span className="mt-0.5 line-clamp-2 text-[13px] leading-relaxed text-muted">
          {meaning ?? t('common.noDefinition')}
          {usedFallback ? (
            <span className="ml-1 text-[10px] font-bold uppercase text-muted/60">
              {language === 'vi' ? 'EN' : 'VI'}
            </span>
          ) : null}
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-1.5">
          <Badge tone={hskTone(entry.hsk)}>
            {entry.hsk === 0 ? t('common.common') : `HSK ${entry.hsk}`}
          </Badge>
          {strokes > 0 ? (
            <span className="text-[11px] font-medium text-muted">
              {strokes} {t('common.strokes', { count: strokes })}
            </span>
          ) : null}
        </span>
      </span>
      <FavoriteButton
        type={entry.type}
        text={entry.simp}
        pinyin={entry.pinyin}
        meaning={meaning}
        size="sm"
      />
      <CollectionButton
        type={entry.type}
        text={entry.simp}
        pinyin={entry.pinyin}
        meaning={meaning}
        size="sm"
      />
      <ChevronRight className="h-4 w-4 shrink-0 text-muted/50 transition group-hover:translate-x-0.5 group-hover:text-muted" />
    </div>
  )
}
