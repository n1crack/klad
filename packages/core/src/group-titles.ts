import {
  GROUP_CHIP_INSET,
  GROUP_CHIP_PAD,
  GROUP_TITLE,
  groupTitleScale,
  headStyle,
  headTitle,
  type GroupHead,
  type Theme,
} from '@klad/engine'

/** One stuck title's element, and what was last written to it. */
interface Chip {
  element: HTMLElement
  /** Title, colours, font and direction it was last styled for. */
  look: string
}

export interface GroupTitleLayer {
  /**
   * Shows the titles in `stuck` — `ChartEngine.lastStuckGroupTitles`, five
   * numbers each — and hides the rest. `null` hides them all.
   */
  update(
    stuck: Float64Array | null,
    headOf: (source: number) => GroupHead | null,
    k: number,
    theme: Theme,
    rtl: boolean,
  ): void
  destroy(): void
}

const CHIP_H = GROUP_TITLE - GROUP_CHIP_INSET * 2

/**
 * The group titles stuck to the top of the view when the cards are HTML: the
 * canvas is under those cards, so a title it drew there would be hidden by
 * them — see `placeGroupTitles`. Appended after the overlay, so painted over
 * it, and never in the way of a click.
 *
 * Cost: nothing at all until a title first sticks (the layer is made then).
 * After that, per frame, one transform and one opacity write per stuck title —
 * a handful — and text and colours only when a chip shows a different group.
 */
export function createGroupTitleLayer(overlayRoot: HTMLElement): GroupTitleLayer {
  let layer: HTMLElement | null = null
  const chips: Chip[] = []
  let shown = 0

  const chipAt = (c: number): Chip => {
    let chip = chips[c]
    if (chip === undefined) {
      const element = document.createElement('div')
      element.className = 'klad-group-title'
      const s = element.style
      s.position = 'absolute'
      s.left = '0'
      s.top = '0'
      s.transformOrigin = '0 0'
      s.boxSizing = 'border-box'
      s.height = `${CHIP_H}px`
      s.padding = `0 ${GROUP_CHIP_PAD - 1}px`
      s.borderRadius = `${CHIP_H / 2}px`
      s.whiteSpace = 'nowrap'
      s.overflow = 'hidden'
      s.textOverflow = 'ellipsis'
      s.borderStyle = 'solid'
      s.borderWidth = '1px'
      layer!.appendChild(element)
      chip = { element, look: '' }
      chips[c] = chip
    }
    return chip
  }

  return {
    update(stuck, headOf, k, theme, rtl) {
      const scale = stuck === null ? 0 : groupTitleScale(k, theme.groupTitleFont)
      let count = 0
      if (scale > 0) {
        if (layer === null) {
          layer = document.createElement('div')
          layer.className = 'klad-group-titles'
          const s = layer.style
          s.position = 'absolute'
          s.inset = '0'
          s.overflow = 'hidden'
          s.pointerEvents = 'none'
          // Right after the cards: over them, under the minimap and the rest.
          overlayRoot.after(layer)
        }
        for (let o = 0; o < stuck!.length; o += 5) {
          const head = headOf(stuck![o]!)
          if (head === null) continue
          const style = headStyle(head)
          const title = headTitle(head)
          const fill = style?.fill ?? theme.groupFill
          const stroke = style?.stroke ?? theme.groupStroke
          const colour = style?.titleColor ?? theme.groupTitle
          if (colour === 'transparent') continue
          const chip = chipAt(count++)
          const s = chip.element.style
          const look = `${title}\n${fill}\n${stroke}\n${colour}\n${theme.surface}\n${theme.groupTitleFont}`
          if (chip.look !== look) {
            chip.look = look
            chip.element.textContent = title
            s.font = theme.groupTitleFont
            s.lineHeight = `${CHIP_H - 2}px`
            s.color = colour
            s.backgroundColor = theme.surface
            s.backgroundImage = fill === 'transparent' ? '' : `linear-gradient(${fill}, ${fill})`
            s.borderColor = stroke
          }
          const x0 = stuck![o + 1]!
          const x1 = stuck![o + 2]!
          const cy = stuck![o + 3]!
          const alpha = stuck![o + 4]!
          s.maxWidth = `${(x1 - x0) / scale + GROUP_CHIP_PAD * 2}px`
          const y = cy - (CHIP_H / 2) * scale
          s.transform = rtl
            ? `translate(${x1 + GROUP_CHIP_PAD * scale}px, ${y}px) scale(${scale}) translateX(-100%)`
            : `translate(${x0 - GROUP_CHIP_PAD * scale}px, ${y}px) scale(${scale})`
          s.opacity = alpha < 1 ? String(alpha) : ''
          s.display = ''
        }
      }
      for (let c = count; c < shown; c++) chips[c]!.element.style.display = 'none'
      shown = count
    },
    destroy() {
      layer?.remove()
      layer = null
      chips.length = 0
      shown = 0
    },
  }
}
