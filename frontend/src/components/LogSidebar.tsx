import { useEffect, useRef, useState } from 'react'

type LogLevel = 'DEBUG' | 'INFO' | 'WARNING' | 'ERROR' | 'CRITICAL'

interface LogEntry {
  time: string
  level: LogLevel
  name: string
  msg: string
}

interface Props {
  /** Base URL for the API, e.g. "" for proxied Vite dev server */
  apiBaseUrl?: string
}

export function LogSidebar({ apiBaseUrl = '' }: Props) {
  const [open, setOpen] = useState(false)
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [autoScroll, setAutoScroll] = useState(true)
  const [connected, setConnected] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)
  const errorCount = logs.filter(l => l.level === 'ERROR' || l.level === 'CRITICAL').length

  // Connect to SSE
  useEffect(() => {
    let source: EventSource | null = null
    let retryTimer: ReturnType<typeof setTimeout> | null = null

    const connect = () => {
      source = new EventSource(`${apiBaseUrl}/api/logs/stream`)
      source.onopen = () => setConnected(true)
      source.onmessage = (e) => {
        const entry = JSON.parse(e.data) as LogEntry
        setLogs(prev => {
          const next = prev.length >= 400 ? prev.slice(-399) : prev
          return [...next, entry]
        })
      }
      source.onerror = () => {
        setConnected(false)
        source?.close()
        // Auto-reconnect after 3s
        retryTimer = setTimeout(connect, 3000)
      }
    }

    connect()

    return () => {
      retryTimer && clearTimeout(retryTimer)
      source?.close()
    }
  }, [apiBaseUrl])

  // Auto-scroll to bottom
  useEffect(() => {
    if (autoScroll && bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight
    }
  }, [logs, autoScroll])

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    const atBottom = el.scrollHeight - el.scrollTop <= el.clientHeight + 32
    setAutoScroll(atBottom)
  }

  return (
    <>
      {/* ── Toggle button, always pinned to left edge ── */}
      <button
        className={`log-toggle${open ? ' log-toggle--open' : ''}`}
        onClick={() => setOpen(v => !v)}
        title={open ? '收起日志面板' : '展开日志面板'}
        aria-label={open ? '收起日志面板' : '展开日志面板'}
      >
        <span className="log-toggle-arrow">{open ? '◀' : '▶'}</span>
        <span className={`log-toggle-dot${connected ? ' log-toggle-dot--on' : ''}`} />
        {!open && errorCount > 0 && (
          <span className="log-toggle-badge">{errorCount}</span>
        )}
      </button>

      {/* ── Sidebar panel ── */}
      <aside className={`log-sidebar${open ? ' log-sidebar--open' : ''}`}>
        <header className="log-sidebar-header">
          <span className="log-sidebar-title">后端日志</span>
          <div className="log-sidebar-actions">
            <button
              className={`log-btn${autoScroll ? ' log-btn--active' : ''}`}
              onClick={() => {
                const newVal = !autoScroll
                setAutoScroll(newVal)
                if (newVal && bodyRef.current) {
                  bodyRef.current.scrollTop = bodyRef.current.scrollHeight
                }
              }}
              title={autoScroll ? '暂停自动滚动' : '恢复自动滚动'}
            >
              {autoScroll ? '⬇ 跟随' : '⏸ 已暂停'}
            </button>
            <button
              className="log-btn"
              onClick={() => setLogs([])}
              title="清空日志"
            >
              清空
            </button>
          </div>
        </header>

        <div
          className="log-body"
          ref={bodyRef}
          onScroll={handleScroll}
        >
          {logs.length === 0 ? (
            <div className="log-empty">等待日志…</div>
          ) : (
            logs.map((entry, i) => (
              <div
                key={i}
                className={`log-entry log-entry--${entry.level.toLowerCase()}`}
              >
                <span className="log-time">{entry.time}</span>
                <span className="log-level">{entry.level}</span>
                <span className="log-name">{entry.name}</span>
                <span className="log-msg">{entry.msg}</span>
              </div>
            ))
          )}
        </div>

        {/* Connection status bar */}
        <div className={`log-status-bar${connected ? ' log-status-bar--on' : ''}`}>
          <span className="log-status-dot" />
          {connected ? '已连接' : '连接断开，重试中…'}
        </div>
      </aside>
    </>
  )
}
