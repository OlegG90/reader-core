// reader-core: pdf.js fetches its worker, layer CSS, cmaps, standard fonts and image
// decoders from `/pdfjs/`, which the app's `pdfjsAssets()` Vite plugin (src/vite-pdfjs.mjs) copies
// from vendor/pdfjs into the build and serves in dev. A relative `new URL(...)`
// cannot work there: Vite rewrites it to a glob over project-root paths and the
// hundreds of cmap/font files never reach `dist` (proven by the PDF spike).
const pdfjsPath = path => `/pdfjs/${path}`

import './vendor/pdfjs/pdf.mjs'
const pdfjsLib = globalThis.pdfjsLib
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsPath('pdf.worker.mjs')

const fetchText = async url => await (await fetch(url)).text()

// https://raw.githubusercontent.com/mozilla/pdf.js/refs/tags/v5.5.207/web/text_layer_builder.css
const textLayerBuilderCSS = await fetchText(pdfjsPath('text_layer_builder.css'))

// https://raw.githubusercontent.com/mozilla/pdf.js/refs/tags/v5.5.207/web/annotation_layer_builder.css
const annotationLayerBuilderCSS = await fetchText(pdfjsPath('annotation_layer_builder.css'))

// reader-core: `job` is this drawing (see makeDrawing): once it is cancelled, nothing
// more is put into the document.
const render = async (page, doc, zoom, job) => {
    const scale = zoom * devicePixelRatio
    doc.documentElement.style.transform = `scale(${1 / devicePixelRatio})`
    doc.documentElement.style.transformOrigin = 'top left'
    doc.documentElement.style.setProperty('--scale-factor', scale)
    const viewport = page.getViewport({ scale })

    // the canvas must be in the `PDFDocument`'s `ownerDocument`
    // (`globalThis.document` by default); that's where the fonts are loaded
    const canvas = document.createElement('canvas')
    canvas.height = viewport.height
    canvas.width = viewport.width
    const canvasContext = canvas.getContext('2d')
    job.task = page.render({ canvasContext, viewport })
    await job.task.promise
    if (job.cancelled) return
    doc.querySelector('#canvas').replaceChildren(doc.adoptNode(canvas))

    const container = doc.querySelector('.textLayer')
    // reader-core: a page drawn again (another scale) replaces its text, not adds to it
    container.replaceChildren()
    job.task = new pdfjsLib.TextLayer({
        textContentSource: page.streamTextContent(),
        container, viewport,
    })
    await job.task.render()
    if (job.cancelled) return

    // hide "offscreen" canvases appended to docuemnt when rendering text layer
    // https://github.com/mozilla/pdf.js/blob/642b9a5ae67ef642b9a8808fd9efd447e8c350e2/web/pdf_viewer.css#L51-L58
    for (const canvas of document.querySelectorAll('.hiddenCanvasElement'))
        Object.assign(canvas.style, {
            position: 'absolute',
            top: '0',
            left: '0',
            width: '0',
            height: '0',
            display: 'none',
        })

    // fix text selection
    // https://github.com/mozilla/pdf.js/blob/642b9a5ae67ef642b9a8808fd9efd447e8c350e2/web/text_layer_builder.js#L105-L107
    const endOfContent = document.createElement('div')
    endOfContent.className = 'endOfContent'
    container.append(endOfContent)
    // TODO: this only works in Firefox; see https://github.com/mozilla/pdf.js/pull/17923
    container.onpointerdown = () => container.classList.add('selecting')
    container.onpointerup = () => container.classList.remove('selecting')

    const annotations = await page.getAnnotations()
    if (job.cancelled) return
    const div = doc.querySelector('.annotationLayer')
    div.replaceChildren()
    const linkService = {
        goToDestination: () => {},
        getDestinationHash: dest => JSON.stringify(dest),
        addLinkAttributes: (link, url) => link.href = url,
        // reader-core: links that do something else than lead to a place (the next
        // page, an attachment, layers). They do nothing here, but without these
        // pdf.js throws at the first one and the page loses all its links.
        getAnchorUrl: () => '#',
        executeNamedAction: () => {},
        executeSetOCGState: () => {},
    }
    await new pdfjsLib.AnnotationLayer({ page, viewport, div, linkService })
        .render({ annotations })
}

// reader-core: draws a page into the document that shows it. The renderer asks again
// on every layout: the same scale is drawn once, and a new one cancels the drawing
// before it. `release` lets go of what pdf.js keeps for the page (decoded images,
// tens of megabytes for a scan), which it otherwise holds until the book closes; the
// page is still on screen until the next one loads, but is not drawn any more.
const makeDrawing = page => {
    let job
    let released = false
    const cancel = () => {
        if (!job) return
        job.cancelled = true
        job.task?.cancel()
        job = null
    }
    return {
        draw: ({ doc, scale }) => {
            if (released) return
            const ratio = devicePixelRatio
            if (job?.doc === doc && job.scale === scale && job.ratio === ratio) return
            cancel()
            const own = job = { doc, scale, ratio }
            render(page, doc, scale, own).catch(e => {
                if (own.cancelled) return
                console.error(e)
                job = null // the next layout tries again
            })
        },
        release: () => {
            released = true
            cancel()
            page.cleanup()
        },
    }
}

const renderPage = async (page, getImageBlob) => {
    const viewport = page.getViewport({ scale: 1 })
    if (getImageBlob) {
        const canvas = document.createElement('canvas')
        canvas.height = viewport.height
        canvas.width = viewport.width
        const canvasContext = canvas.getContext('2d')
        await page.render({ canvasContext, viewport }).promise
        return new Promise(resolve => canvas.toBlob(resolve))
    }
    const src = URL.createObjectURL(new Blob([`
        <!DOCTYPE html>
        <html lang="en">
        <meta charset="utf-8">
        <meta name="viewport" content="width=${viewport.width}, height=${viewport.height}">
        <style>
        html, body {
            margin: 0;
            padding: 0;
        }
        /*
        https://github.com/mozilla/pdf.js/commit/bd05b255fabfc313b194bfe9a17ccded4d90fb5a
        */
        :root {
          --user-unit: 1;
          --total-scale-factor: calc(var(--scale-factor) * var(--user-unit));
          --scale-round-x: 1px;
          --scale-round-y: 1px;
        }
        ${textLayerBuilderCSS}
        ${annotationLayerBuilderCSS}
        </style>
        <div id="canvas"></div>
        <div class="textLayer"></div>
        <div class="annotationLayer"></div>
    `], { type: 'text/html' }))
    const { draw, release } = makeDrawing(page)
    return {
        src,
        onZoom: draw,
        release: () => {
            release()
            URL.revokeObjectURL(src)
        },
    }
}

// reader-core: draws a page as a small picture, `width` CSS pixels wide
const renderThumbnail = async (page, width, signal) => {
    const { width: pageWidth } = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: width * devicePixelRatio / pageWidth })
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(viewport.width))
    canvas.height = Math.max(1, Math.round(viewport.height))
    canvas.style.width = `${width}px`
    const task = page.render({ canvasContext: canvas.getContext('2d'), viewport })
    const cancel = () => task.cancel()
    signal?.addEventListener('abort', cancel)
    try {
        await task.promise
    } finally {
        signal?.removeEventListener('abort', cancel)
    }
    return canvas
}

const makeTOCItem = item => ({
    label: item.title,
    // reader-core: a heading or a web link has no place in the book
    href: item.dest ? JSON.stringify(item.dest) : undefined,
    subitems: item.items.length ? item.items.map(makeTOCItem) : null,
})

export const makePDF = async file => {
    const transport = new pdfjsLib.PDFDataRangeTransport(file.size, [])
    transport.requestDataRange = (begin, end) => {
        file.slice(begin, end).arrayBuffer().then(chunk => {
            transport.onDataRange(begin, chunk)
        })
    }
    const pdf = await pdfjsLib.getDocument({
        range: transport,
        cMapUrl: pdfjsPath('cmaps/'),
        standardFontDataUrl: pdfjsPath('standard_fonts/'),
        // reader-core: JPEG 2000 images come out blank without their decoder
        wasmUrl: pdfjsPath('wasm/'),
        // (with `wasmUrl` set, the worker would also start fetching the rest itself)
        useWorkerFetch: false,
        isEvalSupported: false,
    }).promise

    // reader-core: one page at a time. Paired, the place in the book would be one of
    // the two pages on screen, and the other could be neither saved nor bookmarked.
    const book = { rendition: { layout: 'pre-paginated', spread: 'none' } }

    const { metadata, info } = await pdf.getMetadata() ?? {}
    // TODO: for better results, parse `metadata.getRaw()`
    book.metadata = {
        title: metadata?.get('dc:title') ?? info?.Title,
        author: metadata?.get('dc:creator') ?? info?.Author,
        contributor: metadata?.get('dc:contributor'),
        description: metadata?.get('dc:description') ?? info?.Subject,
        language: metadata?.get('dc:language'),
        publisher: metadata?.get('dc:publisher'),
        subject: metadata?.get('dc:subject'),
        identifier: metadata?.get('dc:identifier'),
        source: metadata?.get('dc:source'),
        rights: metadata?.get('dc:rights'),
    }

    const outline = await pdf.getOutline()
    book.toc = outline?.map(makeTOCItem)

    const cache = new Map()
    book.sections = Array.from({ length: pdf.numPages }).map((_, i) => ({
        id: i,
        load: () => {
            if (!cache.has(i)) cache.set(i, pdf.getPage(i + 1).then(renderPage))
            return cache.get(i)
        },
        // reader-core: the renderer says when a page leaves the screen
        unload: () => {
            const loaded = cache.get(i)
            cache.delete(i)
            loaded?.then(page => page.release(), () => {})
        },
        size: 1000,
    }))
    book.isExternal = uri => /^\w+:/i.test(uri)
    // reader-core: many PDFs have links and contents entries that lead nowhere (a
    // removed page, a name nobody defined); they resolve to nothing, not to an error.
    const findPage = async href => {
        try {
            const parsed = JSON.parse(href)
            const dest = typeof parsed === 'string'
                ? await pdf.getDestination(parsed) : parsed
            const page = dest?.[0]
            // a page is a reference, or (against the standard) its number
            const index = Number.isInteger(page) ? page : await pdf.getPageIndex(page)
            return index >= 0 && index < pdf.numPages ? { index } : null
        } catch (e) {
            console.warn(`PDF link leads nowhere: ${href}`, e)
            return null
        }
    }
    // The contents' places, found as the book opens: these resolve at once, as
    // BookView.chapterStarts() needs.
    const places = new Map()
    book.resolveHref = href => places.has(href) ? places.get(href) : findPage(href)
    book.splitTOCHref = async href => {
        if (!href) return []
        const place = await findPage(href)
        places.set(href, place)
        return place ? [place.index, null] : []
    }
    book.getTOCFragment = doc => doc.documentElement
    book.getCover = async () => renderPage(await pdf.getPage(1), true)
    // reader-core: the pages as small pictures, for an app's page strip
    book.thumbnails = {
        count: pdf.numPages,
        draw: async (index, width, signal) => {
            signal?.throwIfAborted()
            const page = await pdf.getPage(index + 1)
            try {
                signal?.throwIfAborted()
                return await renderThumbnail(page, width, signal)
            } catch (e) {
                signal?.throwIfAborted() // the app's own reason, not pdf.js's
                throw e
            } finally {
                // A page that is also on screen is let go of when it leaves it.
                if (!cache.has(index)) page.cleanup()
            }
        },
    }
    book.destroy = () => {
        for (const section of book.sections) section.unload()
        return pdf.destroy()
    }
    return book
}
