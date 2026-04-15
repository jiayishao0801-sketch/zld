import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { BarcodeResult, FieldResult, PreviewMeta } from '../types'
import {
  getOverlayRect,
  getScrollTarget,
  getTargetZoom,
  type ContainerSize,
  type PageMetric,
} from './pdfPreviewMath'

GlobalWorkerOptions.workerSrc = pdfWorkerUrl


type PdfPreviewProps = {
  preview: PreviewMeta
  fields: FieldResult[]
  barcodes?: BarcodeResult[]
  activeFieldId: string | null
  hoveredFieldId: string | null
  activeBarcodeIndex?: number | null
  apiBaseUrl: string
  onFieldSelect: (fieldId: string) => void
  onBarcodeSelect?: (index: number) => void
}

export function PdfPreview({
  preview,
  fields,
  barcodes,
  activeFieldId,
  hoveredFieldId,
  activeBarcodeIndex,
  apiBaseUrl,
  onFieldSelect,
  onBarcodeSelect,
}: PdfPreviewProps) {
  const [zoom, setZoom] = useState(1)
  const [pdfDocument, setPdfDocument] = useState<PDFDocumentProxy | null>(null)
  const [pageNumbers, setPageNumbers] = useState<number[]>([])
  const [pageMetrics, setPageMetrics] = useState<Record<number, PageMetric>>({})
  const [containerSize, setContainerSize] = useState<ContainerSize>({ width: 0, height: 0 })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [isFieldZoomed, setIsFieldZoomed] = useState(false)
  const canvasRefs = useRef<Array<HTMLCanvasElement | null>>([])
  const pageWrapRefs = useRef<Array<HTMLDivElement | null>>([])
  const previewScrollRef = useRef<HTMLDivElement | null>(null)

  function handleOverlayKeyDown(event: KeyboardEvent<HTMLDivElement>, fieldId: string) {
    if (event.key !== 'Enter' && event.key !== ' ') {
      return
    }

    event.preventDefault()
    onFieldSelect(fieldId)
  }

  // 用 ref 持有最新的 containerSize / fitScale，避免 activeFieldId effect 产生额外依赖
  const containerSizeRef = useRef(containerSize)
  containerSizeRef.current = containerSize

  const previewUrl = useMemo(() => {
    if (/^https?:\/\//.test(preview.url)) {
      return preview.url
    }
    return `${apiBaseUrl}${preview.url}`
  }, [apiBaseUrl, preview.url])

  const fitScale = useMemo(() => {
    if (!containerSize.width || !containerSize.height) {
      return 1
    }
    const usableWidth = Math.max(containerSize.width - 32, 320)
    const usableHeight = Math.max(containerSize.height - 56, 240)
    const widthScale = usableWidth / preview.pageWidthPt
    const heightScale = usableHeight / preview.pageHeightPt
    return Math.min(widthScale, heightScale)
  }, [containerSize.height, containerSize.width, preview.pageHeightPt, preview.pageWidthPt])

  const fitScaleRef = useRef(fitScale)
  fitScaleRef.current = fitScale

  const effectiveScale = useMemo(() => fitScale * zoom, [fitScale, zoom])

  // 监听容器尺寸
  useEffect(() => {
    const container = previewScrollRef.current
    if (!container) {
      return
    }

    const updateSize = () => {
      setContainerSize({
        width: container.clientWidth,
        height: container.clientHeight,
      })
    }

    updateSize()
    const observer = new ResizeObserver(updateSize)
    observer.observe(container)

    return () => {
      observer.disconnect()
    }
  }, [])

  // ── PNG 模式：跳过 pdfjs，直接从图片尺寸计算 metrics ─────────────────────
  useEffect(() => {
    if (preview.type !== 'png') return
    setLoading(false)
    setError(null)
    setPageNumbers([1])
    // pageWidthPt / pageHeightPt 在 PNG 模式下存的是像素尺寸
    setPageMetrics({
      1: {
        width: preview.pageWidthPt * effectiveScale,
        height: preview.pageHeightPt * effectiveScale,
      },
    })
  }, [preview.type, preview.pageWidthPt, preview.pageHeightPt, effectiveScale])

  // 加载 PDF 文档（PNG 模式跳过）
  useEffect(() => {
    if (preview.type === 'png') return

    let disposed = false
    const loadingTask = getDocument(previewUrl)

    async function loadPreview() {
      setLoading(true)
      setError(null)
      setPageMetrics({})
      try {
        const pdf = await loadingTask.promise
        if (disposed) {
          return
        }
        setPdfDocument(pdf)
        setPageNumbers(Array.from({ length: pdf.numPages }, (_, index) => index + 1))
      } catch (caughtError) {
        if (!disposed) {
          setError(caughtError instanceof Error ? caughtError.message : 'PDF 预览加载失败')
        }
      } finally {
        if (!disposed) {
          setLoading(false)
        }
      }
    }

    void loadPreview()

    return () => {
      disposed = true
      setPdfDocument(null)
      void loadingTask.destroy()
    }
  }, [preview.type, previewUrl])

  // 渲染 PDF 页面（canvas；PNG 模式跳过）
  useEffect(() => {
    if (preview.type === 'png') return

    let cancelled = false

    async function renderPages() {
      if (!pdfDocument || pageNumbers.length === 0) {
        return
      }

      const metrics: Record<number, PageMetric> = {}
      const outputScale = typeof window === 'undefined' ? 1 : Math.min(window.devicePixelRatio || 1, 2.5)

      for (const pageNumber of pageNumbers) {
        const page = await pdfDocument.getPage(pageNumber)
        const viewport = page.getViewport({ scale: effectiveScale })
        const canvas = canvasRefs.current[pageNumber - 1]
        if (!canvas) {
          continue
        }

        const context = canvas.getContext('2d')
        if (!context) {
          continue
        }

        canvas.width = Math.floor(viewport.width * outputScale)
        canvas.height = Math.floor(viewport.height * outputScale)
        canvas.style.width = `${viewport.width}px`
        canvas.style.height = `${viewport.height}px`

        await page.render({
          canvasContext: context,
          viewport,
          transform: outputScale === 1 ? undefined : [outputScale, 0, 0, outputScale, 0, 0],
        }).promise
        metrics[pageNumber] = { width: viewport.width, height: viewport.height }
      }

      if (!cancelled) {
        setPageMetrics(metrics)
        setLoading(false)
      }
    }

    void renderPages()

    return () => {
      cancelled = true
    }
  }, [preview.type, effectiveScale, pageNumbers, pdfDocument])

  // 点击字段时：自动计算最优缩放，然后滚动到目标页
  useEffect(() => {
    const activeField = fields.find((field) => field.id === activeFieldId)

    if (!activeField) {
      // 取消选中 → 恢复适应页面
      setZoom(1)
      setIsFieldZoomed(false)
      return
    }

    const { width: cw, height: ch } = containerSizeRef.current
    const fs = fitScaleRef.current

    if (cw > 0 && ch > 0 && fs > 0) {
      const targetZoom = getTargetZoom(activeField, { width: cw, height: ch }, fs)
      setZoom(targetZoom)
      setIsFieldZoomed(targetZoom > 1.05)
    }
  }, [activeFieldId, fields])

  useEffect(() => {
    const activeField = fields.find((field) => field.id === activeFieldId)
    if (!activeField) {
      return
    }

    const container = previewScrollRef.current
    const pageWrap = pageWrapRefs.current[activeField.page - 1]
    const metric = pageMetrics[activeField.page]
    if (!container || !pageWrap || !metric) {
      return
    }

    const rect = getOverlayRect(
      activeField,
      metric.width / preview.pageWidthPt,
      metric.height / preview.pageHeightPt,
    )

    const timer = window.setTimeout(() => {
      const target = getScrollTarget({
        containerWidth: container.clientWidth,
        containerHeight: container.clientHeight,
        scrollWidth: container.scrollWidth,
        scrollHeight: container.scrollHeight,
        pageOffsetLeft: pageWrap.offsetLeft,
        pageOffsetTop: pageWrap.offsetTop,
        rect,
      })

      container.scrollTo({
        left: target.left,
        top: target.top,
        behavior: 'smooth',
      })
    }, 120)

    return () => window.clearTimeout(timer)
  }, [activeFieldId, fields, pageMetrics, preview.pageHeightPt, preview.pageWidthPt])

  return (
    <>
      {/* 工具栏：通过 CSS absolute 贴到 .preview-panel 右上角 */}
      <div className="preview-toolbar">
        <div className="zoom-rail" role="group" aria-label="预览缩放">
          {isFieldZoomed && (
            <span className="zoom-field-indicator">已聚焦字段</span>
          )}
          <button
            className="toolbar-button toolbar-button-quiet"
            type="button"
            aria-label="缩小"
            onClick={() => {
              setZoom((v) => Math.max(0.6, v - 0.1))
              setIsFieldZoomed(false)
            }}
          >
            −
          </button>
          <button
            className="toolbar-button toolbar-button-ghost"
            type="button"
            onClick={() => {
              setZoom(1)
              setIsFieldZoomed(false)
            }}
          >
            适应页面
          </button>
          <span className="zoom-readout">{Math.round(effectiveScale * 100)}%</span>
          <button
            className="toolbar-button toolbar-button-quiet"
            type="button"
            aria-label="放大"
            onClick={() => {
              setZoom((v) => Math.min(3, v + 0.1))
              setIsFieldZoomed(false)
            }}
          >
            +
          </button>
        </div>
      </div>

      <div className="pdf-preview-root">
      {error ? <p className="preview-error">{error}</p> : null}
      {loading ? <p className="preview-loading">PDF 正在渲染…</p> : null}

      <div className="preview-scroll" ref={previewScrollRef}>
        {pageNumbers.map((pageNumber, index) => {
          const pageFields = fields.filter((field) => field.page === pageNumber)
          const metric = pageMetrics[pageNumber]
          const xScale = metric ? metric.width / preview.pageWidthPt : effectiveScale
          const yScale = metric ? metric.height / preview.pageHeightPt : effectiveScale

          return (
            <div
              key={pageNumber}
              className="page-frame"
            >
              <div className="page-label">第 {pageNumber} 页</div>
              <div
                className="page-canvas-wrap"
                style={{ width: metric?.width ?? preview.pageWidthPt * effectiveScale }}
                ref={(node) => {
                  pageWrapRefs.current[index] = node
                }}
              >
                {preview.type === 'png' ? (
                  /* PNG 模式：直接显示裁剪后的图片 */
                  <img
                    src={previewUrl}
                    alt="预览"
                    style={{
                      display: 'block',
                      width: metric?.width ?? preview.pageWidthPt * effectiveScale,
                      height: metric?.height ?? preview.pageHeightPt * effectiveScale,
                      borderRadius: 8,
                    }}
                    draggable={false}
                  />
                ) : (
                  <canvas
                    ref={(node) => {
                      canvasRefs.current[index] = node
                    }}
                  />
                )}
                <div className="overlay-layer">
                  {pageFields.map((field) => {
                    const isActive = field.id === activeFieldId
                    const isHovered = field.id === hoveredFieldId
                    const rect = getOverlayRect(field, xScale, yScale)

                    return (
                      <div
                        key={field.id}
                        className={[
                          'overlay-box',
                          `overlay-${field.validation_status}`,
                          field.block_type ? `overlay-block-${field.block_type}` : '',
                          isActive ? 'active' : '',
                          isHovered ? 'hovered' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        style={{
                          left: rect.left,
                          top: rect.top,
                          width: rect.width,
                          height: rect.height,
                          ['--overlay-stroke-width' as string]: `${rect.strokeWidth}px`,
                        }}
                        title={field.text}
                        role="button"
                        tabIndex={0}
                        aria-label={field.text}
                        aria-pressed={isActive}
                        onClick={() => onFieldSelect(field.id)}
                        onKeyDown={(event) => handleOverlayKeyDown(event, field.id)}
                      />
                    )
                  })}

                  {/* 条码 overlay（仅渲染在第 1 页，坐标系与裁剪图一致） */}
                  {pageNumber === 1 && barcodes?.map((bc, bi) => {
                    const isActive = bi === activeBarcodeIndex
                    return (
                      <div
                        key={`barcode-${bi}`}
                        className={['overlay-box', 'overlay-barcode', isActive ? 'active' : ''].filter(Boolean).join(' ')}
                        style={{
                          left: bc.x0 * xScale,
                          top: bc.y0 * yScale,
                          width: (bc.x1 - bc.x0) * xScale,
                          height: (bc.y1 - bc.y0) * yScale,
                          ['--overlay-stroke-width' as string]: '2px',
                        }}
                        title={`${bc.format_label}：${bc.text}`}
                        role="button"
                        tabIndex={0}
                        aria-label={`${bc.format_label} ${bc.text}`}
                        aria-pressed={isActive}
                        onClick={() => onBarcodeSelect?.(bi)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            onBarcodeSelect?.(bi)
                          }
                        }}
                      />
                    )
                  })}
                </div>
              </div>
            </div>
          )
        })}
      </div>
      </div>
    </>
  )
}
