const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

const debounce = (f, wait, immediate) => {
    let timeout
    let lastArgs
    const later = () => {
        timeout = null
        if (!immediate) {
            const args = lastArgs
            lastArgs = undefined
            f(...args)
        }
    }
    const debounced = (...args) => {
        lastArgs = args
        const callNow = immediate && !timeout
        if (timeout) clearTimeout(timeout)
        timeout = setTimeout(later, wait)
        if (callNow) {
            lastArgs = undefined
            f(...args)
        }
    }
    debounced.cancel = () => {
        if (timeout) clearTimeout(timeout)
        timeout = null
        lastArgs = undefined
    }
    debounced.flush = () => {
        if (!timeout) return
        clearTimeout(timeout)
        timeout = null
        const args = lastArgs
        lastArgs = undefined
        f(...args)
    }
    return debounced
}

const lerp = (min, max, x) => x * (max - min) + min
const easeOutQuad = x => 1 - (1 - x) * (1 - x)
const animate = (a, b, duration, ease, render) => new Promise(resolve => {
    let start
    const step = now => {
        if (document.hidden) {
            render(lerp(a, b, 1))
            return resolve()
        }
        start ??= now
        const fraction = Math.min(1, (now - start) / duration)
        render(lerp(a, b, ease(fraction)))
        if (fraction < 1) requestAnimationFrame(step)
        else resolve()
    }
    if (document.hidden) {
        render(lerp(a, b, 1))
        return resolve()
    }
    requestAnimationFrame(step)
})

const uncollapse = range => {
    if (!range || typeof range !== 'object' || !range.collapsed || !range.endContainer) return range
    const { endOffset, endContainer } = range
    if (endContainer.nodeType === 1) {
        const node = endContainer.childNodes[endOffset]
        if (node?.nodeType === 1) return node
        if ((node?.nodeType === 3 || node?.nodeType === 4) && node.length > 0) {
            const r = range.cloneRange()
            r.selectNodeContents(node)
            return r
        }
        return endContainer
    }
    if (endContainer.nodeType === 3 || endContainer.nodeType === 4) {
        const r = range.cloneRange()
        if (endOffset < endContainer.length) {
            r.setEnd(endContainer, endOffset + 1)
            return r
        }
        if (endOffset > 0) {
            r.setStart(endContainer, endOffset - 1)
            return r
        }
        return endContainer.parentNode
    }
    return range
}

const makeRange = (doc, node, start, end = start) => {
    const range = doc.createRange()
    range.setStart(node, start)
    range.setEnd(node, end)
    return range
}

const bisectNode = (doc, node, cb, start = 0, end = node.nodeValue.length) => {
    if (end - start === 1) {
        const result = cb(makeRange(doc, node, start), makeRange(doc, node, end))
        return result < 0 ? start : end
    }
    const mid = Math.floor(start + (end - start) / 2)
    const result = cb(makeRange(doc, node, start, mid), makeRange(doc, node, mid, end))
    return result < 0 ? bisectNode(doc, node, cb, start, mid)
        : result > 0 ? bisectNode(doc, node, cb, mid, end) : mid
}

const { SHOW_ELEMENT, SHOW_TEXT, SHOW_CDATA_SECTION,
    FILTER_ACCEPT, FILTER_REJECT, FILTER_SKIP } = NodeFilter

const filter = SHOW_ELEMENT | SHOW_TEXT | SHOW_CDATA_SECTION

const getBoundingClientRect = target => {
    let top = Infinity, right = -Infinity, left = Infinity, bottom = -Infinity
    for (const rect of target.getClientRects()) {
        left = Math.min(left, rect.left)
        top = Math.min(top, rect.top)
        right = Math.max(right, rect.right)
        bottom = Math.max(bottom, rect.bottom)
    }
    return new DOMRect(left, top, right - left, bottom - top)
}

const getVisibleRange = (doc, start, end, mapRect) => {

    const acceptNode = node => {
        const name = node.localName?.toLowerCase()

        if (name === 'script' || name === 'style') return FILTER_REJECT
        if (node.nodeType === 1) {
            const { left, right } = mapRect(node.getBoundingClientRect())

            if (right < start || left > end) return FILTER_REJECT

            if (left >= start && right <= end) return FILTER_ACCEPT

        } else {

            if (!node.nodeValue?.trim()) return FILTER_SKIP

            const range = doc.createRange()
            range.selectNodeContents(node)
            const { left, right } = mapRect(range.getBoundingClientRect())

            if (right >= start && left <= end) return FILTER_ACCEPT
        }
        return FILTER_SKIP
    }
    const walker = doc.createTreeWalker(doc.body, filter, { acceptNode })
    const nodes = []
    for (let node = walker.nextNode(); node; node = walker.nextNode())
        nodes.push(node)

    const from = nodes[0] ?? doc.body
    const to = nodes[nodes.length - 1] ?? from

    const startOffset = from.nodeType === 1 ? 0
        : bisectNode(doc, from, (a, b) => {
            const p = mapRect(getBoundingClientRect(a))
            const q = mapRect(getBoundingClientRect(b))
            if (p.right < start && q.left > start) return 0
            return q.left > start ? -1 : 1
        })
    const endOffset = to.nodeType === 1 ? 0
        : bisectNode(doc, to, (a, b) => {
            const p = mapRect(getBoundingClientRect(a))
            const q = mapRect(getBoundingClientRect(b))
            if (p.right < end && q.left > end) return 0
            return q.left > end ? -1 : 1
        })

    const range = doc.createRange()
    range.setStart(from, startOffset)
    range.setEnd(to, endOffset)
    return range
}

const selectionIsBackward = sel => {
    const range = document.createRange()
    range.setStart(sel.anchorNode, sel.anchorOffset)
    range.setEnd(sel.focusNode, sel.focusOffset)
    return range.collapsed
}

const setSelectionTo = (target, collapse) => {
    if (!target) return
    let range
    if (target.startContainer) range = target.cloneRange()
    else if (target.nodeType) {
        range = document.createRange()
        range.selectNode(target)
    }
    if (range) {
        const sel = range.startContainer?.ownerDocument?.defaultView?.getSelection?.()
        if (sel) {
            sel.removeAllRanges()
            if (collapse === -1) range.collapse(true)
            else if (collapse === 1) range.collapse()
            sel.addRange(range)
        }
    }
}

const getDirection = doc => {
    const { defaultView } = doc ?? {}
    const el = doc?.body ?? doc?.documentElement
    if (!el || !defaultView) return { vertical: false, rtl: false }
    const { writingMode, direction } = defaultView.getComputedStyle(el)
    const vertical = writingMode === 'vertical-rl'
        || writingMode === 'vertical-lr'
    const rtl = el.dir === 'rtl'
        || direction === 'rtl'
        || doc.documentElement?.dir === 'rtl'
    return { vertical, rtl }
}

const getBackground = doc => {
    const el = doc?.body ?? doc?.documentElement
    if (!el || !doc?.defaultView) return 'transparent'
    const style = doc.defaultView.getComputedStyle(el)
    return style.backgroundColor === 'rgba(0, 0, 0, 0)'
        && style.backgroundImage === 'none'
        ? (doc.documentElement ? doc.defaultView.getComputedStyle(doc.documentElement).background : 'transparent')
        : style.background
}

const makeMarginals = (length, part) => Array.from({ length }, () => {
    const div = document.createElement('div')
    const child = document.createElement('div')
    div.append(child)
    child.setAttribute('part', part)
    return div
})

const setStylesImportant = (el, styles) => {
    const { style } = el
    for (const [k, v] of Object.entries(styles)) style.setProperty(k, v, 'important')
}

const finitePositive = (value, fallback = 0) =>
    typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback
const finiteNumber = (value, fallback = 0) =>
    typeof value === 'number' && Number.isFinite(value) ? value : fallback
const finiteScaled = (value, scale) => {
    const scaled = finiteNumber(value, 0) * scale
    return Number.isFinite(scaled) ? scaled : Number.MAX_VALUE
}
const clampPan = (value, max) => {
    const safeMax = Math.max(0, finiteNumber(max, 0))
    return Math.min(safeMax, Math.max(0, finiteNumber(value, 0)))
}

const gestureNow = () => (typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now())
const readTouchCoordinate = (preferred, fallback) => {
    if (typeof preferred === 'number' && Number.isFinite(preferred)) return preferred
    if (typeof fallback === 'number' && Number.isFinite(fallback)) return fallback
    return 0
}
const getTouchPoint = touch => ({
    x: readTouchCoordinate(touch?.clientX, touch?.screenX),
    y: readTouchCoordinate(touch?.clientY, touch?.screenY),
})
const touchList = event => Array.from(event?.touches ?? [])
const changedTouchList = event => Array.from(event?.changedTouches ?? [])
const eventTime = event => (typeof event?.timeStamp === 'number' && Number.isFinite(event.timeStamp)
    ? event.timeStamp
    : gestureNow())
const shouldAutoPanSelectionEdge = ({ pointerType, panRoom }) => {
    if (panRoom > 0) return 'pan'
    return pointerType === 'touch' ? 'none' : 'page-turn'
}
const DOUBLE_TAP_DELAY = 280
const DOUBLE_TAP_DISTANCE = 28
const TAP_MOVE_THRESHOLD = 12
const TAP_DURATION_THRESHOLD = 280
const SELECTION_AUTO_PAN_STEP = 24
const SELECTION_AUTO_PAN_EDGE = 32
const PINCH_ZOOM_MAX_AGE_MS = 1000
const PINCH_DISTANCE_EPSILON = 0.5

class View {
    #observer = new ResizeObserver(() => this.expand())
    #element = document.createElement('div')
    #iframe = document.createElement('iframe')
    #contentRange = document.createRange()
    #overlayer
    #vertical = false
    #rtl = false
    #column = true
    #size
    #layout = {}
    #contentSize = 0
    constructor({ container, onExpand }) {
        this.container = container
        this.onExpand = onExpand
        this.#iframe.setAttribute('part', 'filter')
        this.#element.append(this.#iframe)
        Object.assign(this.#element.style, {
            boxSizing: 'content-box',
            position: 'relative',
            overflow: 'hidden',
            flex: '0 0 auto',
            width: '100%', height: '100%',
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            background: 'transparent',
            backgroundColor: 'transparent',
        })
        Object.assign(this.#iframe.style, {
            overflow: 'hidden',
            border: '0',
            display: 'none',
            width: '100%', height: '100%',
            background: 'transparent',
            backgroundColor: 'transparent',
            colorScheme: 'inherit',
        })

        this.#iframe.setAttribute('allowtransparency', 'true')
        this.#iframe.setAttribute('sandbox', 'allow-same-origin allow-scripts')
        this.#iframe.setAttribute('scrolling', 'no')
    }
    get element() {
        return this.#element
    }
    get document() {
        return this.#iframe.contentDocument
    }
    get frame() {
        return this.#iframe
    }
    get contentSize() {
        return this.#contentSize
    }
    async load(src, afterLoad, beforeRender) {
        if (typeof src !== 'string') throw new Error(`${src} is not string`)
        return new Promise(resolve => {
            this.#iframe.addEventListener('load', () => {
                const doc = this.document
                afterLoad?.(doc)

                const { vertical, rtl } = getDirection(doc)
                const background = getBackground(doc)

                this.#vertical = vertical
                this.#rtl = rtl

                const el = doc?.body ?? doc?.documentElement
                if (el) {
                    this.#contentRange.selectNodeContents(el)
                    this.#observer.observe(el)
                }

                void this.container.offsetWidth

                const layout = beforeRender?.({ vertical, rtl, background })

                this.#iframe.style.display = 'block'
                this.#iframe.style.visibility = 'visible'
                this.render(layout)
                doc?.fonts?.ready?.then(() => this.expand())
                resolve()
            }, { once: true })
            this.#iframe.src = src
        })
    }
    render(layout) {
        if (!layout) return
        this.#column = layout.flow !== 'scrolled'
        this.#layout = layout
        if (this.#column) this.columnize(layout)
        else this.scrolled(layout)
    }
    scrolled({ gap, columnWidth }) {
        const vertical = this.#vertical
        const doc = this.document
        if (!doc?.documentElement || !doc?.body) return
        setStylesImportant(doc.documentElement, {
            'box-sizing': 'border-box',
            'padding': vertical ? `${gap}px 0` : `0 ${gap}px`,
            'column-width': 'auto',
            'height': 'auto',
            'width': 'auto',
            'overflow': 'visible',
        })
        setStylesImportant(doc.body, {
            [vertical ? 'max-height' : 'max-width']: `${columnWidth}px`,
            'margin': 'auto',
        })
        this.setImageSize()
        this.expand()
    }
    columnize({ width, height, gap, columnWidth }) {
        const vertical = this.#vertical
        this.#size = vertical ? height : width

        const doc = this.document
        if (!doc?.documentElement || !doc?.body) return
        setStylesImportant(doc.documentElement, {
            'box-sizing': 'border-box',
            'column-width': `${Math.trunc(columnWidth)}px`,
            'column-gap': `${gap}px`,
            'column-fill': 'auto',
            ...(vertical
                ? { 'width': `${width}px` }
                : { 'height': `${height}px` }),
            'padding': vertical ? `${gap / 2}px 0` : `0 ${gap / 2}px`,
            'overflow': 'hidden',

            'overflow-wrap': 'break-word',

            'position': 'static', 'border': '0', 'margin': '0',
            'max-height': 'none', 'max-width': 'none',
            'min-height': 'none', 'min-width': 'none',

            '-webkit-line-box-contain': 'block glyphs replaced',
        })
        setStylesImportant(doc.body, {
            'max-height': 'none',
            'max-width': 'none',
            'margin': '0',
        })
        this.setImageSize()
        this.expand()
    }
    setImageSize() {
        const { flow, width, height, margin } = this.#layout
        const vertical = this.#vertical
        const doc = this.document
        if (!doc?.body || !doc?.defaultView) return
        // Scrolled flow never had finite image caps before (its layout omitted
        // viewport dimensions), so keep only the flow's computed side there.
        const hasViewport = flow !== 'scrolled'
            && Number.isFinite(width) && Number.isFinite(height) && Number.isFinite(margin)
        const maxH = hasViewport ? Math.max(100, height - margin * 2) : null
        const maxW = hasViewport ? Math.max(100, width - margin * 2) : null
        for (const el of doc.body.querySelectorAll('img, svg, video')) {
            const { maxHeight, maxWidth } = doc.defaultView.getComputedStyle(el)
            const styles = {
                ...(vertical
                    ? { 'max-height': maxHeight !== 'none' && maxHeight !== '0px' ? maxHeight : '100%' }
                    : maxH != null ? { 'max-height': `${maxH}px` } : {}),
                ...(vertical
                    ? maxW != null ? { 'max-width': `${maxW}px` } : {}
                    : { 'max-width': maxWidth !== 'none' && maxWidth !== '0px' ? maxWidth : '100%' }),
                'object-fit': 'contain',
                'page-break-inside': 'avoid',
                '-webkit-column-break-inside': 'avoid',
                'break-inside': 'avoid',
                'box-sizing': 'border-box',
            }
            setStylesImportant(el, styles)
        }
    }
    expand() {
        try {
            const doc = this.document
            if (!doc?.documentElement || !doc?.body || !doc?.defaultView) return
            const { documentElement } = doc
            if (this.#column) {
                const side = this.#vertical ? 'height' : 'width'
                const otherSide = this.#vertical ? 'width' : 'height'
                const contentRect = this.#contentRange?.getBoundingClientRect()
                const rootRect = documentElement.getBoundingClientRect()

                const contentStart = this.#vertical ? 0
                    : this.#rtl ? (contentRect ? rootRect.right - contentRect.right : 0) : (contentRect ? contentRect.left - rootRect.left : 0)
                const contentSize = contentStart + (contentRect && contentRect[side] > 0 ? contentRect[side] : (rootRect[side] || 1))
                this.#contentSize = finiteNumber(contentSize, 0)
                const columnSize = this.#size || (this.#vertical ? rootRect.height : rootRect.width) || 1
                const pageCount = Math.max(1, Math.ceil(contentSize / columnSize))
                const expandedSize = pageCount * columnSize
                this.#element.style.padding = '0'
                this.#iframe.style[side] = `${expandedSize}px`
                this.#element.style[side] = `${expandedSize + columnSize * 2}px`
                this.#iframe.style[otherSide] = '100%'
                this.#element.style[otherSide] = '100%'
                documentElement.style[side] = `${columnSize}px`
                if (this.#overlayer) {
                    this.#overlayer.element.style.margin = '0'
                    this.#overlayer.element.style.left = this.#vertical ? '0' : `${columnSize}px`
                    this.#overlayer.element.style.top = this.#vertical ? `${columnSize}px` : '0'
                    this.#overlayer.element.style[side] = `${expandedSize}px`
                    this.#overlayer.redraw()
                }
            } else {
                const side = this.#vertical ? 'width' : 'height'
                const otherSide = this.#vertical ? 'height' : 'width'
                const contentSize = documentElement.getBoundingClientRect()[side]
                this.#contentSize = finiteNumber(contentSize, 0)
                const expandedSize = contentSize
                const { margin } = this.#layout
                // Add a generous bottom buffer (64px) in scrolled mode so fixed bottom chrome never obscures the last lines of text
                const padding = this.#vertical ? `0 ${margin + 64}px 0 ${margin}px` : `${margin}px 0 ${margin + 64}px 0`
                this.#element.style.padding = padding
                this.#iframe.style[side] = `${expandedSize}px`
                this.#element.style[side] = `${expandedSize}px`
                this.#iframe.style[otherSide] = '100%'
                this.#element.style[otherSide] = '100%'
                if (this.#overlayer) {
                    this.#overlayer.element.style.margin = padding
                    this.#overlayer.element.style.left = '0'
                    this.#overlayer.element.style.top = '0'
                    this.#overlayer.element.style[side] = `${expandedSize}px`
                    this.#overlayer.redraw()
                }
            }
            this.onExpand?.()
        } catch {
            // Silently ignore layout calculation errors if iframe is unmounting or detached
        }
    }
    set overlayer(overlayer) {
        this.#overlayer = overlayer
        this.#element.append(overlayer.element)
    }
    get overlayer() {
        return this.#overlayer
    }
    destroy() {
        if (this.document?.body) this.#observer.unobserve(this.document.body)
        this.#observer.disconnect()
    }
}

export class Paginator extends HTMLElement {
    static observedAttributes = [
        'flow', 'gap', 'margin', 'view-scale', 'ink-tool',
        'max-inline-size', 'max-block-size', 'max-column-count',
        'external-reflow-input',
    ]
    #root = this.attachShadow({ mode: 'closed' })
    #observer = new ResizeObserver(() => this.render())
    #top
    #background
    #container
    #scaleStage
    #panStage
    #panBarX
    #panBarY
    #header
    #footer
    #view
    #contentLayer = null
    #contentLayerView = null
    #contentLayerIndex = -1
    #contentLayerOverlayer = null
    #contentLayerDoc = null
    #contentLayerFrame = null
    #vertical = false
    #rtl = false
    #margin = 0
    #index = -1
    #anchor = 0
    #locked = false
    #styles
    #styleMap = new WeakMap()
    #mediaQuery = matchMedia('(prefers-color-scheme: dark)')
    #mediaQueryListener
    #scrollBounds
    #touchScrolled
    #lastVisibleRange
    #viewScale = 1
    #panX = 0
    #panY = 0
    #wheelDoc = null
    #wheelBound = e => this.#onWheel(e)
    #scrollBound = () => this.dispatchEvent(new Event('scroll'))
    #scrollRelocateBound = debounce(() => {
        if (!this.scrolled) return
        const container = this.#container
        if (!container) return
        const readingOffset = finiteNumber(container[this.scrollProp], 0)
        const last = this.#lastReadingScroll
        // Cross-axis pan and zoom focal scroll corrections never change the
        // reading-axis offset; only reading-axis movement may relocate.
        if (last !== null && Math.abs(readingOffset - last) <= 0.5) return
        this.#lastReadingScroll = readingOffset
        this.#afterScroll('scroll')
    }, 250)
    #loadAttachBound = ({ detail }) => {
        const doc = detail?.doc
        if (!doc) return
        this.#attachGestureDoc(doc)
        this.#attachWheelDoc(doc)
    }
    #relocateSelectionBound = ({ detail }) => {
        if (detail.reason === 'selection') setSelectionTo(this.#anchor, 0)
        else if (detail.reason === 'navigation') {
            if (this.#anchor === 1) setSelectionTo(detail.range, 1)
            else if (typeof this.#anchor === 'number')
                setSelectionTo(detail.range, -1)
            else setSelectionTo(this.#anchor, -1)
        }
    }
    #loadSelectionBound = ({ detail }) => {
        const doc = detail?.doc
        if (!doc) return
        this.#attachSelectionDoc(doc)
    }
    #bookTransformTarget = null
    #bookTransformBound = ({ detail }) => {
        if (detail.type !== 'text/css') return
        const w = innerWidth
        const h = innerHeight
        detail.data = Promise.resolve(detail.data).then(async data => {
            if (data == null) return data
            let str = data
            if (typeof str !== 'string') {
                if (typeof str?.text === 'function') {
                    try {
                        str = await str.text()
                    } catch {
                        return data
                    }
                } else if (ArrayBuffer.isView(str)) {
                    try {
                        str = new TextDecoder().decode(str)
                    } catch {
                        return data
                    }
                } else if (str instanceof ArrayBuffer || Object.prototype.toString.call(str) === '[object ArrayBuffer]') {
                    try {
                        str = new TextDecoder().decode(new Uint8Array(str))
                    } catch {
                        return data
                    }
                } else {
                    return data
                }
            }
            if (typeof str !== 'string') return data
            return str
                // some books use the -epub- prefix for writing-mode
                .replace(/(?<=[{\s;])-epub-/gi, '')
                // replace vw/vh with px
                .replace(/(\d*\.?\d+)vw/gi, (_, d) => parseFloat(d) * w / 100 + 'px')
                .replace(/(\d*\.?\d+)vh/gi, (_, d) => parseFloat(d) * h / 100 + 'px')
                // WebKit column break compatibility
                .replace(/page-break-(after|before|inside)\s*:/gi, (_, x) =>
                    `-webkit-column-break-${x}:`)
                .replace(/break-(after|before|inside)\s*:\s*(avoid-)?page/gi, (_, x, y) =>
                    `break-${x}: ${y ?? ''}column`)
        }).catch(e => {
            console.warn(new Error(`Failed to transform CSS for ${detail.name}`, { cause: e }))
            return ''
        })
    }
    #panScrollbarCleanups = []
    #gestureDoc = null
    #selectionDoc = null
    #selectionCleanup = null
    #pendingFocal = null
    #lastTap = null
    #inkTool = 'none'
    #gesture = null
    #touchStartBound = e => this.#onTouchStart(e)
    #touchMoveBound = e => this.#onTouchMove(e)
    #touchEndBound = e => this.#onTouchEnd(e)
    #touchCancelBound = e => this.#onTouchCancel(e)
    #scaleOffsetX = 0
    #scaleOffsetY = 0
    #lastReadingScroll = null
    #layoutSignature = null
    #styleKey = ''
    #styleRevision = 0
    #rendering = false

    #selectionActiveUntil = 0
    #hostTouchAttached = false
    #externalScrollProgressBound = e => this.applyExternalScrollProgress(e?.detail)
    #externalSelectionActive = false
    #externalSelectionPointerType = 'mouse'
    #externalSelectionPointer = null
    #externalSelectionAutoPanFrame = null
    #externalSelectionAutoPanNotified = false
    #externalSelectionCheckPageTurn = debounce((range, sel) => {
        if (!sel?.rangeCount) return
        this.#checkExternalSelectionPageTurn(range, sel)
    }, 600)

    #pageOffset = 0
    constructor() {
        super()
        this.#root.innerHTML = `<style>
        :host {
            display: block;
            container-type: size;
        }
        :host, #top {
            box-sizing: border-box;
            position: relative;
            overflow: hidden;
            width: 100%;
            height: 100%;
        }
        #top {
            --_gap: 7%;
            --_margin: 48px;
            --_max-inline-size: 720px;
            --_max-block-size: 1440px;
            --_max-column-count: 2;
            --_max-column-count-portrait: 1;
            --_max-column-count-spread: var(--_max-column-count);
            --_half-gap: calc(var(--_gap) / 2);
            --_max-width: calc(var(--_max-inline-size) * var(--_max-column-count-spread));
            --_max-height: var(--_max-block-size);
            display: grid;
            grid-template-columns:
                minmax(var(--_half-gap), 1fr)
                var(--_half-gap)
                minmax(0, calc(var(--_max-width) - var(--_gap)))
                var(--_half-gap)
                minmax(var(--_half-gap), 1fr);
            grid-template-rows:
                minmax(var(--_margin), 1fr)
                minmax(0, var(--_max-height))
                minmax(var(--_margin), 1fr);
            &.vertical {
                --_max-column-count-spread: var(--_max-column-count-portrait);
                --_max-width: var(--_max-block-size);
                --_max-height: calc(var(--_max-inline-size) * var(--_max-column-count-spread));
            }
            @container (orientation: portrait) {
                & {
                    --_max-column-count-spread: var(--_max-column-count-portrait);
                }
                &.vertical {
                    --_max-column-count-spread: var(--_max-column-count);
                }
            }
        }
         #background {
            grid-column: 1 / -1;
            grid-row: 1 / -1;
        }
        #container {
            grid-column: 2 / 5;
            grid-row: 2;
            /* Anchor the overlay pan scrollbars to the clipped paged viewport. */
            position: relative;
            /* clip (not hidden) makes #container a non-scroll container:
             * scrollLeft/scrollTop become inert, so Android WebView's
             * OS-level auto-scroll during native text selection can no
             * longer move the page (#20). Pages are instead positioned
             * via transform on the view element (#setViewPosition). */
            overflow: clip;
        }
        :host([flow="scrolled"]) #container {
            grid-column: 1 / -1;
            grid-row: 1 / -1;
            /* scrolled mode keeps real scrolling */
            overflow: auto;
            scrollbar-width: thin;
            scrollbar-color: color-mix(in srgb, currentColor 30%, transparent) transparent;
        }
        :host([flow="scrolled"]) #container::-webkit-scrollbar {
            width: 5px;
            height: 5px;
        }
        :host([flow="scrolled"]) #container::-webkit-scrollbar-track {
            background: transparent;
        }
        :host([flow="scrolled"]) #container::-webkit-scrollbar-thumb {
            background: color-mix(in srgb, currentColor 30%, transparent);
            border: none;
            border-radius: 9999px;
            transition: background-color 0.15s ease-out;
        }
        :host([flow="scrolled"]) #container::-webkit-scrollbar-thumb:hover {
            background: color-mix(in srgb, currentColor 60%, transparent);
        }
        #scale-stage {
            position: relative;
            width: 100%;
            height: 100%;
            transform-origin: 0 0;
            box-sizing: border-box;
        }
        #pan-stage {
            position: relative;
            width: 100%;
            height: 100%;
            transform-origin: 0 0;
        }
        #pan-scrollbar-x, #pan-scrollbar-y {
            position: absolute;
            z-index: 4;
            pointer-events: auto;
            touch-action: none;
        }
        #pan-scrollbar-x { left: 0; right: 0; bottom: 0; height: 5px; }
        #pan-scrollbar-y { top: 0; bottom: 0; right: 0; width: 5px; }
        #pan-scrollbar-x[hidden], #pan-scrollbar-y[hidden] { display: none; }
        #pan-scrollbar-x .pan-thumb, #pan-scrollbar-y .pan-thumb {
            background: color-mix(in srgb, currentColor 30%, transparent);
            border-radius: 9999px;
        }
        #pan-scrollbar-x .pan-thumb { height: 100%; }
        #pan-scrollbar-y .pan-thumb { width: 100%; }
        :host([flow="scrolled"]) #container {
            scrollbar-gutter: stable;
        }
        :host([flow="scrolled"]) #scale-stage {
            height: auto;
            min-height: 100%;
        }
        #header {
            grid-column: 3 / 4;
            grid-row: 1;
        }
        #footer {
            grid-column: 3 / 4;
            grid-row: 3;
            align-self: end;
        }
        #header, #footer {
            display: grid;
            height: var(--_margin);
        }
        :is(#header, #footer) > * {
            display: flex;
            align-items: center;
            min-width: 0;
        }
        :is(#header, #footer) > * > * {
            width: 100%;
            overflow: hidden;
            white-space: nowrap;
            text-overflow: ellipsis;
            text-align: center;
            font-size: .75em;
            opacity: .6;
        }
        </style>
        <div id="top">
            <div id="background" part="filter"></div>
            <div id="header"></div>
            <div id="container"><div id="scale-stage"><div id="pan-stage"></div></div><div id="pan-scrollbar-x" hidden><div class="pan-thumb"></div></div><div id="pan-scrollbar-y" hidden><div class="pan-thumb"></div></div></div>
            <div id="footer"></div>
        </div>
        `

        this.#top = this.#root.getElementById('top')
        this.#background = this.#root.getElementById('background')
        this.#container = this.#root.getElementById('container')
        this.#scaleStage = this.#root.getElementById('scale-stage')
        this.#panStage = this.#root.getElementById('pan-stage')
        this.#panBarX = this.#root.getElementById('pan-scrollbar-x')
        this.#panBarY = this.#root.getElementById('pan-scrollbar-y')
        this.#bindPanScrollbar(this.#panBarX, 'x')
        this.#bindPanScrollbar(this.#panBarY, 'y')
        this.#container.addEventListener('wheel', this.#wheelBound, { passive: false })
        this.#header = this.#root.getElementById('header')
        this.#footer = this.#root.getElementById('footer')
        this.#applyViewScale()

        this.#observer.observe(this.#container)
        this.#container.addEventListener('scroll', this.#scrollBound)
        this.#container.addEventListener('scroll', this.#scrollRelocateBound)

        this.#attachHostTouchListeners()
        this.addEventListener('load', this.#loadAttachBound)
        this.addEventListener('relocate', this.#relocateSelectionBound)
        this.addEventListener('load', this.#loadSelectionBound)
        this.addEventListener('reflow-scroll-progress', this.#externalScrollProgressBound)

        this.#mediaQueryListener = () => {
            if (!this.#view) return
            this.#background.style.background = getBackground(this.#view.document)
        }
        this.#mediaQuery.addEventListener('change', this.#mediaQueryListener)
    }
    attributeChangedCallback(name, _, value) {
        switch (name) {
            case 'flow':
                if (value === 'scrolled') this.resetStagePan()
                this.render()
                break
            case 'gap':
            case 'margin':
            case 'max-block-size':
                this.#top.style.setProperty('--_' + name, value)
                break
            case 'max-column-count':
                this.#top.style.setProperty('--_' + name, value)
                this.render()
                break
            case 'max-inline-size':

                this.#top.style.setProperty('--_' + name, value)
                this.render()
                break
            case 'view-scale':
                this.#applyViewScale()
                break
            case 'ink-tool': {
                const tool = value === 'pen' || value === 'eraser' ? value : 'none'
                this.#inkTool = tool
                if (tool !== 'none') this.#lastTap = null
                break
            }
            case 'external-reflow-input': {
                this.#applyExternalReflowMode(this.#hasExternalReflowInput())
                break
            }
        }
    }
    #hasExternalReflowInput() {
        if (this.hasAttribute('external-reflow-input')) return true
        try {
            return Boolean(this.#view?.document?.documentElement
                ?.hasAttribute?.('data-modu-reflow-external-input'))
        } catch {
            return false
        }
    }
    #attachHostTouchListeners() {
        if (this.#hostTouchAttached || this.#hasExternalReflowInput()) return
        const opts = { passive: false }
        this.addEventListener('touchstart', this.#touchStartBound, opts)
        this.addEventListener('touchmove', this.#touchMoveBound, opts)
        this.addEventListener('touchend', this.#touchEndBound)
        this.addEventListener('touchcancel', this.#touchCancelBound)
        this.#hostTouchAttached = true
    }
    #detachHostTouchListeners() {
        if (!this.#hostTouchAttached) return
        this.removeEventListener('touchstart', this.#touchStartBound)
        this.removeEventListener('touchmove', this.#touchMoveBound)
        this.removeEventListener('touchend', this.#touchEndBound)
        this.removeEventListener('touchcancel', this.#touchCancelBound)
        this.#hostTouchAttached = false
    }
    #applyExternalReflowMode(external) {
        if (external) {
            this.#detachHostTouchListeners()
            this.#detachGestureDoc()
            this.#detachWheelDoc()
            this.#detachSelectionDoc()
            this.#cancelActiveGesture()
            this.endExternalSelectionPointer()
            return
        }
        this.#attachHostTouchListeners()
        const doc = this.#view?.document
        if (doc) {
            this.#attachGestureDoc(doc)
            this.#attachWheelDoc(doc)
            this.#attachSelectionDoc(doc)
        }
    }
    open(book) {
        this.#detachBookTransformTarget()
        this.bookDir = book.dir
        this.sections = book.sections
        this.#bookTransformTarget = book.transformTarget ?? null
        this.#bookTransformTarget?.addEventListener('data', this.#bookTransformBound)
    }
    #detachBookTransformTarget() {
        if (!this.#bookTransformTarget) return
        try {
            this.#bookTransformTarget.removeEventListener('data', this.#bookTransformBound)
        } catch { /* ignore detached transform targets */ }
        this.#bookTransformTarget = null
    }
    #createView() {
        this.endExternalSelectionPointer()
        if (this.#view) {
            this.#detachGestureDoc()
            this.#detachSelectionDoc()
            this.#detachWheelDoc()
            this.#cancelActiveGesture()
            this.#view.destroy()
            if (this.#view.element.parentNode === this.#panStage)
                this.#panStage.removeChild(this.#view.element)
        }
        this.#view = new View({
            container: this,
            onExpand: () => {
                this.#refreshStageBounds()
                if (!this.#rendering) this.#reanchorForLayout()
            },
        })
        this.#panStage.append(this.#view.element)
        if (this.scrolled) this.resetStagePan()
        this.#applyViewScale()
        return this.#view
    }
    #beforeRender({ vertical, rtl, background }) {
        this.#vertical = vertical
        this.#rtl = rtl
        this.#top.classList.toggle('vertical', vertical)

        this.#background.style.background = background

        this.#refreshStageBounds()
        const { width, height } = this.#readLogicalViewport()
        const safeWidth = finitePositive(width, 1)
        const safeHeight = finitePositive(height, 1)
        const size = vertical ? safeHeight : safeWidth

        const style = getComputedStyle(this.#top)
        const maxInlineSize = finitePositive(parseFloat(style.getPropertyValue('--_max-inline-size')), 720)
        const maxColumnCount = Math.max(1, parseInt(style.getPropertyValue('--_max-column-count-spread')) || 2)
        const margin = finiteNumber(parseFloat(style.getPropertyValue('--_margin')), 48)
        this.#margin = margin

        const rawGap = parseFloat(style.getPropertyValue('--_gap')) / 100
        const g = Number.isFinite(rawGap) && rawGap >= 0 && rawGap < 1 ? rawGap : 0.07

        const gap = finiteNumber(-g / (g - 1) * size, 0)

        const flow = this.getAttribute('flow')
        if (flow === 'scrolled') {

            this.setAttribute('dir', vertical ? 'rtl' : 'ltr')
            this.#top.style.padding = '0'
            const columnWidth = maxInlineSize

            this.heads = null
            this.feet = null
            this.#header.replaceChildren()
            this.#footer.replaceChildren()

            return { flow, width: safeWidth, height: safeHeight, margin, gap, columnWidth }
        }

        const divisor = Math.min(maxColumnCount, Math.max(1, Math.ceil(size / maxInlineSize)))
        const columnWidth = finiteNumber((size / divisor) - gap, size)
        this.setAttribute('dir', rtl ? 'rtl' : 'ltr')

        const marginalDivisor = vertical
            ? Math.min(2, Math.max(1, Math.ceil(safeWidth / maxInlineSize)))
            : divisor
        const marginalStyle = {
            gridTemplateColumns: `repeat(${marginalDivisor}, 1fr)`,
            gap: `${gap}px`,
            direction: this.bookDir === 'rtl' ? 'rtl' : 'ltr',
        }
        Object.assign(this.#header.style, marginalStyle)
        Object.assign(this.#footer.style, marginalStyle)
        const heads = makeMarginals(marginalDivisor, 'head')
        const feet = makeMarginals(marginalDivisor, 'foot')
        this.heads = heads.map(el => el.children[0])
        this.feet = feet.map(el => el.children[0])
        this.#header.replaceChildren(...heads)
        this.#footer.replaceChildren(...feet)

        return { height: safeHeight, width: safeWidth, margin, gap, columnWidth }
    }
    render() {
        void this.offsetWidth
        this.#refreshStageBounds()
        if (this.getAttribute('flow') === 'scrolled') {
            this.#pageOffset = 0
            // Scrolled flow never uses paged stage pan; reset it even before
            // the first view exists so an earlier view-scale cannot leave the
            // scroll content permanently shifted.
            this.resetStagePan()
            this.#lastReadingScroll = finiteNumber(this.#container?.[this.scrollProp], 0)
            const el = this.#view?.element
            if (el) {
                el.style.transform = ''
                el.style.transition = ''
            }
        }
        if (!this.#view) return
        const { width, height } = this.#readLogicalViewport()
        const measuredWidth = finitePositive(width, 0)
        const measuredHeight = finitePositive(height, 0)
        const measuredSize = this.#vertical ? measuredHeight : measuredWidth
        if (this.getAttribute('flow') !== 'scrolled' && measuredSize === 0) {

            requestAnimationFrame(() => this.render())
            return
        }
        this.#refreshStageBounds()
        const layout = this.#beforeRender({
            vertical: this.#vertical,
            rtl: this.#rtl,
        })
        this.#rendering = true
        try {
            this.#view.render(layout)
        } finally {
            this.#rendering = false
        }
        this.#reanchorForLayout()
    }
    get scrolled() {
        return this.getAttribute('flow') === 'scrolled'
    }
    get scrollProp() {
        const { scrolled } = this
        return this.#vertical ? (scrolled ? 'scrollLeft' : 'scrollTop')
            : scrolled ? 'scrollTop' : 'scrollLeft'
    }
    get sideProp() {
        const { scrolled } = this
        return this.#vertical ? (scrolled ? 'width' : 'height')
            : scrolled ? 'height' : 'width'
    }
    get size() {
        const { width, height } = this.#readLogicalViewport()
        const base = finitePositive(this.sideProp === 'width' ? width : height, 1)
        return this.scrolled
            ? base / finitePositive(this.#viewScale, 1)
            : base
    }
    get viewSize() {
        const raw = this.#view?.element?.getBoundingClientRect?.()[this.sideProp]
        return Math.max(0, finiteNumber(raw, 0) / finitePositive(this.#viewScale, 1))
    }
    get start() {

        return this.scrolled
            ? Math.abs(finiteNumber(this.#container[this.scrollProp], 0)) / finitePositive(this.#viewScale, 1)
            : Math.abs(finiteNumber(this.#pageOffset, 0))
    }
    get end() {
        return this.start + this.size
    }
    get page() {
        return Math.floor(((this.start + this.end) / 2) / (this.size || 1))
    }
    get pages() {
        return Math.max(0, Math.round(this.viewSize / (this.size || 1)))
    }
    get viewScale() {
        return this.#viewScale
    }
    get viewScaleTransform() {
        return this.#scaleStage?.style.transform || 'none'
    }
    get stageMetrics() {
        const { width, height } = this.#readLogicalViewport()
        const safeWidth = Math.max(0, finiteNumber(width, 0))
        const safeHeight = Math.max(0, finiteNumber(height, 0))
        const scale = this.#viewScale
        const scaledWidth = safeWidth > 0 ? finiteScaled(safeWidth, scale) : 0
        const scaledHeight = safeHeight > 0 ? finiteScaled(safeHeight, scale) : 0
        const maxPanX = Math.max(0, finiteNumber(scaledWidth - safeWidth, Number.MAX_VALUE))
        const maxPanY = Math.max(0, finiteNumber(scaledHeight - safeHeight, Number.MAX_VALUE))
        return {
            width: safeWidth, height: safeHeight, scale,
            maxPanX, maxPanY,
            panX: clampPan(this.#panX, maxPanX),
            panY: clampPan(this.#panY, maxPanY),
        }
    }
    #readLogicalViewport() {
        try {
            const container = this.#container
            if (!container) return { width: 0, height: 0 }
            const rect = container.getBoundingClientRect?.()
            const hasRect = rect != null
            const rectWidth = finiteNumber(rect?.width, 0)
            const rectHeight = finiteNumber(rect?.height, 0)
            const offsetWidth = finiteNumber(container.offsetWidth, 0)
            const offsetHeight = finiteNumber(container.offsetHeight, 0)
            const clientWidth = finitePositive(container.clientWidth, 0)
            const clientHeight = finitePositive(container.clientHeight, 0)
            if (this.scrolled) {
                // Scrollbars consume part of the container's border box per
                // axis; keep the fractional border-box size and subtract each
                // axis's gutter, falling back to client sizes only without a rect.
                const gutterX = Math.max(0, offsetWidth - clientWidth)
                const gutterY = Math.max(0, offsetHeight - clientHeight)
                const width = hasRect && Number.isFinite(rect?.width) ? rectWidth - gutterX : clientWidth
                const height = hasRect && Number.isFinite(rect?.height) ? rectHeight - gutterY : clientHeight
                return {
                    width: Math.max(0, finiteNumber(width, 0)),
                    height: Math.max(0, finiteNumber(height, 0)),
                }
            }
            return {
                width: finitePositive(hasRect ? rectWidth : 0, clientWidth),
                height: finitePositive(hasRect ? rectHeight : 0, clientHeight),
            }
        } catch {
            return { width: 0, height: 0 }
        }
    }
    #refreshStageBounds() {
        if (!this.#scaleStage) return
        const { width, height } = this.#readLogicalViewport()
        if (width > 0) this.#scaleStage.style.width = `${width}px`
        else this.#scaleStage.style.removeProperty('width')
        const scale = finitePositive(this.#viewScale, 1)
        if (this.scrolled) {
            if (this.#vertical) {
                // Vertical scrolled content sizes its width inline and relies
                // on a definite height through pan-stage -> view -> iframe.
                this.#scaleStage.style.height = height > 0 ? `${height}px` : '100%'
                this.#scaleStage.style.removeProperty('min-height')
            } else if (scale < 1) {
                // A transform does not shrink the scroll container's layout
                // footprint. At scales below 100% size the stage to the scaled
                // visual footprint so the scroll extent matches the content.
                const visualHeight = Math.max(0, finiteNumber(this.viewSize * scale, 0))
                const layoutHeight = Math.max(height, visualHeight)
                this.#scaleStage.style.height = layoutHeight > 0 ? `${layoutHeight}px` : 'auto'
                this.#scaleStage.style.minHeight = height > 0 ? `${height}px` : '100%'
            } else {
                this.#scaleStage.style.height = 'auto'
                this.#scaleStage.style.minHeight = height > 0 ? `${height}px` : '100%'
            }
        } else {
            this.#scaleStage.style.height = height > 0 ? `${height}px` : '100%'
            this.#scaleStage.style.removeProperty('min-height')
        }
        this.#applyScaleTransform(scale)
        this.#clampStagePan()
    }
    #setRawScaleTransform(scale) {
        if (!this.#scaleStage) return
        if (scale === 1) {
            this.#scaleStage.style.transform = ''
            this.#scaleStage.style.willChange = ''
        } else {
            this.#scaleStage.style.transform = `scale(${scale})`
            this.#scaleStage.style.willChange = 'transform'
        }
    }
    #applyScaleTransform(scale = finitePositive(this.#viewScale, 1)) {
        if (!this.#scaleStage) return
        if (scale === 1) {
            this.#scaleOffsetX = 0
            this.#scaleOffsetY = 0
            this.#scaleStage.style.transform = ''
            this.#scaleStage.style.willChange = ''
            return
        }
        let offsetX = 0
        let offsetY = 0
        if (this.scrolled) {
            const { width, height } = this.#readLogicalViewport()
            const safeWidth = Math.max(0, finiteNumber(width, 0))
            const safeHeight = Math.max(0, finiteNumber(height, 0))
            const footprintWidth = this.#vertical ? this.viewSize : safeWidth
            const footprintHeight = this.#vertical ? safeHeight : this.viewSize
            const scaledWidth = footprintWidth * scale
            const scaledHeight = footprintHeight * scale
            if (scaledWidth > 0 && scaledWidth < safeWidth)
                offsetX = (safeWidth - scaledWidth) / 2
            if (scaledHeight > 0 && scaledHeight < safeHeight)
                offsetY = (safeHeight - scaledHeight) / 2
            offsetX = Math.max(0, finiteNumber(offsetX, 0))
            offsetY = Math.max(0, finiteNumber(offsetY, 0))
        }
        this.#scaleOffsetX = offsetX
        this.#scaleOffsetY = offsetY
        this.#scaleStage.style.transform = offsetX || offsetY
            ? `translate(${offsetX}px, ${offsetY}px) scale(${scale})`
            : `scale(${scale})`
        this.#scaleStage.style.willChange = 'transform'
    }
    #applyViewScale() {
        // Flush a pending user reading-axis scroll relocation before a zoom
        // focal correction updates #lastReadingScroll for the same offset.
        const scale = finitePositive(parseFloat(this.getAttribute('view-scale')), 1)
        const previousScale = finitePositive(this.#viewScale, 1)
        const scaleChanged = scale !== previousScale
        if (this.scrolled && scaleChanged) this.#scrollRelocateBound.flush?.()
        // Gesture zoom requests already announce their transform start (pinch
        // on first move, double-tap before requesting the zoom change). A
        // pending focal only counts as a gesture when it is fresh and either
        // targets this scale or was armed by an outer gesture that already
        // emitted its signal (even if the app clamped the requested scale).
        // Stale/unnotified focal must not suppress center anchoring or the
        // next settings-scale transform signal.
        const pending = this.#pendingFocal
        const pinchActive = this.#gesture?.kind === 'pinch'
        const pendingUsable = this.#pendingFocalMatchesScale(pending, scale)
        const pendingNotifiedGesture = Boolean(!pinchActive && pending?.stageNotified
            && this.#pendingFocalFresh(pending))
        const gestureZoom = pendingUsable || pendingNotifiedGesture || pinchActive
        const oldOffsetX = this.#scaleOffsetX
        const oldOffsetY = this.#scaleOffsetY
        const oldPanX = finiteNumber(this.#panX, 0)
        const oldPanY = finiteNumber(this.#panY, 0)
        const oldScrollLeft = finiteNumber(this.#container?.scrollLeft, 0)
        const oldScrollTop = finiteNumber(this.#container?.scrollTop, 0)
        this.#viewScale = scale
        if (!this.#scaleStage) return
        if (this.scrolled) this.resetStagePan()
        // Refresh the raw scale first so the view rect measured for logical
        // footprint/centering reflects the new scale once.
        this.#setRawScaleTransform(scale)
        this.#refreshStageBounds()
        if (scaleChanged && !gestureZoom) this.#notifyStageTransformStart()
        this.#pendingFocal = null
        if (pending && (pendingUsable || pendingNotifiedGesture) && scaleChanged) {
            this.#applyPendingFocal(
                pending, scale, oldOffsetX, oldOffsetY,
                pendingNotifiedGesture && !pendingUsable,
            )
        } else if (scaleChanged && !gestureZoom) {
            this.#applyCenterFocal(
                previousScale, oldPanX, oldPanY, oldScrollLeft, oldScrollTop,
                oldOffsetX, oldOffsetY, scale,
            )
        }
        if (this.scrolled && scaleChanged) this.#syncReadingScroll()
    }
    #pendingFocalFresh(pending) {
        if (!pending || !Number.isFinite(pending.x) || !Number.isFinite(pending.y)) return false
        return gestureNow() - finiteNumber(pending.time, 0) <= PINCH_ZOOM_MAX_AGE_MS
    }
    #pendingFocalMatchesScale(pending, scale) {
        if (!this.#pendingFocalFresh(pending)) return false
        const targetScale = finitePositive(pending.targetScale, 0)
        if (targetScale > 0 && Math.abs(scale - targetScale) > 1e-3) return false
        return true
    }
    #applyZoomFocalAt(focalX, focalY, oldScale, oldPanX, oldPanY, oldScrollLeft, oldScrollTop,
        oldOffsetX, oldOffsetY, scale) {
        if (!Number.isFinite(focalX) || !Number.isFinite(focalY)) return
        const safeOldScale = finitePositive(oldScale, 1)
        if (!this.scrolled) {
            const metrics = this.stageMetrics
            const baseX = (focalX + finiteNumber(oldPanX, 0)) / safeOldScale
            const baseY = (focalY + finiteNumber(oldPanY, 0)) / safeOldScale
            this.setStagePan(
                clampPan(baseX * scale - focalX, metrics.maxPanX),
                clampPan(baseY * scale - focalY, metrics.maxPanY),
            )
            return
        }
        const container = this.#container
        if (!container) return
        const baseX = (focalX - finiteNumber(oldOffsetX, 0)
            + finiteNumber(oldScrollLeft, 0)) / safeOldScale
        const baseY = (focalY - finiteNumber(oldOffsetY, 0)
            + finiteNumber(oldScrollTop, 0)) / safeOldScale
        let nextLeft = this.#scaleOffsetX + baseX * scale - focalX
        let nextTop = this.#scaleOffsetY + baseY * scale - focalY
        const clientWidth = finitePositive(container.clientWidth, 0)
        const clientHeight = finitePositive(container.clientHeight, 0)
        const scrollWidth = finitePositive(container.scrollWidth, 0)
        const scrollHeight = finitePositive(container.scrollHeight, 0)
        if (clientWidth > 0 && scrollWidth > 0) {
            const maxLeft = Math.max(0, scrollWidth - clientWidth)
            nextLeft = this.#vertical
                ? Math.max(-maxLeft, Math.min(0, nextLeft))
                : clampPan(nextLeft, maxLeft)
        }
        if (clientHeight > 0 && scrollHeight > 0) {
            const maxTop = Math.max(0, scrollHeight - clientHeight)
            nextTop = clampPan(nextTop, maxTop)
        }
        container.scrollLeft = nextLeft
        container.scrollTop = nextTop
        this.#syncReadingScroll()
    }
    #applyCenterFocal(oldScale, oldPanX, oldPanY, oldScrollLeft, oldScrollTop,
        oldOffsetX, oldOffsetY, scale) {
        const { width, height } = this.#readLogicalViewport()
        const focalX = Math.max(0, finiteNumber(width, 0)) / 2
        const focalY = Math.max(0, finiteNumber(height, 0)) / 2
        this.#applyZoomFocalAt(
            focalX, focalY, oldScale, oldPanX, oldPanY, oldScrollLeft, oldScrollTop,
            oldOffsetX, oldOffsetY, scale,
        )
    }
    #applyPendingFocal(pending, scale, fallbackOldOffsetX = 0, fallbackOldOffsetY = 0,
        allowTargetMismatch = false) {
        if (!pending || !Number.isFinite(pending.x) || !Number.isFinite(pending.y)) return
        if (gestureNow() - finiteNumber(pending.time, 0) > PINCH_ZOOM_MAX_AGE_MS) return
        const targetScale = finitePositive(pending.targetScale, 0)
        if (!allowTargetMismatch && targetScale > 0
            && Math.abs(scale - targetScale) > 1e-3) return
        const oldScale = finitePositive(pending.oldScale, 1)
        const oldPanX = finiteNumber(pending.oldPanX, 0)
        const oldPanY = finiteNumber(pending.oldPanY, 0)
        const container = this.#container
        const oldScrollLeft = finiteNumber(pending.oldScrollLeft,
            finiteNumber(container?.scrollLeft, 0))
        const oldScrollTop = finiteNumber(pending.oldScrollTop,
            finiteNumber(container?.scrollTop, 0))
        const oldOffsetX = finiteNumber(pending.oldOffsetX, fallbackOldOffsetX)
        const oldOffsetY = finiteNumber(pending.oldOffsetY, fallbackOldOffsetY)
        this.#applyZoomFocalAt(
            pending.x, pending.y, oldScale, oldPanX, oldPanY,
            oldScrollLeft, oldScrollTop, oldOffsetX, oldOffsetY, scale,
        )
    }
    #syncReadingScroll() {
        if (!this.scrolled || !this.#container) return
        this.#lastReadingScroll = finiteNumber(this.#container[this.scrollProp], 0)
    }
    setZoomFocalPoint(focalX, focalY, targetScale = null, stageNotified = false) {
        if (typeof focalX !== 'number' || !Number.isFinite(focalX)) return
        if (typeof focalY !== 'number' || !Number.isFinite(focalY)) return
        const nextTargetScale = typeof targetScale === 'number' && Number.isFinite(targetScale) && targetScale > 0
            ? targetScale
            : null
        const notified = Boolean(stageNotified)
        if (this.#pendingFocal) {
            this.#pendingFocal.x = focalX
            this.#pendingFocal.y = focalY
            if (nextTargetScale !== null) this.#pendingFocal.targetScale = nextTargetScale
            if (notified) this.#pendingFocal.stageNotified = true
            return
        }
        this.#pendingFocal = {
            x: focalX,
            y: focalY,
            targetScale: nextTargetScale,
            stageNotified: notified,
            oldScale: finitePositive(this.#viewScale, 1),
            oldPanX: this.#panX,
            oldPanY: this.#panY,
            oldScrollLeft: finiteNumber(this.#container?.scrollLeft, 0),
            oldScrollTop: finiteNumber(this.#container?.scrollTop, 0),
            oldOffsetX: this.#scaleOffsetX,
            oldOffsetY: this.#scaleOffsetY,
            time: gestureNow(),
        }
    }
    clearZoomFocalPoint() {
        this.#pendingFocal = null
    }
    #clampStagePan() {
        const { maxPanX, maxPanY } = this.stageMetrics
        this.#panX = clampPan(this.#panX, maxPanX)
        this.#panY = clampPan(this.#panY, maxPanY)
        if (this.#panStage) {
            const scale = finitePositive(this.#viewScale, 1)
            this.#panStage.style.transform = this.#panX || this.#panY
                ? `translate3d(${-this.#panX / scale}px, ${-this.#panY / scale}px, 0)`
                : ''
        }
        this.#updatePanScrollbars()
    }
    #panScrollbarGeometry(axis, metrics = this.stageMetrics) {
        const overflow = axis === 'x' ? metrics.maxPanX : metrics.maxPanY
        const bar = axis === 'x' ? this.#panBarX : this.#panBarY
        const fallback = Math.max(1, axis === 'x'
            ? finitePositive(metrics.width, 1)
            : finitePositive(metrics.height, 1))
        const rendered = axis === 'x' ? bar?.clientWidth : bar?.clientHeight
        const span = Math.max(1, finitePositive(rendered, fallback))
        const thumb = overflow > 0
            ? Math.min(span, Math.max(24, span * (span / (span + overflow))))
            : span
        const track = Math.max(1, span - thumb)
        const pan = axis === 'x' ? metrics.panX : metrics.panY
        const ratio = overflow > 0 ? clampPan(pan, overflow) / overflow : 0
        return { overflow, span, thumb, track, ratio }
    }
    #updatePanScrollbars() {
        if (!this.#panBarX || !this.#panBarY) return
        const metrics = this.stageMetrics
        const showX = !this.scrolled && metrics.scale > 1 && metrics.maxPanX > 0
        const showY = !this.scrolled && metrics.scale > 1 && metrics.maxPanY > 0
        // Compute both axes from one layout snapshot before mutating styles.
        const geometryX = showX ? this.#panScrollbarGeometry('x', metrics) : null
        const geometryY = showY ? this.#panScrollbarGeometry('y', metrics) : null
        this.#panBarX.hidden = !showX
        this.#panBarY.hidden = !showY
        if (geometryX) {
            this.#panBarX.firstElementChild.style.width = `${geometryX.thumb}px`
            this.#panBarX.firstElementChild.style.transform =
                `translateX(${geometryX.ratio * geometryX.track}px)`
        }
        if (geometryY) {
            this.#panBarY.firstElementChild.style.height = `${geometryY.thumb}px`
            this.#panBarY.firstElementChild.style.transform =
                `translateY(${geometryY.ratio * geometryY.track}px)`
        }
    }
    #attachWheelDoc(doc) {
        if (!doc || this.#wheelDoc === doc) return
        this.#detachWheelDoc()
        if (this.#hasExternalReflowInput()) return
        this.#wheelDoc = doc
        doc.addEventListener('wheel', this.#wheelBound, { passive: false })
    }
    #detachWheelDoc() {
        if (!this.#wheelDoc) return
        try {
            this.#wheelDoc.removeEventListener('wheel', this.#wheelBound, { passive: false })
        } catch { /* ignore detached documents */ }
        this.#wheelDoc = null
    }
    #attachGestureDoc(doc) {
        if (!doc || this.#gestureDoc === doc) return
        this.#detachGestureDoc()
        if (this.#hasExternalReflowInput()) return
        this.#gestureDoc = doc
        const opts = { passive: false }
        doc.addEventListener('touchstart', this.#touchStartBound, opts)
        doc.addEventListener('touchmove', this.#touchMoveBound, opts)
        doc.addEventListener('touchend', this.#touchEndBound)
        doc.addEventListener('touchcancel', this.#touchCancelBound)
    }
    #detachGestureDoc() {
        if (!this.#gestureDoc) return
        try {
            const opts = { passive: false }
            this.#gestureDoc.removeEventListener('touchstart', this.#touchStartBound, opts)
            this.#gestureDoc.removeEventListener('touchmove', this.#touchMoveBound, opts)
            this.#gestureDoc.removeEventListener('touchend', this.#touchEndBound)
            this.#gestureDoc.removeEventListener('touchcancel', this.#touchCancelBound)
        } catch { /* ignore detached documents */ }
        this.#gestureDoc = null
    }
    #attachSelectionDoc(doc) {
        if (!doc || this.#selectionDoc === doc) return
        this.#detachSelectionDoc()
        if (this.#hasExternalReflowInput()) return
        this.#selectionDoc = doc
        const removals = []
        const add = (target, type, listener, options) => {
            if (!target || typeof target.addEventListener !== 'function') return
            target.addEventListener(type, listener, options)
            removals.push(() => {
                try {
                    target.removeEventListener(type, listener, options)
                } catch { /* ignore detached documents */ }
            })
        }
        let isPointerSelecting = false
        let lastPointerType = null
        let pointerVisual = null
        let activePointerId = null
        let isKeyboardSelecting = false
        let autoPanFrame = null
        let autoPanNotified = false
        const readPointerType = value => value === 'touch'
            ? 'touch'
            : value === 'pen' ? 'pen' : 'mouse'
        const stopAutoPan = () => {
            if (autoPanFrame != null) {
                try {
                    cancelAnimationFrame?.(autoPanFrame)
                } catch { /* ignore frame cancellation */ }
                autoPanFrame = null
            }
        }
        const getSelection = () => doc.getSelection?.()
        const isActiveRangeSelection = sel => Boolean(
            sel && sel.rangeCount > 0 && sel.type === 'Range' && !sel.isCollapsed,
        )
        const panRoomNow = () => this.scrolled
            ? 0
            : Math.max(this.stageMetrics.maxPanX, this.stageMetrics.maxPanY)
        const checkPointerSelection = debounce((range, sel) => {
            if (!sel?.rangeCount) return
            const selRange = sel.getRangeAt(0)
            const backward = selectionIsBackward(sel)
            if (backward && selRange.compareBoundaryPoints(Range.START_TO_START, range) < 0)
                this.prev()
            else if (!backward && selRange.compareBoundaryPoints(Range.END_TO_END, range) > 0)
                this.next()
        }, 600)
        const pageTurnIfAllowed = sel => {
            if (this.scrolled) return
            const range = this.#lastVisibleRange
            if (!range) return
            checkPointerSelection(range, sel)
        }
        const autoPanTick = () => {
            autoPanFrame = null
            if (!isPointerSelecting || !pointerVisual) return
            const sel = getSelection()
            if (!isActiveRangeSelection(sel)) return
            const pointerType = lastPointerType ?? 'mouse'
            const edgeAction = shouldAutoPanSelectionEdge({
                pointerType,
                panRoom: panRoomNow(),
            })
            if (edgeAction !== 'pan') {
                if (edgeAction === 'page-turn' && pointerType !== 'touch') {
                    pageTurnIfAllowed(sel)
                }
                return
            }
            const delta = this.#selectionEdgePanDelta(pointerVisual)
            if (!delta.dx && !delta.dy) return
            if (!autoPanNotified) {
                autoPanNotified = true
                this.#notifyStageTransformStart()
            }
            const before = this.stageMetrics
            this.scrollStageBy(delta.dx, delta.dy, false)
            const after = this.stageMetrics
            if (after.panX === before.panX && after.panY === before.panY) {
                if (pointerType !== 'touch') pageTurnIfAllowed(sel)
                return
            }
            autoPanFrame = requestAnimationFrame(autoPanTick)
        }
        const updateAutoPan = (allowPageTurn = true) => {
            stopAutoPan()
            const sel = getSelection()
            if (!isPointerSelecting || !isActiveRangeSelection(sel) || !pointerVisual) return
            const pointerType = lastPointerType ?? 'mouse'
            const edgeAction = shouldAutoPanSelectionEdge({
                pointerType,
                panRoom: panRoomNow(),
            })
            if (edgeAction === 'page-turn') {
                if (allowPageTurn && pointerType !== 'touch') pageTurnIfAllowed(sel)
                return
            }
            if (edgeAction !== 'pan') return
            const delta = this.#selectionEdgePanDelta(pointerVisual)
            if (!delta.dx && !delta.dy) return
            autoPanFrame = requestAnimationFrame(autoPanTick)
        }
        const endPointerSelection = () => {
            isPointerSelecting = false
            lastPointerType = null
            pointerVisual = null
            activePointerId = null
            autoPanNotified = false
            stopAutoPan()
        }
        add(doc, 'pointerdown', e => {
            const pointerType = readPointerType(e.pointerType)
            const button = typeof e.button === 'number' ? e.button : 0
            if (pointerType === 'mouse' && button !== 0) return
            if (e.isPrimary === false) return
            isPointerSelecting = true
            lastPointerType = pointerType
            activePointerId = typeof e.pointerId === 'number' ? e.pointerId : null
            pointerVisual = this.#pointerToViewportPoint(e, doc)
            autoPanNotified = false
            updateAutoPan(false)
        }, { passive: true })
        add(doc, 'pointermove', e => {
            if (!isPointerSelecting) return
            if (activePointerId !== null
                && typeof e.pointerId === 'number'
                && e.pointerId !== activePointerId) return
            pointerVisual = this.#pointerToViewportPoint(e, doc)
            updateAutoPan(false)
        }, { passive: true })
        add(doc, 'pointerup', endPointerSelection)
        add(doc, 'pointercancel', endPointerSelection)
        try {
            const win = doc.defaultView
            if (win && typeof win.addEventListener === 'function') {
                add(win, 'pointerup', endPointerSelection)
                add(win, 'pointercancel', endPointerSelection)
                add(win, 'blur', endPointerSelection)
            }
            const ownerDoc = this.ownerDocument
            const ownerWin = ownerDoc?.defaultView
            add(ownerDoc, 'pointerup', endPointerSelection, true)
            add(ownerDoc, 'pointercancel', endPointerSelection, true)
            add(ownerWin, 'pointerup', endPointerSelection, true)
            add(ownerWin, 'pointercancel', endPointerSelection, true)
            add(ownerWin, 'blur', endPointerSelection)
        } catch { /* ignore inaccessible document windows */ }
        add(doc, 'keydown', e => {
            if (e.shiftKey) isKeyboardSelecting = true
            else isKeyboardSelecting = false
        })
        add(doc, 'keyup', e => {
            if (!e.shiftKey) isKeyboardSelecting = false
        })
        add(doc, 'selectionchange', () => {
            const sel = getSelection()
            if (!sel?.rangeCount) {
                stopAutoPan()
                return
            }
            if (!sel.isCollapsed && sel.toString().trim().length > 0) {
                this.#selectionActiveUntil = Date.now() + 1500
            }
            if (isPointerSelecting && sel.type === 'Range') {
                updateAutoPan()
                return
            }
            stopAutoPan()
            if (isKeyboardSelecting && !sel.isCollapsed) {
                if (this.scrolled) return
                const range = this.#lastVisibleRange
                if (!range) return
                const selRange = sel.getRangeAt(0).cloneRange()
                const backward = selectionIsBackward(sel)
                if (!backward) selRange.collapse()
                this.#scrollToAnchor(selRange)
            }
        })
        add(doc, 'focusin', e => {
            if (this.scrolled) return
            if (e.target === doc.body || e.target === doc.documentElement) return
            if (isPointerSelecting) return
            if (Date.now() < this.#selectionActiveUntil) return
            requestAnimationFrame(() => this.#scrollToAnchor(e.target))
        })
        this.#selectionCleanup = () => {
            stopAutoPan()
            while (removals.length > 0) {
                removals.pop()?.()
            }
        }
    }
    #detachSelectionDoc() {
        if (this.#selectionCleanup) {
            try {
                this.#selectionCleanup()
            } catch { /* ignore detached selection documents */ }
            this.#selectionCleanup = null
        }
        this.#selectionDoc = null
    }
    // Paged pan offsets and pan inputs use visual viewport axes (x right,
    // y down) from the scaled stage origin for every writing direction. That
    // keeps wheel, drag and scrollbar mapping consistent while all four page
    // corners remain reachable through the same x/y stage bounds.
    #bindPanScrollbar(bar, axis) {
        if (!bar) return
        let drag = null
        const onPointerDown = e => {
            if (bar.hidden) return
            const metrics = this.stageMetrics
            const geometry = this.#panScrollbarGeometry(axis, metrics)
            const startX = finiteNumber(e.clientX, 0)
            const startY = finiteNumber(e.clientY, 0)
            drag = {
                pointerId: e.pointerId,
                startClientX: startX,
                startClientY: startY,
                start: axis === 'x' ? metrics.panX : metrics.panY,
                max: geometry.overflow,
                track: geometry.track,
            }
            this.#notifyStageTransformStart()
            try { bar.setPointerCapture?.(e.pointerId) } catch { /* pointer may be inactive */ }
            e.preventDefault()
            e.stopPropagation()
        }
        const onPointerMove = e => {
            if (!drag || e.pointerId !== drag.pointerId || drag.max <= 0) return
            if (bar.hidden) {
                drag = null
                return
            }
            const client = axis === 'x'
                ? finiteNumber(e.clientX, drag.startClientX)
                : finiteNumber(e.clientY, drag.startClientY)
            const delta = client - (axis === 'x' ? drag.startClientX : drag.startClientY)
            const next = drag.start + (delta / drag.track) * drag.max
            if (axis === 'x') this.setStagePan(next, this.#panY)
            else this.setStagePan(this.#panX, next)
        }
        const end = e => {
            if (!drag) return
            if (e?.pointerId != null && e.pointerId !== drag.pointerId) return
            const pointerId = drag.pointerId
            drag = null
            try { bar.releasePointerCapture?.(pointerId) } catch { /* capture may already be lost */ }
        }
        bar.addEventListener('pointerdown', onPointerDown)
        bar.addEventListener('pointermove', onPointerMove)
        bar.addEventListener('pointerup', end)
        bar.addEventListener('pointercancel', end)
        bar.addEventListener('lostpointercapture', end)
        this.#panScrollbarCleanups.push(() => {
            end()
            bar.removeEventListener('pointerdown', onPointerDown)
            bar.removeEventListener('pointermove', onPointerMove)
            bar.removeEventListener('pointerup', end)
            bar.removeEventListener('pointercancel', end)
            bar.removeEventListener('lostpointercapture', end)
        })
    }
    #onWheel(e) {
        if (this.#hasExternalReflowInput()) return
        if (this.scrolled || this.#viewScale <= 1 || e.ctrlKey || e.metaKey) return
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 800 : 1
        const dx = finiteNumber(e.deltaX, 0) * unit
        const dy = finiteNumber(e.deltaY, 0) * unit
        if (!dx && !dy) return
        if (this.stageMetrics.maxPanX <= 0 && this.stageMetrics.maxPanY <= 0) return
        e.preventDefault()
        this.scrollStageBy(dx, dy)
    }
    get panScrollbarState() {
        const { maxPanX, maxPanY } = this.stageMetrics
        return { overflowX: maxPanX, overflowY: maxPanY }
    }
    setStagePan(panX, panY) {
        this.#panX = finiteNumber(panX, 0)
        this.#panY = finiteNumber(panY, 0)
        this.#clampStagePan()
    }
    resetStagePan() { this.setStagePan(0, 0) }
    scrollStageBy(dx, dy, notifyStart = true) {
        const safeDx = finiteNumber(dx, 0)
        const safeDy = finiteNumber(dy, 0)
        if (notifyStart && (safeDx || safeDy)) this.#notifyStageTransformStart()
        if (this.scrolled) {
            this.#scrollScrolledBy(safeDx, safeDy)
            return
        }
        this.setStagePan(this.#panX + safeDx, this.#panY + safeDy)
    }
    #scrollScrolledBy(dx, dy) {
        const container = this.#container
        if (!container) return
        const deltaX = finiteNumber(dx, 0) || 0
        const deltaY = finiteNumber(dy, 0) || 0
        const beforeLeft = finiteNumber(container.scrollLeft, 0)
        const beforeTop = finiteNumber(container.scrollTop, 0)
        try {
            if (typeof container.scrollBy === 'function') {
                container.scrollBy(deltaX, deltaY)
                const afterLeft = finiteNumber(container.scrollLeft, beforeLeft)
                const afterTop = finiteNumber(container.scrollTop, beforeTop)
                if (Math.abs(afterLeft - (beforeLeft + deltaX)) <= 1
                    && Math.abs(afterTop - (beforeTop + deltaY)) <= 1) {
                    return
                }
            }
        } catch { /* fall back to direct scroll offsets */ }
        container.scrollLeft = beforeLeft + deltaX
        container.scrollTop = beforeTop + deltaY
    }
    getStagePan() { return { x: this.#panX, y: this.#panY } }

    #setViewPosition(offset, animate = true) {
        const safeOffset = finiteNumber(offset, 0)
        const prev = this.#pageOffset
        this.#pageOffset = safeOffset
        const el = this.#view?.element
        if (el) {
            const vertical = this.#vertical
            // Use translate3d to force GPU layer promotion, preventing CPU
            // re-rasterization of large multi-column/image layouts on every
            // frame of the transition animation.
            el.style.transition = animate
                ? 'transform 0.3s cubic-bezier(0, 0, 0.58, 1)'
                : 'none'
            el.style.transform = vertical
                ? `translate3d(0, ${-safeOffset}px, 0)`
                : `translate3d(${-safeOffset}px, 0, 0)`
        }
        this.#updatePanScrollbars()
        this.dispatchEvent(new Event('scroll'))
    }
    scrollBy(dx, dy) {
        const delta = finiteNumber(this.#vertical ? dy : dx, 0)
        const [offset, a, b] = this.#scrollBounds ?? [0, 0, 0]
        const rtl = this.#rtl
        const min = rtl ? offset - b : offset - a
        const max = rtl ? offset + a : offset + b
        if (this.scrolled) {
            const element = this.#container
            const { scrollProp } = this
            const scale = finitePositive(this.#viewScale, 1)
            const current = finiteNumber(element[scrollProp], 0) / scale
            const next = Math.max(min, Math.min(max, current + delta))
            element[scrollProp] = next * scale
        } else {

            const next = Math.max(min, Math.min(max, finiteNumber(this.#pageOffset, 0) + delta))
            this.#setViewPosition(next, false)
        }
    }
    snap(vx, vy) {
        const velocity = this.#vertical ? vy : vx
        const [offset, a, b] = this.#scrollBounds
        const { start, end, pages, size } = this
        const min = Math.abs(offset) - a
        const max = Math.abs(offset) + b
        const d = velocity * (this.#rtl ? -size : size)
        const page = Math.floor(
            Math.max(min, Math.min(max, (start + end) / 2
                + (isNaN(d) ? 0 : d))) / size)

        this.#scrollToPage(page, 'snap').then(() => {
            const dir = page <= 0 ? -1 : page >= pages - 1 ? 1 : null
            if (dir) {
                const nextIndex = this.#adjacentIndex(dir)
                if (this.#canGoToIndex(nextIndex)) {
                    return this.#goTo({
                        index: nextIndex,
                        anchor: dir < 0 ? () => 1 : () => 0,
                    })
                }
            }
        }).catch(err => {
            console.warn('[foliate paginator] snap error', err)
        })
    }
    #notifyStageTransformStart(detail = null) {
        const init = {
            bubbles: true,
            composed: true,
        }
        if (detail) init.detail = detail
        this.dispatchEvent(new CustomEvent('stage-transform-start', init))
    }
    #emitZoomRequest(zoomPercent, focal = null) {
        if (typeof zoomPercent !== 'number' || !Number.isFinite(zoomPercent)) return
        const currentPercent = Math.round(finitePositive(this.#viewScale, 1) * 100)
        if (Math.round(zoomPercent) === currentPercent) {
            this.#pendingFocal = null
            return
        }
        const hasFocal = focal
            && typeof focal.x === 'number' && Number.isFinite(focal.x)
            && typeof focal.y === 'number' && Number.isFinite(focal.y)
        const detail = { zoomPercent }
        if (hasFocal) {
            detail.focalX = focal.x
            detail.focalY = focal.y
            this.#pendingFocal = {
                x: focal.x,
                y: focal.y,
                targetScale: finitePositive(zoomPercent / 100, 0),
                stageNotified: true,
                oldScale: finitePositive(this.#viewScale, 1),
                oldPanX: this.#panX,
                oldPanY: this.#panY,
                oldScrollLeft: finiteNumber(this.#container?.scrollLeft, 0),
                oldScrollTop: finiteNumber(this.#container?.scrollTop, 0),
                oldOffsetX: this.#scaleOffsetX,
                oldOffsetY: this.#scaleOffsetY,
                time: gestureNow(),
            }
        } else {
            this.#pendingFocal = null
        }
        this.dispatchEvent(new CustomEvent('view-zoom-request', {
            detail,
            bubbles: true,
            composed: true,
        }))
    }
    #notifyGestureStart(state) {
        if (!state || state.stageNotified) return
        state.stageNotified = true
        this.#notifyStageTransformStart()
    }
    #handleTap(x, y, focal = null) {
        if (this.#inkTool !== 'none') return false
        const now = gestureNow()
        const previous = this.#lastTap
        if (previous) {
            const distance = Math.hypot(x - previous.x, y - previous.y)
            if (now - previous.time <= DOUBLE_TAP_DELAY
                && distance <= DOUBLE_TAP_DISTANCE) {
                this.#lastTap = null
                const currentPercent = Math.round(finitePositive(this.#viewScale, 1) * 100)
                const targetPercent = currentPercent === 100 ? 130 : 100
                this.#notifyStageTransformStart()
                this.#emitZoomRequest(targetPercent, focal)
                return true
            }
        }
        this.#lastTap = { time: now, x, y }
        return false
    }
    #eventSourceDoc(event) {
        const current = event?.currentTarget
        if (current && current !== this && current.nodeType === 9) return current
        return null
    }
    #frameRectFor(sourceDoc) {
        if (!sourceDoc) return null
        try {
            const frame = sourceDoc?.defaultView?.frameElement
            const frameRect = typeof frame?.getBoundingClientRect === 'function'
                ? frame.getBoundingClientRect()
                : null
            if (!frameRect) return null
            const hasFrameRect = finiteNumber(frameRect.width, 0) !== 0
                || finiteNumber(frameRect.height, 0) !== 0
                || finiteNumber(frameRect.left, 0) !== 0
                || finiteNumber(frameRect.top, 0) !== 0
            return hasFrameRect ? frameRect : null
        } catch {
            return null
        }
    }
    #toStageVisualPoint(point, sourceDoc = null) {
        const scale = finitePositive(this.#viewScale, 1)
        const container = this.#container
        if (sourceDoc) {
            const containerRect = container?.getBoundingClientRect?.()
            const frameRect = this.#frameRectFor(sourceDoc)
            if (frameRect) {
                return {
                    x: finiteNumber(frameRect.left, 0)
                        - finiteNumber(containerRect?.left, 0)
                        + point.x * scale,
                    y: finiteNumber(frameRect.top, 0)
                        - finiteNumber(containerRect?.top, 0)
                        + point.y * scale,
                }
            }
            if (this.scrolled) {
                return {
                    x: point.x * scale - finiteNumber(container?.scrollLeft, 0),
                    y: point.y * scale - finiteNumber(container?.scrollTop, 0),
                }
            }
            const metrics = this.stageMetrics
            return {
                x: point.x * scale - metrics.panX,
                y: point.y * scale - metrics.panY,
            }
        }
        const containerRect = container?.getBoundingClientRect?.()
        return {
            x: point.x - finiteNumber(containerRect?.left, 0),
            y: point.y - finiteNumber(containerRect?.top, 0),
        }
    }
    #pointerToViewportPoint(event, sourceDoc = null) {
        const point = {
            x: readTouchCoordinate(event?.clientX, event?.screenX),
            y: readTouchCoordinate(event?.clientY, event?.screenY),
        }
        return this.#toStageVisualPoint(point, sourceDoc)
    }
    #selectionEdgePanDelta(pointer) {
        if (!pointer) return { dx: 0, dy: 0 }
        const metrics = this.stageMetrics
        const containerRect = this.#container?.getBoundingClientRect?.()
        const width = finitePositive(containerRect?.width, finitePositive(metrics.width, 1))
        const height = finitePositive(containerRect?.height, finitePositive(metrics.height, 1))
        const edgeX = Math.min(SELECTION_AUTO_PAN_EDGE, width / 2)
        const edgeY = Math.min(SELECTION_AUTO_PAN_EDGE, height / 2)
        let dx = 0
        if (pointer.x <= edgeX) dx = -SELECTION_AUTO_PAN_STEP
        else if (pointer.x >= width - edgeX) dx = SELECTION_AUTO_PAN_STEP
        let dy = 0
        if (pointer.y <= edgeY) dy = -SELECTION_AUTO_PAN_STEP
        else if (pointer.y >= height - edgeY) dy = SELECTION_AUTO_PAN_STEP
        return { dx, dy }
    }
    #hasExternalSelectionRange(sel) {
        return Boolean(sel && sel.rangeCount > 0 && !sel.isCollapsed)
    }
    #checkExternalSelectionPageTurn(range, sel) {
        const selRange = sel.getRangeAt(0)
        const backward = selectionIsBackward(sel)
        if (backward && selRange.compareBoundaryPoints(Range.START_TO_START, range) < 0)
            void this.prev()
        else if (!backward && selRange.compareBoundaryPoints(Range.END_TO_END, range) > 0)
            void this.next()
    }
    #externalSelectionPageTurnIfAllowed() {
        if (this.scrolled) return
        const sel = this.#view?.document?.getSelection?.()
        const range = this.#lastVisibleRange
        if (!range || !sel?.rangeCount) return
        this.#externalSelectionCheckPageTurn(range, sel)
    }
    #externalSelectionPanRoomNow() {
        return this.scrolled
            ? 0
            : Math.max(this.stageMetrics.maxPanX, this.stageMetrics.maxPanY)
    }
    #stopExternalSelectionAutoPan() {
        if (this.#externalSelectionAutoPanFrame != null) {
            try {
                cancelAnimationFrame?.(this.#externalSelectionAutoPanFrame)
            } catch { /* ignore frame cancellation */ }
            this.#externalSelectionAutoPanFrame = null
        }
    }
    #externalSelectionAutoPanTick() {
        this.#externalSelectionAutoPanFrame = null
        if (!this.#externalSelectionActive || !this.#externalSelectionPointer) return
        const sel = this.#view?.document?.getSelection?.()
        if (!this.#hasExternalSelectionRange(sel)) return
        const pointerType = this.#externalSelectionPointerType
        const edgeAction = shouldAutoPanSelectionEdge({
            pointerType,
            panRoom: this.#externalSelectionPanRoomNow(),
        })
        if (edgeAction !== 'pan') {
            if (edgeAction === 'page-turn' && pointerType !== 'touch') {
                this.#externalSelectionPageTurnIfAllowed()
            }
            return
        }
        const delta = this.#selectionEdgePanDelta(this.#externalSelectionPointer)
        if (!delta.dx && !delta.dy) return
        if (!this.#externalSelectionAutoPanNotified) {
            this.#externalSelectionAutoPanNotified = true
            this.#notifyStageTransformStart(
                this.#hasExternalReflowInput() ? { reflowZoom: true } : null,
            )
        }
        const before = this.stageMetrics
        this.scrollStageBy(delta.dx, delta.dy, false)
        const after = this.stageMetrics
        if (after.panX === before.panX && after.panY === before.panY) {
            if (pointerType !== 'touch') this.#externalSelectionPageTurnIfAllowed()
            return
        }
        this.#externalSelectionAutoPanFrame = requestAnimationFrame(
            () => this.#externalSelectionAutoPanTick(),
        )
    }
    #updateExternalSelectionAutoPan(allowPageTurn = true) {
        this.#stopExternalSelectionAutoPan()
        const sel = this.#view?.document?.getSelection?.()
        if (!this.#externalSelectionActive || !this.#hasExternalSelectionRange(sel)
            || !this.#externalSelectionPointer) return
        const pointerType = this.#externalSelectionPointerType
        const edgeAction = shouldAutoPanSelectionEdge({
            pointerType,
            panRoom: this.#externalSelectionPanRoomNow(),
        })
        if (edgeAction === 'page-turn') {
            if (allowPageTurn && pointerType !== 'touch') {
                this.#externalSelectionPageTurnIfAllowed()
            }
            return
        }
        if (edgeAction !== 'pan') return
        const delta = this.#selectionEdgePanDelta(this.#externalSelectionPointer)
        if (!delta.dx && !delta.dy) return
        this.#externalSelectionAutoPanFrame = requestAnimationFrame(
            () => this.#externalSelectionAutoPanTick(),
        )
    }
    updateExternalSelectionPointer(clientX, clientY, pointerType = 'mouse') {
        if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return false
        const type = pointerType === 'touch'
            ? 'touch'
            : pointerType === 'pen' ? 'pen' : 'mouse'
        this.#externalSelectionActive = true
        this.#externalSelectionPointerType = type
        this.#externalSelectionPointer = this.#toStageVisualPoint(
            { x: clientX, y: clientY },
            null,
        )
        this.#updateExternalSelectionAutoPan(true)
        return true
    }
    endExternalSelectionPointer() {
        this.#externalSelectionActive = false
        this.#externalSelectionPointerType = 'mouse'
        this.#externalSelectionPointer = null
        this.#externalSelectionAutoPanNotified = false
        this.#stopExternalSelectionAutoPan()
        this.#externalSelectionCheckPageTurn.cancel?.()
    }
    applyExternalScrollProgress(detail) {
        if (!this.scrolled) return false
        const container = this.#container
        if (!container) return false
        const prop = this.scrollProp
        const supplied = prop === 'scrollLeft' ? detail?.left : detail?.top
        const readingOffset = typeof supplied === 'number' && Number.isFinite(supplied)
            ? supplied
            : finiteNumber(container[prop], 0)
        const last = this.#lastReadingScroll
        if (last !== null && Math.abs(readingOffset - last) <= 0.5) return false
        this.#lastReadingScroll = readingOffset
        this.#afterScroll('scroll')
        return true
    }
    handleExternalSwipe({
        dx = 0,
        dy = 0,
        elapsed = 0,
        width = 0,
        velocityX = null,
        velocityY = null,
    } = {}) {
        if (this.scrolled || !this.#view || this.#viewScale > 1) return false
        const scale = finitePositive(this.#viewScale, 1)
        const primary = this.#vertical ? finiteNumber(dy, 0) : finiteNumber(dx, 0)
        const logicalPrimary = primary / scale
        const pageSize = finitePositive(
            this.size,
            finitePositive(width, 0) / scale,
        )
        if (!(pageSize > 0)) return false
        const duration = finiteNumber(elapsed, 0)
        const recentPrimaryVelocity = this.#vertical ? velocityY : velocityX
        const hasRecentVelocity = typeof recentPrimaryVelocity === 'number'
            && Number.isFinite(recentPrimaryVelocity)
        const logicalVelocity = hasRecentVelocity
            ? recentPrimaryVelocity / scale
            : duration > 0 ? -logicalPrimary / duration : 0
        const displaced = Math.abs(logicalPrimary) > pageSize * 0.2
        const flicked = Math.abs(logicalVelocity) > 0.15
        if (!displaced && !flicked) {
            if (this.pages > 0) this.#scrollToPage(this.page, 'snap')
            return false
        }
        const effective = Math.abs(logicalVelocity) > 0.05
            ? logicalVelocity
            : (this.#rtl ? logicalPrimary : -logicalPrimary) > 0 ? 0.5 : -0.5
        if (this.#vertical) this.snap(0, effective)
        else this.snap(effective, 0)
        return true
    }
    #midPoint(touches) {
        const first = touches?.[0]
        const second = touches?.[1]
        if (!first || !second) return { x: 0, y: 0 }
        const a = getTouchPoint(first)
        const b = getTouchPoint(second)
        return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    }
    #gestureDistance(touches) {
        const first = touches?.[0]
        const second = touches?.[1]
        if (!first || !second) return 0
        const a = getTouchPoint(first)
        const b = getTouchPoint(second)
        return Math.hypot(a.x - b.x, a.y - b.y)
    }
    #startPinch(touches, sourceDoc = null) {
        const previous = this.#gesture
        if (previous?.kind === 'single' && !this.scrolled && this.#touchScrolled) {
            this.#touchScrolled = false
            void this.#scrollToPage(this.page, 'snap')
        }
        this.#lastTap = null
        this.#pendingFocal = null
        const mid = this.#midPoint(touches)
        const startDistance = this.#gestureDistance(touches)
        this.#gesture = {
            kind: 'pinch',
            startDistance,
            lastDistance: startDistance,
            startScale: finitePositive(this.#viewScale, 1),
            sourceDoc,
            lastMidRaw: mid,
            lastMidVisual: this.#toStageVisualPoint(mid, sourceDoc),
            stageNotified: false,
            pendingZoom: null,
            zoomFrame: null,
        }
        this.#touchScrolled = false
        this.#notifyGestureStart(this.#gesture)
    }
    #clearPinchZoom(gesture) {
        if (!gesture || gesture.kind !== 'pinch') return
        if (gesture.zoomFrame != null) {
            try {
                cancelAnimationFrame?.(gesture.zoomFrame)
            } catch { /* ignore frame cancellation */ }
            gesture.zoomFrame = null
        }
        gesture.pendingZoom = null
    }
    #schedulePinchZoomRequest(gesture, zoomPercent, focal) {
        if (!gesture || typeof zoomPercent !== 'number' || !Number.isFinite(zoomPercent)) return
        const currentPercent = Math.round(finitePositive(this.#viewScale, 1) * 100)
        if (Math.round(zoomPercent) === currentPercent) {
            this.#clearPinchZoom(gesture)
            this.#pendingFocal = null
            return
        }
        if (gesture.pendingZoom && gesture.pendingZoom.zoomPercent === zoomPercent) {
            gesture.pendingZoom.focal = focal
            return
        }
        gesture.pendingZoom = { zoomPercent, focal }
        if (gesture.zoomFrame != null) return
        gesture.zoomFrame = requestAnimationFrame(() => {
            if (!gesture) return
            gesture.zoomFrame = null
            const pending = gesture.pendingZoom
            gesture.pendingZoom = null
            if (!pending) return
            this.#emitZoomRequest(pending.zoomPercent, pending.focal)
        })
    }
    #cancelPinchZoom(gesture) {
        this.#clearPinchZoom(gesture)
    }
    #flushPinchZoom(gesture) {
        if (!gesture || gesture.kind !== 'pinch') return
        const pending = gesture.pendingZoom
        if (gesture.zoomFrame != null) {
            try {
                cancelAnimationFrame?.(gesture.zoomFrame)
            } catch { /* ignore frame cancellation */ }
            gesture.zoomFrame = null
        }
        gesture.pendingZoom = null
        if (!pending) return
        const currentPercent = Math.round(finitePositive(this.#viewScale, 1) * 100)
        if (Math.round(pending.zoomPercent) === currentPercent) {
            this.#pendingFocal = null
            return
        }
        this.#emitZoomRequest(pending.zoomPercent, pending.focal)
    }
    #cancelActiveGesture() {
        this.#cancelPinchZoom(this.#gesture)
        this.#pendingFocal = null
        this.#gesture = null
        this.#touchScrolled = false
    }
    #hasActiveSelection() {
        const sel = this.#view?.document?.getSelection?.()
        return Boolean(sel && !sel.isCollapsed && sel.toString().trim().length > 0)
    }
    #panStageFromTouch(state, dx, dy) {
        const metrics = this.stageMetrics
        const requestedX = -dx
        const requestedY = -dy
        const beforeX = metrics.panX
        const beforeY = metrics.panY
        this.scrollStageBy(requestedX, requestedY, false)
        const after = this.stageMetrics
        const appliedX = after.panX - beforeX
        const appliedY = after.panY - beforeY
        const requestedPrimary = this.#vertical ? requestedY : requestedX
        const appliedPrimary = this.#vertical ? appliedY : appliedX
        const blockedPrimary = requestedPrimary - appliedPrimary
        if (Math.abs(blockedPrimary) > 0.01) {
            if (state.boundaryPrimary !== 0
                && Math.sign(state.boundaryPrimary) !== Math.sign(blockedPrimary)) {
                state.boundaryPrimary = 0
            }
            state.boundaryPrimary += blockedPrimary
        } else if (Math.abs(appliedPrimary) > 0.01) {
            state.boundaryPrimary = 0
        }
    }
    #onTouchStart(e) {
        if (this.#hasExternalReflowInput()) return
        const touches = touchList(e).length > 0 ? touchList(e) : changedTouchList(e)
        const sourceDoc = this.#eventSourceDoc(e)
        if (touches.length === 1) this.#pendingFocal = null
        if (touches.length >= 2) {
            this.#startPinch(touches, sourceDoc)
            e.preventDefault?.()
            return
        }
        if (touches.length !== 1) return
        const point = getTouchPoint(touches[0])
        const startVisual = this.#toStageVisualPoint(point, sourceDoc)
        this.#touchScrolled = false
        this.#gesture = {
            kind: 'single',
            startX: point.x, startY: point.y,
            x: point.x, y: point.y,
            startVisualX: startVisual.x, startVisualY: startVisual.y,
            visualX: startVisual.x, visualY: startVisual.y,
            t: eventTime(e),
            startedAt: gestureNow(),
            sourceDoc,
            vx: 0, vy: 0,
            // Accumulated displacement from start of gesture
            totalDx: 0, totalDy: 0,
            // Axis locked once determined ('h' = horizontal, 'v' = vertical, null = undecided)
            axis: null,
            moved: false,
            panned: false,
            pinched: false,
            boundaryPrimary: 0,
            stageNotified: false,
        }
    }
    #onTouchMove(e) {
        if (this.#hasExternalReflowInput()) return
        const touches = touchList(e).length > 0 ? touchList(e) : changedTouchList(e)
        if (touches.length >= 2) {
            const sourceDoc = this.#eventSourceDoc(e) ?? this.#gesture?.sourceDoc ?? null
            let gesture = this.#gesture
            if (!gesture || gesture.kind !== 'pinch') {
                this.#startPinch(touches, sourceDoc)
                gesture = this.#gesture
            }
            const midRaw = this.#midPoint(touches)
            const midVisual = this.#toStageVisualPoint(midRaw, sourceDoc)
            let panDx
            let panDy
            if (sourceDoc && !this.#frameRectFor(sourceDoc)) {
                const scale = finitePositive(this.#viewScale, 1)
                panDx = (midRaw.x - finiteNumber(gesture.lastMidRaw?.x, midRaw.x)) * scale
                panDy = (midRaw.y - finiteNumber(gesture.lastMidRaw?.y, midRaw.y)) * scale
            } else {
                panDx = midVisual.x - finiteNumber(gesture.lastMidVisual?.x, midVisual.x)
                panDy = midVisual.y - finiteNumber(gesture.lastMidVisual?.y, midVisual.y)
            }
            gesture.lastMidRaw = midRaw
            gesture.lastMidVisual = midVisual
            if (panDx || panDy) {
                this.#notifyGestureStart(gesture)
                if (this.scrolled) this.#scrollScrolledBy(-panDx, -panDy)
                else this.scrollStageBy(-panDx, -panDy, false)
            }
            const distance = this.#gestureDistance(touches)
            if (!(gesture.startDistance > 0)) {
                gesture.startDistance = distance
                gesture.lastDistance = distance
                gesture.startScale = finitePositive(this.#viewScale, 1)
            } else if (distance > 0
                && Math.abs(distance - finiteNumber(gesture.lastDistance, gesture.startDistance))
                    > PINCH_DISTANCE_EPSILON) {
                gesture.lastDistance = distance
                const nextPercent = Math.round(
                    gesture.startScale * (distance / gesture.startDistance) * 100)
                this.#schedulePinchZoomRequest(gesture, nextPercent, midVisual)
            }
            e.preventDefault?.()
            return
        }
        if (this.#gesture?.kind === 'pinch') return
        const state = this.#gesture
        if (!state || state.kind !== 'single') return
        if (state.pinched) return
        if (globalThis.visualViewport && globalThis.visualViewport.scale > 1) {
            state.pinched = true
            return
        }

        // Bail immediately if user has active text selection (highlight drag)
        if (this.#hasActiveSelection()) {
            if (this.#touchScrolled) {
                this.#touchScrolled = false
                this.#scrollToPage(this.page, 'snap')
            }
            return
        }

        const touch = touches[0] ?? changedTouchList(e)[0]
        if (!touch) return
        const point = getTouchPoint(touch)
        const sourceDoc = this.#eventSourceDoc(e) ?? state.sourceDoc ?? null
        const visualPoint = this.#toStageVisualPoint(point, sourceDoc)
        const x = point.x, y = point.y
        const prevX = state.x, prevY = state.y
        const dt = eventTime(e) - state.t
        const absStartDx = Math.abs(state.startX - x)
        const absStartDy = Math.abs(state.startY - y)
        const totalDx = x - state.startX
        const totalDy = y - state.startY

        // If finger was held for >200ms with negligible movement, consider it a text selection hold
        if (!state.axis && dt > 200 && Math.hypot(state.startX - x, state.startY - y) < 10) {
            state.axis = 'hold'
            return
        }
        if (state.axis === 'hold') return

        // Determine axis lock on intentional movement past 10px with dominance
        if (!state.axis) {
            if (absStartDx > 10 && absStartDx > absStartDy) {
                state.axis = 'h'
            } else if (absStartDy > 10 && absStartDy > absStartDx) {
                state.axis = 'v'
            }
        }

        if (this.scrolled) {
            if (finitePositive(this.#viewScale, 1) === 1) {
                // Native scrolling owns single-finger 100% scroll gestures.
                if (!state.moved
                    && Math.max(absStartDx, absStartDy) > TAP_MOVE_THRESHOLD) {
                    state.moved = true
                }
                return
            }
            if (!state.moved) {
                const visualStartDx = Math.abs(visualPoint.x - finiteNumber(state.startVisualX, visualPoint.x))
                const visualStartDy = Math.abs(visualPoint.y - finiteNumber(state.startVisualY, visualPoint.y))
                if (Math.max(visualStartDx, visualStartDy) <= 10) return
                state.moved = true
            }
            const prevVisualX = finiteNumber(state.visualX, visualPoint.x)
            const prevVisualY = finiteNumber(state.visualY, visualPoint.y)
            const moveDx = visualPoint.x - prevVisualX
            const moveDy = visualPoint.y - prevVisualY
            state.visualX = visualPoint.x
            state.visualY = visualPoint.y
            state.x = x
            state.y = y
            state.t = eventTime(e)
            state.totalDx = totalDx
            state.totalDy = totalDy
            if (moveDx || moveDy) {
                e.preventDefault?.()
                this.#notifyGestureStart(state)
                state.panned = true
                this.#scrollScrolledBy(-moveDx, -moveDy)
            }
            return
        }

        if (this.#viewScale > 1) {
            if (!state.moved) {
                const visualStartDx = Math.abs(visualPoint.x - finiteNumber(state.startVisualX, visualPoint.x))
                const visualStartDy = Math.abs(visualPoint.y - finiteNumber(state.startVisualY, visualPoint.y))
                if (Math.max(visualStartDx, visualStartDy) <= 10) return
                state.moved = true
            }
            const prevVisualX = finiteNumber(state.visualX, visualPoint.x)
            const prevVisualY = finiteNumber(state.visualY, visualPoint.y)
            const moveDx = visualPoint.x - prevVisualX
            const moveDy = visualPoint.y - prevVisualY
            const moveDt = eventTime(e) - state.t
            state.visualX = visualPoint.x
            state.visualY = visualPoint.y
            state.x = x
            state.y = y
            state.t = eventTime(e)
            state.totalDx = totalDx
            state.totalDy = totalDy
            if (moveDt > 0) {
                const alpha = 0.7
                state.vx = alpha * ((prevVisualX - visualPoint.x) / moveDt)
                    + (1 - alpha) * (state.vx || 0)
                state.vy = alpha * ((prevVisualY - visualPoint.y) / moveDt)
                    + (1 - alpha) * (state.vy || 0)
            }
            if (moveDx || moveDy) {
                e.preventDefault?.()
                this.#notifyGestureStart(state)
                state.panned = true
                this.#panStageFromTouch(state, moveDx, moveDy)
            }
            return
        }

        // At 100% Paged flow, preserve the existing rubberband/live-drag/snap path.
        if (state.axis !== 'h') return
        e.preventDefault?.()
        const prevVisualX = finiteNumber(state.visualX, visualPoint.x)
        const prevVisualY = finiteNumber(state.visualY, visualPoint.y)
        const visualTotalDx = visualPoint.x - finiteNumber(state.startVisualX, visualPoint.x)
        const visualTotalDy = visualPoint.y - finiteNumber(state.startVisualY, visualPoint.y)
        const dx = prevVisualX - visualPoint.x
        const dy = prevVisualY - visualPoint.y
        if (dt > 0) {
            const alpha = 0.7
            state.vx = alpha * (dx / dt) + (1 - alpha) * (state.vx || 0)
            state.vy = alpha * (dy / dt) + (1 - alpha) * (state.vy || 0)
        }
        state.visualX = visualPoint.x
        state.visualY = visualPoint.y
        state.totalDx = visualTotalDx
        state.totalDy = visualTotalDy
        state.x = x
        state.y = y
        state.t = eventTime(e)
        state.moved = true
        this.#notifyGestureStart(state)

        // Real-time 1:1 finger tracking: translate the view under the finger
        // Apply rubberband resistance factor when overscrolling at chapter edges
        const [offset, a, b] = this.#scrollBounds ?? [this.#pageOffset, this.size, this.size]
        const scale = finitePositive(this.#viewScale, 1)
        const rawDelta = (this.#rtl ? state.totalDx : -state.totalDx) / scale
        const atBoundary = (rawDelta < 0 && a === 0) || (rawDelta > 0 && b === 0)
        const delta = atBoundary ? rawDelta * 0.3 : rawDelta
        const next = Math.max(
            this.#rtl ? offset - b : offset - a,
            Math.min(
                this.#rtl ? offset + a : offset + b,
                offset + delta,
            ),
        )
        this.#setViewPosition(next, false)
        this.#touchScrolled = true
    }
    #onTouchEnd(e) {
        if (this.#hasExternalReflowInput()) return
        const gesture = this.#gesture
        const wasScrolled = this.#touchScrolled
        this.#touchScrolled = false
        const remainingTouches = touchList(e)
        if (gesture?.kind === 'pinch') {
            // Only cancel the pinch when fewer than two touches remain.
            if (remainingTouches.length >= 2) return
            this.#flushPinchZoom(gesture)
            this.#gesture = null
            return
        }
        this.#gesture = null
        if (!gesture) return

        const changed = changedTouchList(e)
        const endedTouch = changed[0] ?? remainingTouches[0]
        const endPoint = endedTouch ? getTouchPoint(endedTouch) : { x: gesture.x, y: gesture.y }
        const sourceDoc = this.#eventSourceDoc(e) ?? gesture.sourceDoc ?? null
        const totalDx = endPoint.x - gesture.startX
        const totalDy = endPoint.y - gesture.startY
        const duration = gestureNow() - gesture.startedAt
        const hasSelection = this.#hasActiveSelection()
        const isTap = !gesture.pinched
            && !gesture.moved
            && gesture.axis === null
            && Math.abs(totalDx) <= TAP_MOVE_THRESHOLD
            && Math.abs(totalDy) <= TAP_MOVE_THRESHOLD
            && duration <= TAP_DURATION_THRESHOLD
            && !hasSelection

        if (isTap) {
            this.#handleTap(
                endPoint.x,
                endPoint.y,
                this.#toStageVisualPoint(endPoint, sourceDoc),
            )
            return
        }
        this.#lastTap = null

        // If user had active text selection, restore page position if it was touched
        if (hasSelection) {
            if (!this.scrolled && wasScrolled) {
                this.#scrollToPage(this.page, 'snap')
            }
            return
        }

        if (this.scrolled) return

        if (this.#viewScale > 1) {
            if (gesture.boundaryPrimary) {
                const scale = finitePositive(this.#viewScale, 1)
                const threshold = Math.max(24, this.size * 0.2 * scale)
                if (Math.abs(gesture.boundaryPrimary) > threshold) {
                    const forward = gesture.boundaryPrimary * (this.#rtl ? -1 : 1) > 0
                    if (forward) void this.next()
                    else void this.prev()
                }
            }
            return
        }

        // If gesture was not a horizontal swipe, snap back to current page if scrolled
        if (gesture.axis !== 'h') {
            if (wasScrolled) {
                this.#scrollToPage(this.page, 'snap')
            }
            return
        }

        requestAnimationFrame(() => {
            if (globalThis.visualViewport && Math.abs(globalThis.visualViewport.scale - 1) > 0.05) return
            const state = gesture
            const size = this.size
            const scale = finitePositive(this.#viewScale, 1)
            // Commit the page turn if:
            //   - displacement exceeded 20% of screen width (smooth thumb drag completion), OR
            //   - flick velocity exceeded 0.15 px/ms (quick swipe)
            const totalDx = finiteNumber(state.totalDx, 0)
            const velocity = finiteNumber(state.vx, 0)
            const logicalDx = totalDx / scale
            const logicalVelocity = velocity / scale
            const displaced = Math.abs(logicalDx) > size * 0.2
            const flicked = Math.abs(logicalVelocity) > 0.15
            if (displaced || flicked) {
                // Use velocity for snap direction; fall back to displacement direction
                const effectiveVx = Math.abs(logicalVelocity) > 0.05
                    ? logicalVelocity
                    : (this.#rtl ? logicalDx : -logicalDx) > 0 ? 0.5 : -0.5
                this.snap(effectiveVx, finiteNumber(state.vy, 0) / scale)
            } else {
                // Snap back to current page
                this.#scrollToPage(this.page, 'snap')
            }
        })
    }
    #onTouchCancel() {
        if (this.#hasExternalReflowInput()) return
        this.#cancelActiveGesture()
        this.#lastTap = null
    }

    #getRectMapper() {
        if (this.scrolled) {
            const size = this.viewSize
            const margin = this.#margin
            return this.#vertical
                ? ({ left, right }) =>
                    ({ left: size - right - margin, right: size - left - margin })
                : ({ top, bottom }) => ({ left: top + margin, right: bottom + margin })
        }
        const pxSize = this.pages * this.size
        return this.#rtl
            ? ({ left, right }) =>
                ({ left: pxSize - right, right: pxSize - left })
            : this.#vertical
                ? ({ top, bottom }) => ({ left: top, right: bottom })
                : f => f
    }
    async #scrollToRect(rect, reason, preservePan = false, centerTarget = !preservePan) {
        if (!rect) return
        if (this.scrolled) {
            if (!(this.viewSize > 0)) return this.#scrollTo(0, reason)
            const mapped = this.#getRectMapper()(rect)
            const offset = finiteNumber(mapped?.left, 0) - finiteNumber(this.#margin, 0)
            return this.#scrollTo(offset, reason)
        }
        const mapped = this.#getRectMapper()(rect)
        const offset = finiteNumber(mapped?.left, 0)
        const rawPage = Math.floor(offset / (this.size || 1)) + (this.#rtl ? -1 : 1)
        const maxPage = Math.max(1, this.pages > 2 ? this.pages - 2 : 1)
        const targetPage = Math.max(1, Math.min(rawPage, maxPage))
        await this.#scrollToPage(targetPage, reason, undefined, !preservePan)
        if (this.#viewScale > 1 && !preservePan && centerTarget) {
            const metrics = this.stageMetrics
            const scale = finitePositive(this.#viewScale, 1)
            const pageSize = finitePositive(this.size, 1)
            // #getRectMapper maps rects into logical page-reading coordinates.
            // Each page spans one viewport-sized range; the padding page before
            // content is at index 0 for LTR/vertical and after content for RTL.
            const pageStart = (targetPage + (this.#rtl ? 1 : -1)) * pageSize
            const readingBase = finiteNumber(mapped?.left, 0) - pageStart
            let baseX = 0
            let baseY = 0
            if (this.#rtl) {
                // RTL reading coordinates run right-to-left physically: the
                // page start is the right edge of the viewport.
                baseX = pageSize - readingBase
                baseY = finiteNumber(rect.top, 0)
            } else if (this.#vertical) {
                baseX = finiteNumber(rect.left, 0)
                baseY = readingBase
            } else {
                baseX = readingBase
                baseY = finiteNumber(rect.top, 0)
            }
            const targetX = Math.max(0, baseX * scale)
            const targetY = Math.max(0, baseY * scale)
            this.setStagePan(
                targetX - metrics.width / 2,
                targetY - metrics.height / 2,
            )
        }
        return
    }
    async #scrollTo(offset, reason, smooth) {
        const { size } = this
        const scrolled = this.scrolled
        const scale = finitePositive(this.#viewScale, 1)
        const logicalTarget = finiteNumber(offset, 0)
        const signedTarget = scrolled && this.#vertical ? -logicalTarget : logicalTarget
        const target = scrolled ? signedTarget * scale : signedTarget

        const cur = () => scrolled
            ? finiteNumber(this.#container[this.scrollProp], 0)
            : finiteNumber(this.#pageOffset, 0)
        const apply = (x, animate = true) => {
            const safeX = finiteNumber(x, 0)
            if (scrolled) {
                this.#container[this.scrollProp] = safeX
                this.#syncReadingScroll()
            } else this.#setViewPosition(safeX, animate)
        }
        if (cur() === target) {
            this.#scrollBounds = [signedTarget, this.atStart ? 0 : size, this.atEnd ? 0 : size]
            if (scrolled) this.#syncReadingScroll()
            this.#afterScroll(reason)

            if (!scrolled) apply(target, false)
            return
        }

        if ((reason === 'snap' || smooth) && this.hasAttribute('animated')) return animate(
            cur(), target, 300, easeOutQuad,
            x => apply(x, false),
        ).then(() => {
            this.#scrollBounds = [signedTarget, this.atStart ? 0 : size, this.atEnd ? 0 : size]
            this.#afterScroll(reason)
        })
        else {
            apply(target, reason === 'snap' || reason === 'page' || Boolean(smooth))
            this.#scrollBounds = [signedTarget, this.atStart ? 0 : size, this.atEnd ? 0 : size]
            this.#afterScroll(reason)
        }
    }
    async #scrollToPage(page, reason, smooth, resetPan = true) {
        if (resetPan) this.resetStagePan()
        const safePage = finiteNumber(page, 1)
        const offset = this.size * (this.#rtl ? -safePage : safePage)
        return this.#scrollTo(offset, reason, smooth)
    }
    async scrollToAnchor(anchor, select) {
        return this.#scrollToAnchor(anchor, select ? 'selection' : 'navigation')
    }
    async #scrollToAnchor(anchor, reason = 'anchor', preservePan = false, centerTarget = !preservePan) {
        if (typeof anchor === 'function') this.#anchor = anchor
        else if (typeof this.#anchor !== 'function') this.#anchor = anchor
        const resolvedAnchor = typeof anchor === 'function' && this.#view?.document
            ? anchor(this.#view.document)
            : anchor

        // if anchor is a fraction / numeric position
        if (typeof resolvedAnchor === 'number') {
            if (this.scrolled) {
                await this.#scrollTo(finiteNumber(resolvedAnchor, 0) * this.viewSize, reason)
                return
            }
            const { pages } = this
            if (!pages || pages < 3) {
                await this.#scrollToPage(1, reason, undefined, !preservePan)
                return
            }
            const textPages = pages - 2
            const newPage = textPages > 1 ? Math.round(resolvedAnchor * (textPages - 1)) : 0
            await this.#scrollToPage(
                Math.max(1, Math.min(newPage + 1, pages - 2)),
                reason, undefined, !preservePan)
            return
        }

        const target = uncollapse(resolvedAnchor)
        const rects = target?.getClientRects?.()
        // if anchor is an element or a range
        if (rects) {
            // when the start of the range is immediately after a hyphen in the
            // previous column, there is an extra zero width rect in that column
            let rect = Array.from(rects)
                .find(r => r.width > 0 && r.height > 0) || rects[0]
            if (!rect && resolvedAnchor) {
                const el = resolvedAnchor.nodeType === 1
                    ? resolvedAnchor
                    : resolvedAnchor.commonAncestorContainer?.nodeType === 1
                        ? resolvedAnchor.commonAncestorContainer
                        : resolvedAnchor.commonAncestorContainer?.parentElement
                if (el) {
                    const elRects = el.getClientRects()
                    rect = Array.from(elRects).find(r => r.width > 0 && r.height > 0) || elRects[0]
                }
            }
            if (rect) {
                await this.#scrollToRect(rect, reason, preservePan, centerTarget)
                return
            }
        }
        // Fallback for unmeasurable range/element anchor: show first page of section
        await this.#scrollToPage(1, reason, undefined, !preservePan)
    }
    #getVisibleRange() {
        const doc = this.#view?.document
        if (!doc?.body) return null
        if (!(this.viewSize > 0)) return null
        if (this.scrolled) return getVisibleRange(doc,
            this.start + finiteNumber(this.#margin, 0), this.end - finiteNumber(this.#margin, 0), this.#getRectMapper())
        const size = this.#rtl ? -this.size : this.size
        return getVisibleRange(doc,
            this.start - size, this.end - size, this.#getRectMapper())
    }
    #afterScroll(reason) {
        let range = null
        try {
            range = this.#getVisibleRange()
        } catch {
            range = null
        }
        this.#lastVisibleRange = range

        if (reason !== 'selection' && reason !== 'navigation' && reason !== 'anchor')
            this.#anchor = range
        if (this.scrolled) this.#syncReadingScroll()

        const index = this.#index
        const detail = { reason, range, index, fraction: 0 }
        if (this.scrolled) {
            const viewSize = this.viewSize
            detail.fraction = viewSize > 0 ? finiteNumber(this.start / viewSize, 0) : 0
        } else if (this.pages > 0) {
            const { page, pages } = this
            this.#header.style.visibility = page > 1 ? 'visible' : 'hidden'
            const span = pages - 2
            detail.fraction = span !== 0 ? finiteNumber((page - 1) / span, 0) : 0
            detail.size = span !== 0 ? finiteNumber(1 / span, 0) : 0
        }
        this.dispatchEvent(new CustomEvent('relocate', { detail }))
    }
    async #display(promise) {
        const res = await promise
        if (!res || res.index == null) return
        const { index, src, anchor, onLoad, select, preservePan = false } = res
        this.#index = index
        if (this.scrolled) this.resetStagePan()
        const hasFocus = this.#view?.document?.hasFocus()
        if (src) {
            const view = this.#createView()
            const afterLoad = doc => {
                if (doc.head) {
                    const $styleBefore = doc.createElement('style')
                    doc.head.prepend($styleBefore)
                    const $style = doc.createElement('style')
                    // Eagerly inject any already-active styles so the new
                    // chapter document inherits zoom/font-size/theme on its
                    // very first rendered frame, eliminating the post-turn
                    // style-injection workaround in the engine layer.
                    if (this.#styles) {
                        if (Array.isArray(this.#styles)) {
                            $styleBefore.textContent = this.#styles[0] ?? ''
                            $style.textContent = this.#styles[1] ?? ''
                        } else {
                            $style.textContent = this.#styles
                        }
                    }
                    doc.head.append($style)
                    this.#styleMap.set(doc, [$styleBefore, $style])
                }
                onLoad?.({ doc, index })
            }
            const beforeRender = this.#beforeRender.bind(this)
            await view.load(src, afterLoad, beforeRender)
            this.dispatchEvent(new CustomEvent('create-overlayer', {
                detail: {
                    doc: view.document, index,
                    attach: overlayer => view.overlayer = overlayer,
                },
            }))
            this.#view = view
        }
        // Resolve the anchor defensively: a stale/unresolvable CFI (e.g. from
        // annotations created before the TTS word-wrapping was removed) must
        // not throw — fall back to the start of the section instead of leaving
        // the view unpositioned (blank) and rejecting goTo.
        let resolvedAnchor = 0
        try {
            resolvedAnchor = (typeof anchor === 'function'
                ? anchor(this.#view.document) : anchor) ?? 0
        } catch (err) {
            console.warn('[foliate] could not resolve anchor; showing section start', err)
            resolvedAnchor = 0
        }
        // Paged pan resets for every explicit navigation. Only an internal
        // replacement path that opts in via `preservePan` keeps the live pan
        // while mounting a replacement section inside the active stage.
        await this.#scrollToAnchor(
            resolvedAnchor,
            select ? 'selection' : 'navigation',
            preservePan === true,
        )
        if (typeof anchor === 'function') this.#anchor = anchor
        if (hasFocus) this.focusView()
    }
    #canGoToIndex(index) {
        return index >= 0 && index <= this.sections.length - 1
    }
    async #goTo({ index, anchor, select, preservePan = false }) {
        if (!this.#canGoToIndex(index)) return
        if (index === this.#index) await this.#display({ index, anchor, select, preservePan })
        else {
            const oldIndex = this.#index
            const onLoad = detail => {
                this.sections[oldIndex]?.unload?.()
                this.setStyles(this.#styles)
                this.dispatchEvent(new CustomEvent('load', { detail }))
            }
            await this.#display(Promise.resolve(this.sections[index].load())
                .then(src => ({ index, src, anchor, onLoad, select, preservePan }))
                .catch(e => {
                    console.warn(e)
                    console.warn(new Error(`Failed to load section ${index}`))
                    return null
                }))
        }
    }
    async goTo(target) {
        if (this.#locked) return
        const resolved = await target
        // Explicit navigation never opts into pan preservation, even if the
        // caller's target object carries extra internal-looking properties.
        if (this.#canGoToIndex(resolved?.index)) {
            return this.#goTo({
                index: resolved.index,
                anchor: resolved.anchor,
                select: resolved.select,
            })
        }
    }
    #scrollPrev(distance) {
        if (!this.#view) return true
        if (this.scrolled) {
            if (this.start > 0) return this.#scrollTo(
                Math.max(0, this.start - (distance ?? this.size)), null, true)
            return true
        }
        if (this.atStart) return
        const page = this.page - 1
        return this.#scrollToPage(page, 'page', true).then(() => page <= 0)
    }
    #scrollNext(distance) {
        if (!this.#view) return true
        if (this.scrolled) {
            const maxStart = Math.max(0, this.viewSize - this.size)
            if (maxStart - this.start > 2) return this.#scrollTo(
                Math.min(maxStart, distance ? this.start + distance : this.end), null, true)
            return true
        }
        if (this.atEnd) return
        const page = this.page + 1
        const pages = this.pages
        return this.#scrollToPage(page, 'page', true).then(() => page >= pages - 1)
    }
    get atStart() {
        if (this.scrolled) {
            return this.#adjacentIndex(-1) == null && this.start <= 0.5
        }
        return this.#adjacentIndex(-1) == null && this.page <= 1
    }
    get atEnd() {
        if (this.scrolled) {
            if (this.#adjacentIndex(1) != null) return false
            const viewSize = this.viewSize
            return viewSize <= 0 || this.end >= viewSize - 2
        }
        return this.#adjacentIndex(1) == null && this.page >= this.pages - 2
    }
    #adjacentIndex(dir) {
        for (let index = this.#index + dir; this.#canGoToIndex(index); index += dir)
            if (this.sections[index]?.linear !== 'no') return index
    }
    async #turnPage(dir, distance) {
        if (this.#locked) return
        this.#locked = true
        try {
            const prev = dir === -1
            const shouldGo = await (prev ? this.#scrollPrev(distance) : this.#scrollNext(distance))
            if (shouldGo) {
                const nextIndex = this.#adjacentIndex(dir)
                if (this.#canGoToIndex(nextIndex)) {
                    await this.#goTo({
                        index: nextIndex,
                        anchor: prev ? () => 1 : () => 0,
                    })
                }
            }
            if (shouldGo) await wait(60)
        } catch (err) {
            console.warn('[foliate paginator] #turnPage error', err)
        } finally {
            this.#locked = false
        }
    }
    prev(distance) {
        return this.#turnPage(-1, distance)
    }
    next(distance) {
        return this.#turnPage(1, distance)
    }
    prevSection() {
        return this.goTo({ index: this.#adjacentIndex(-1) })
    }
    nextSection() {
        return this.goTo({ index: this.#adjacentIndex(1) })
    }
    firstSection() {
        const index = this.sections.findIndex(section => section.linear !== 'no')
        return this.goTo({ index })
    }
    lastSection() {
        const index = this.sections.findLastIndex(section => section.linear !== 'no')
        return this.goTo({ index })
    }
    getContentLayer() {
        const view = this.#view
        if (!view) {
            this.#clearContentLayer()
            return null
        }
        const frame = view.frame ?? null
        const doc = view.document ?? null
        const overlayer = view.overlayer ?? null
        const index = this.#index
        if (this.#contentLayer
            && this.#contentLayerView === view
            && this.#contentLayerIndex === index
            && this.#contentLayerOverlayer === overlayer
            && this.#contentLayerDoc === doc
            && this.#contentLayerFrame === frame) {
            return this.#contentLayer
        }
        this.#contentLayerView = view
        this.#contentLayerIndex = index
        this.#contentLayerOverlayer = overlayer
        this.#contentLayerDoc = doc
        this.#contentLayerFrame = frame
        this.#contentLayer = {
            mount: view.element,
            frame,
            doc,
            overlayer,
            index,
        }
        return this.#contentLayer
    }

    #clearContentLayer() {
        this.#contentLayer = null
        this.#contentLayerView = null
        this.#contentLayerIndex = -1
        this.#contentLayerOverlayer = null
        this.#contentLayerDoc = null
        this.#contentLayerFrame = null
    }

    getScrollHost() {
        return this.#container ?? null
    }

    getContents() {
        if (this.#view) return [{
            index: this.#index,
            overlayer: this.#view.overlayer,
            doc: this.#view.document,
        }]
        return []
    }
    #layoutSignatureKey() {
        const { width, height } = this.#readLogicalViewport()
        const view = this.#view
        const doc = view?.document
        const rootFontSize = doc?.documentElement?.style?.getPropertyValue?.('font-size') ?? ''
        const bodyFontSize = doc?.body?.style?.getPropertyValue?.('font-size') ?? ''
        const viewStyle = view?.element?.style
        const contentSize = finiteNumber(view?.contentSize, 0)
        const sideSize = viewStyle?.[this.sideProp] ?? ''
        return [
            this.getAttribute('flow') ?? '',
            this.getAttribute('max-inline-size') ?? '',
            this.getAttribute('max-column-count') ?? '',
            this.getAttribute('max-block-size') ?? '',
            this.getAttribute('gap') ?? '',
            this.getAttribute('margin') ?? '',
            this.#vertical ? 'vertical' : 'horizontal',
            this.#rtl ? 'rtl' : 'ltr',
            Math.round(finiteNumber(width, 0) * 1000) / 1000,
            Math.round(finiteNumber(height, 0) * 1000) / 1000,
            Math.round(contentSize * 1000) / 1000,
            Math.round(this.viewSize * 1000) / 1000,
            sideSize,
            rootFontSize,
            bodyFontSize,
            this.#styleRevision,
        ].join('|')
    }
    async #reanchorForLayout() {
        const signature = this.#layoutSignatureKey()
        const changed = signature !== this.#layoutSignature
        this.#layoutSignature = signature
        // A base layout change invalidates old visual pan coordinates: reset
        // pan to the anchored page's base origin (clamped) without recentering
        // a target. Pure same-layout internal re-anchors keep the live pan.
        return this.#scrollToAnchor(this.#anchor, 'anchor', !changed, false)
    }
    setStyles(styles) {
        this.#styles = styles
        const nextStyleKey = Array.isArray(styles)
            ? styles.map(part => part == null ? '' : String(part)).join('\u0000')
            : String(styles ?? '')
        if (nextStyleKey !== this.#styleKey) {
            this.#styleKey = nextStyleKey
            this.#styleRevision += 1
        }
        const $$styles = this.#styleMap.get(this.#view?.document)
        if (!$$styles) return
        const [$beforeStyle, $style] = $$styles
        if (Array.isArray(styles)) {
            const [beforeStyle, style] = styles
            $beforeStyle.textContent = beforeStyle
            $style.textContent = style
        } else $style.textContent = styles

        requestAnimationFrame(() => {
            if (this.#view?.document) {
                this.#background.style.background = getBackground(this.#view.document)
            }
        })

        this.#view?.document?.fonts?.ready?.then(() => this.#view?.expand?.())
    }
    focusView() {
        this.#view?.document?.defaultView?.focus?.()
    }
    destroy() {
        this.#observer.disconnect()
        this.#detachGestureDoc()
        this.#detachSelectionDoc()
        this.#detachWheelDoc()
        this.#detachBookTransformTarget()
        this.#cancelActiveGesture()
        this.endExternalSelectionPointer()
        this.#pendingFocal = null
        this.#scrollRelocateBound.cancel?.()
        this.#detachHostTouchListeners()
        this.removeEventListener('load', this.#loadAttachBound)
        this.removeEventListener('relocate', this.#relocateSelectionBound)
        this.removeEventListener('load', this.#loadSelectionBound)
        this.removeEventListener('reflow-scroll-progress', this.#externalScrollProgressBound)
        this.#container?.removeEventListener('wheel', this.#wheelBound)
        this.#container?.removeEventListener('scroll', this.#scrollBound)
        this.#container?.removeEventListener('scroll', this.#scrollRelocateBound)
        for (const cleanup of this.#panScrollbarCleanups.splice(0)) {
            try {
                cleanup()
            } catch { /* ignore detached scrollbar cleanup */ }
        }
        this.#view?.destroy?.()
        this.#view = null
        this.#clearContentLayer()
        this.sections?.[this.#index]?.unload?.()
        this.#mediaQuery.removeEventListener('change', this.#mediaQueryListener)
    }
}

customElements.define('foliate-paginator', Paginator)
