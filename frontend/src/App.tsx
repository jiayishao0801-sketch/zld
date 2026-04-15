import { useCallback, useMemo, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent } from 'react'
import './App.css'
import { LogSidebar } from './components/LogSidebar'
import { PdfPreview } from './components/PdfPreview'
import type { BarcodeResult, FieldResult, ProcessResponse, ValidationStatus } from './types'
import { MOCK_RESULT } from './mockData'


const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? ''
const DEFAULT_AI_FILENAME = '【2026-04-09】端午 - 背标 - 天问.ai'
const DEFAULT_WORD_FILENAME = '天问礼品粽【260331】.docx'


/**
 * 表格渲染组件：
 * - 优先使用 MinerU 原始 HTML（保留 colspan/rowspan，适合营养成分表等复杂表格）
 * - 回退到 ｜ 分隔文本解析（简单表格）
 */
function FieldTable({ text, tableHtml }: { text: string; tableHtml?: string | null }) {
  if (tableHtml) {
    return (
      <div
        className="field-table-wrap field-table-html"
        // HTML 来自自有 MinerU 解析结果，非用户输入，风险可控
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: tableHtml }}
      />
    )
  }

  // 回退：｜ 分隔文本 → React 表格
  const rows = text
    .split('\n')
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) => r.split('｜'))
  if (rows.length === 0) return null
  const [header, ...body] = rows
  return (
    <div className="field-table-wrap">
      <table className="field-table">
        <thead>
          <tr>
            {header.map((cell, i) => (
              <th key={i}>{cell}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((row, ri) => (
            <tr key={ri}>
              {row.map((cell, ci) => (
                <td key={ci}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/**
 * 检测依据渲染：
 * - GFM pipe 表格行（`| 能量 | 1004千焦 | ...`）→ HTML 表格
 * - 全角 ｜ 分隔行 → HTML 表格
 * - block_type==='table' 且无法识别为表格结构时 → 回退到 tableHtml 渲染
 * - 普通文本 → <p>
 */
function ExcerptView({
  excerpt,
  reason,
  blockType,
  tableHtml,
}: {
  excerpt: string | null
  reason: string
  blockType?: string
  tableHtml?: string | null
}) {
  if (excerpt) {
    // ① GFM 半角 pipe 表格（pandoc Markdown 输出）
    const halfPipeRows = excerpt
      .split('\n')
      .map((r) => r.trim())
      .filter((r) => r.startsWith('|'))
      .filter((r) => !/^\|[\s\-:|\s]+\|$/.test(r))
      .map((r) =>
        r
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim()),
      )
      .filter((row) => row.length > 0 && row.some(Boolean))

    if (halfPipeRows.length > 0) {
      return (
        <div className="field-table-wrap field-excerpt-table">
          <table className="field-table">
            <tbody>
              {halfPipeRows.map((row, ri) => (
                <tr key={ri}>
                  {row.map((cell, ci) => (
                    <td key={ci}>{cell || '—'}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    }

    // ② 全角 ｜ 分隔（python-docx 回退 / MinerU 表格文本）
    const fullPipeRows = excerpt
      .split('\n')
      .map((r) => r.trim())
      .filter((r) => r.includes('｜'))
      .map((r) => r.split('｜').map((c) => c.trim()))
      .filter((row) => row.length > 1 && row.some(Boolean))

    if (fullPipeRows.length > 0) {
      return (
        <div className="field-table-wrap field-excerpt-table">
          <table className="field-table">
            <tbody>
              {fullPipeRows.map((row, ri) => (
                <tr key={ri}>
                  {row.map((cell, ci) => (
                    <td key={ci}>{cell || '—'}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    }

    // ③ 表格字段但摘要是纯文本 → 回退用字段自身的 tableHtml 作为参考
    if (blockType === 'table' && tableHtml) {
      return (
        <div
          className="field-table-wrap field-table-html field-excerpt-table"
          // eslint-disable-next-line react/no-danger
          dangerouslySetInnerHTML={{ __html: tableHtml }}
        />
      )
    }

    return <p className="field-reason">{excerpt}</p>
  }

  // 无摘要但有 tableHtml
  if (blockType === 'table' && tableHtml) {
    return (
      <div
        className="field-table-wrap field-table-html field-excerpt-table"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: tableHtml }}
      />
    )
  }

  return <p className="field-reason">{reason || '—'}</p>
}

function statusLabel(status: FieldResult['validation_status']): string {
  if (status === 'matched') return '校验成功'
  if (status === 'empty_or_garbled') return '文本异常'
  return '校验失败'
}

function statusIcon(status: FieldResult['validation_status']): string {
  if (status === 'matched') return '✓'
  if (status === 'empty_or_garbled') return '!'
  return '✗'
}

function statusTone(status: FieldResult['validation_status']): string {
  if (status === 'matched') return '通过'
  if (status === 'empty_or_garbled') return '异常'
  return '失败'
}


function App() {
  const [aiFile, setAiFile] = useState<File | null>(null)
  const [wordFile, setWordFile] = useState<File | null>(null)
  const [result, setResult] = useState<ProcessResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hoveredFieldId, setHoveredFieldId] = useState<string | null>(null)
  const [selectedFieldId, setSelectedFieldId] = useState<string | null>(null)
  const [selectedBarcodeIndex, setSelectedBarcodeIndex] = useState<number | null>(null)
  const [sidebarTab, setSidebarTab] = useState<'fields' | 'word' | 'barcode'>('fields')
  const [sidebarWidth, setSidebarWidth] = useState(360)
  const isResizing = useRef(false)
  const fieldCardRefs = useRef<Map<string, HTMLDivElement>>(new Map())
  const barcodeCardRefs = useRef<Map<number, HTMLDivElement>>(new Map())

  /** 点击统计卡片 → 跳到该类型第一个字段 */
  function jumpToFirstOfStatus(status: ValidationStatus | 'all') {
    if (!result) return
    const target =
      status === 'all'
        ? result.fields[0]
        : result.fields.find((f) => f.validation_status === status)
    if (!target) return

    setSidebarTab('fields')
    setSelectedFieldId(target.id)

    requestAnimationFrame(() => {
      fieldCardRefs.current.get(target.id)?.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
      })
    })
  }

  /**
   * 右侧预览点击字段 overlay → 左侧切到字段 tab 并滚动到对应卡片。
   */
  const handlePreviewFieldSelect = useCallback((fieldId: string) => {
    setSelectedFieldId(fieldId)
    setSidebarTab('fields')
    requestAnimationFrame(() => {
      fieldCardRefs.current.get(fieldId)?.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
      })
    })
  }, [])

  /**
   * 右侧预览点击条码 overlay → 切到条码 tab 并滚动到对应卡片。
   */
  const handlePreviewBarcodeSelect = useCallback((index: number) => {
    setSelectedBarcodeIndex(index)
    setSidebarTab('barcode')
    requestAnimationFrame(() => {
      barcodeCardRefs.current.get(index)?.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
      })
    })
  }, [])

  const handleResizeStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    isResizing.current = true
    const startX = e.clientX
    const startWidth = sidebarWidth

    function onMove(ev: MouseEvent) {
      if (!isResizing.current) return
      const next = Math.max(220, Math.min(640, startWidth + ev.clientX - startX))
      setSidebarWidth(next)
    }

    function onUp() {
      isResizing.current = false
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
    }

    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }, [sidebarWidth])

  const summary = useMemo(() => {
    const fields = result?.fields ?? []
    return {
      total: fields.length,
      matched: fields.filter((f) => f.validation_status === 'matched').length,
      unmatched: fields.filter((f) => f.validation_status === 'unmatched').length,
      garbled: fields.filter((f) => f.validation_status === 'empty_or_garbled').length,
    }
  }, [result])

  function handleFieldCardKeyDown(event: KeyboardEvent<HTMLDivElement>, fieldId: string) {
    if (event.key !== 'Enter' && event.key !== ' ') {
      return
    }

    event.preventDefault()
    setSelectedFieldId(fieldId)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    setLoading(true)
    setError(null)

    try {
      const requestInit: RequestInit = { method: 'POST' }

      if (aiFile || wordFile) {
        const formData = new FormData()
        if (aiFile) {
          formData.append('ai_file', aiFile)
        }
        if (wordFile) {
          formData.append('word_file', wordFile)
        }
        requestInit.body = formData
      }

      const response = await fetch(`${API_BASE_URL}/api/process`, requestInit)

      const payload = await response.json()
      if (!response.ok) {
        throw new Error(payload.detail ?? '处理失败，请稍后重试。')
      }

      setResult(payload)
      setSelectedFieldId(payload.fields[0]?.id ?? null)
      setHoveredFieldId(null)
    } catch (caughtError) {
      setResult(null)
      setSelectedFieldId(null)
      setHoveredFieldId(null)
      setError(caughtError instanceof Error ? caughtError.message : '发生未知错误')
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <LogSidebar apiBaseUrl={API_BASE_URL} />
    <main className="app-shell">
      {/* ── 顶部区（向下滚动后被 workspace 覆盖） ── */}
      <section className="top-panel">
        <div className="top-panel-intro">
          <div className="brand-icon" aria-hidden="true">🔍</div>
          <div>
            <p className="eyebrow">诸老大包装审核</p>
            <h1>智能合规审核系统</h1>
            <p className="hero-copy">
              上传 Illustrator 源文件与 Word 校对稿，系统会将设计文件转换为 PDF 后交给 MinerU 解析，
              再把识别出的版面文字与 Word 内容逐块比对，并在右侧预览中同步高亮定位。
            </p>
          </div>
        </div>

        <form className="upload-panel" onSubmit={handleSubmit}>
          <label className="upload-field">
            <span>AI 设计文件</span>
            <div className={`upload-dropzone ${(aiFile ?? DEFAULT_AI_FILENAME) ? 'has-file' : ''}`}>
              <span className="upload-dropzone-icon">{aiFile ? '📄' : '🧪'}</span>
              <span className="upload-dropzone-text">
                {aiFile?.name ?? DEFAULT_AI_FILENAME}
              </span>
              <input
                type="file"
                accept=".ai,.pdf"
                onChange={(e) => setAiFile(e.target.files?.[0] ?? null)}
              />
            </div>
          </label>

          <label className="upload-field">
            <span>Word 校对稿</span>
            <div className={`upload-dropzone ${(wordFile ?? DEFAULT_WORD_FILENAME) ? 'has-file' : ''}`}>
              <span className="upload-dropzone-icon">{wordFile ? '📝' : '🧪'}</span>
              <span className="upload-dropzone-text">
                {wordFile?.name ?? DEFAULT_WORD_FILENAME}
              </span>
              <input
                type="file"
                accept=".docx"
                onChange={(e) => setWordFile(e.target.files?.[0] ?? null)}
              />
            </div>
          </label>

          <button className="primary-button" type="submit" disabled={loading}>
            {loading ? '解析中…' : '开始解析'}
          </button>
        </form>

        {/* 仅开发环境显示：快速载入写死测试数据 */}
        {import.meta.env.DEV && (
          <button
            className="mock-button"
            type="button"
            onClick={() => {
              setResult(MOCK_RESULT)
              setSelectedFieldId(MOCK_RESULT.fields[0]?.id ?? null)
              setHoveredFieldId(null)
              setError(null)
            }}
          >
            🧪 载入测试数据
          </button>
        )}

        {error ? <p className="error-banner">{error}</p> : null}
      </section>

      {/* ── 工作区（sticky，滚动后固定为全屏） ── */}
      <section
        className="workspace"
        style={{ gridTemplateColumns: `${sidebarWidth}px 20px minmax(0, 1fr)` }}
      >
        <aside className="sidebar">
          <div className="sidebar-header">
            <div>
              <p className="section-kicker">字段列表</p>
              <h2>解析结果</h2>
            </div>
            {result ? (
              <div className="stats-grid">
                <div
                  className="stat-card stat-card-clickable"
                  role="button"
                  tabIndex={0}
                  title="跳到第一个字段"
                  onClick={() => jumpToFirstOfStatus('all')}
                  onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && jumpToFirstOfStatus('all')}
                >
                  <span>总数</span>
                  <strong>{summary.total}</strong>
                </div>
                <div
                  className={`stat-card matched${summary.matched > 0 ? ' stat-card-clickable' : ''}`}
                  role={summary.matched > 0 ? 'button' : undefined}
                  tabIndex={summary.matched > 0 ? 0 : undefined}
                  title={summary.matched > 0 ? '跳到第一个通过项' : undefined}
                  onClick={() => summary.matched > 0 && jumpToFirstOfStatus('matched')}
                  onKeyDown={(e) => summary.matched > 0 && (e.key === 'Enter' || e.key === ' ') && jumpToFirstOfStatus('matched')}
                >
                  <span>成功</span>
                  <strong>{summary.matched}</strong>
                </div>
                <div
                  className={`stat-card unmatched${summary.unmatched > 0 ? ' stat-card-clickable' : ''}`}
                  role={summary.unmatched > 0 ? 'button' : undefined}
                  tabIndex={summary.unmatched > 0 ? 0 : undefined}
                  title={summary.unmatched > 0 ? '跳到第一个失败项' : undefined}
                  onClick={() => summary.unmatched > 0 && jumpToFirstOfStatus('unmatched')}
                  onKeyDown={(e) => summary.unmatched > 0 && (e.key === 'Enter' || e.key === ' ') && jumpToFirstOfStatus('unmatched')}
                >
                  <span>失败</span>
                  <strong>{summary.unmatched}</strong>
                </div>
                <div
                  className={`stat-card garbled${summary.garbled > 0 ? ' stat-card-clickable' : ''}`}
                  role={summary.garbled > 0 ? 'button' : undefined}
                  tabIndex={summary.garbled > 0 ? 0 : undefined}
                  title={summary.garbled > 0 ? '跳到第一个异常项' : undefined}
                  onClick={() => summary.garbled > 0 && jumpToFirstOfStatus('empty_or_garbled')}
                  onKeyDown={(e) => summary.garbled > 0 && (e.key === 'Enter' || e.key === ' ') && jumpToFirstOfStatus('empty_or_garbled')}
                >
                  <span>异常</span>
                  <strong>{summary.garbled}</strong>
                </div>
              </div>
            ) : null}
          </div>

          {/* ── Tab 切换 ── */}
          <div className="sidebar-tabs">
            <button
              className={`sidebar-tab${sidebarTab === 'fields' ? ' active' : ''}`}
              onClick={() => setSidebarTab('fields')}
              type="button"
            >
              字段解析结果
            </button>
            <button
              className={`sidebar-tab${sidebarTab === 'word' ? ' active' : ''}`}
              onClick={() => setSidebarTab('word')}
              type="button"
            >
              Word 解析结果
            </button>
            <button
              className={`sidebar-tab${sidebarTab === 'barcode' ? ' active' : ''}`}
              onClick={() => setSidebarTab('barcode')}
              type="button"
            >
              条形码识别
            </button>
          </div>

          {/* ── Tab 内容 ── */}
          {sidebarTab === 'fields' ? (
            <div className="field-list">
              {result?.fields.length ? (
                result.fields.map((field) => {
                  const isSelected = field.id === selectedFieldId
                  const isHovered = field.id === hoveredFieldId

                  return (
                    <div
                      key={field.id}
                      ref={(node) => {
                        if (node) fieldCardRefs.current.set(field.id, node)
                        else fieldCardRefs.current.delete(field.id)
                      }}
                      className={[
                        'field-card',
                        `status-${field.validation_status}`,
                        isSelected ? 'selected' : '',
                        isHovered ? 'hovered' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      role="button"
                      tabIndex={0}
                      aria-pressed={isSelected}
                      onMouseEnter={() => setHoveredFieldId(field.id)}
                      onMouseLeave={() =>
                        setHoveredFieldId((cur) => (cur === field.id ? null : cur))
                      }
                      onClick={() => setSelectedFieldId(field.id)}
                      onKeyDown={(event) => handleFieldCardKeyDown(event, field.id)}
                    >
                      <div className="field-card-header">
                        <div className="field-card-title-group">
                          <span className="field-label">审核项</span>
                          <span className="field-id">{field.id}</span>
                        </div>
                        <span className={`pill pill-${field.validation_status}`}>
                          {statusIcon(field.validation_status)}&nbsp;{statusTone(field.validation_status)}
                        </span>
                      </div>
                      <div className="field-section">
                        <span className="field-label">审核内容</span>
                        {field.block_type === 'table' && (field.table_html || field.text.includes('｜')) ? (
                          <FieldTable text={field.text} tableHtml={field.table_html} />
                        ) : (
                          <pre className="field-text">
                            {field.text || field.normalized_text || '（版面文字为空）'}
                          </pre>
                        )}
                      </div>
                      <div className="field-section">
                        <span className="field-label">检测依据</span>
                        <ExcerptView
                          excerpt={field.matched_excerpt ?? null}
                          reason={field.validation_reason}
                          blockType={field.block_type}
                          tableHtml={field.table_html}
                        />
                        {field.validation_status !== 'matched' && field.validation_reason && (
                          <p className="field-reason-note">{field.validation_reason}</p>
                        )}
                      </div>
                      <div className="field-footer">
                        <div className="field-status-block">
                          <span className="field-label">状态</span>
                          <span className={`field-status-text status-text-${field.validation_status}`}>
                            {statusLabel(field.validation_status)}
                          </span>
                        </div>
                        <div className="field-meta">
                          <span>第 {field.page} 页</span>
                          {field.font_name ? <span>{field.font_name}</span> : null}
                          {typeof field.font_size_pt === 'number' ? <span>{field.font_size_pt} pt</span> : null}
                          {typeof field.font_height_mm === 'number' ? <span>{field.font_height_mm.toFixed(1)} mm</span> : null}
                        </div>
                      </div>
                    </div>
                  )
                })
              ) : (
                <div className="empty-panel">
                  <span className="empty-icon">📋</span>
                  <p>上传文件并解析后，这里将显示逐字段的校验结果。</p>
                  <p>点击任意字段，右侧预览会自动聚焦放大对应区域。</p>
                </div>
              )}
            </div>
          ) : sidebarTab === 'word' ? (
            <div className="field-list word-text-panel">
              {result?.word_html ? (
                /* pandoc HTML：保留 colspan/rowspan，直接注入 */
                <div
                  className="word-html-wrap"
                  // HTML 来自自有 pandoc 转换，非用户输入，风险可控
                  // eslint-disable-next-line react/no-danger
                  dangerouslySetInnerHTML={{ __html: result.word_html }}
                />
              ) : result?.word_text ? (
                /* 回退：纯文本逐行渲染 */
                result.word_text.split('\n').map((line, i) => {
                  const cells = line.split('｜')
                  return cells.length > 1 ? (
                    <div key={i} className="word-table-row">
                      {cells.map((cell, j) => (
                        <span key={j} className="word-table-cell">{cell}</span>
                      ))}
                    </div>
                  ) : (
                    <p key={i} className="word-text-line">{line}</p>
                  )
                })
              ) : (
                <div className="empty-panel">
                  <span className="empty-icon">📝</span>
                  <p>解析完成后，这里将显示从 Word 校对稿中提取的全部文本内容。</p>
                </div>
              )}
            </div>
          ) : (
            <div className="field-list barcode-panel">
              {result?.barcodes?.length ? (
                result.barcodes.map((bc: BarcodeResult, i: number) => {
                  const isSelected = i === selectedBarcodeIndex
                  return (
                    <div
                      key={i}
                      ref={(node) => {
                        if (node) barcodeCardRefs.current.set(i, node)
                        else barcodeCardRefs.current.delete(i)
                      }}
                      className={[
                        'barcode-card',
                        bc.valid ? '' : 'barcode-invalid',
                        isSelected ? 'selected' : '',
                      ].filter(Boolean).join(' ')}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedBarcodeIndex(i)}
                      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setSelectedBarcodeIndex(i)}
                    >
                      <div className="barcode-card-header">
                        <span className="barcode-format-badge">{bc.format_label}</span>
                        {!bc.valid && <span className="barcode-invalid-badge">识别可疑</span>}
                      </div>
                      {bc.crop_url && (
                        <img
                          src={`${API_BASE_URL}${bc.crop_url}`}
                          alt={`${bc.format_label} 条码图片`}
                          className="barcode-crop-img"
                        />
                      )}
                      <pre className="barcode-text">{bc.text}</pre>
                      <div className="barcode-meta">
                        <span>原始格式：{bc.format}</span>
                        <span>位置：({bc.x0}, {bc.y0}) – ({bc.x1}, {bc.y1})</span>
                      </div>
                    </div>
                  )
                })
              ) : (
                <div className="empty-panel">
                  <span className="empty-icon">🔲</span>
                  <p>解析完成后，这里将显示在包装图中检测到的条形码和二维码内容。</p>
                  <p>支持 EAN-13、Code 128、QR Code 等主流格式。</p>
                </div>
              )}
            </div>
          )}
        </aside>

        {/* ── 拖拽分隔条 ── */}
        <div
          className="resize-handle"
          onMouseDown={handleResizeStart}
          role="separator"
          aria-orientation="vertical"
          aria-label="拖动调整面板宽度"
        />

        <section className="preview-panel">
          <div className="preview-header">
            <div>
              <p className="section-kicker">AI 预览</p>
              <h2>预览与高亮</h2>
            </div>
          </div>
          {result ? (
            <PdfPreview
              preview={result.preview}
              fields={result.fields}
              barcodes={result.barcodes}
              activeFieldId={selectedFieldId}
              hoveredFieldId={hoveredFieldId}
              activeBarcodeIndex={selectedBarcodeIndex}
              apiBaseUrl={API_BASE_URL}
              onFieldSelect={handlePreviewFieldSelect}
              onBarcodeSelect={handlePreviewBarcodeSelect}
            />
          ) : (
            <div className="empty-preview">
              <span className="empty-icon">🖼️</span>
              <p>AI 预览将在解析完成后显示于此处。</p>
              <p>悬停或点击左侧字段，对应区域会同步高亮并自动放大。</p>
            </div>
          )}
        </section>
      </section>
    </main>
    </>
  )
}

export default App
