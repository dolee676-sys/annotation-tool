import { useCallback, useMemo, useState } from 'react'
import type { AppEntry, AppState, SettingsPatch } from '../../../shared/types.ts'
import { isLocalAddress } from '../../../shared/presets.ts'
import { t } from '../i18n.ts'
import type { Tab } from '../hooks/useAppState.ts'
import { useActivationEffect } from '../hooks/useActivationEffect.ts'
import { normalizeAppName } from '../../../shared/appNames.ts'
import { relativeTime } from '../logic/display.ts'

interface AppRow {
  key: string
  processName: string
  label: string
  running: boolean
  installed: boolean
  count: number
  lastSeen: number
  title?: string
}

interface AppsTabProps {
  active: boolean
  state: AppState
  patch: (next: SettingsPatch, note?: string) => Promise<void>
  flash: (message: string) => void
  onNavigate: (tab: Tab) => void
  hookBusy: boolean
  restartHook: () => Promise<void>
}

export function AppsTab({
  active,
  state,
  patch,
  flash,
  onNavigate,
  hookBusy,
  restartHook
}: AppsTabProps): JSX.Element | null {
  const [apps, setApps] = useState<AppEntry[] | null>(null)
  const [appsLoading, setAppsLoading] = useState(false)
  const [appsError, setAppsError] = useState('')
  const [appQuery, setAppQuery] = useState('')
  const [appInput, setAppInput] = useState('')

  const loadApps = useCallback(async (force = false) => {
    setAppsLoading(true)
    setAppsError('')
    try {
      setApps(await window.zhujie.listApps(force))
    } catch (error) {
      setAppsError(error instanceof Error ? error.message : t('扫描应用失败'))
    } finally {
      setAppsLoading(false)
    }
  }, [])

  useActivationEffect(active, () => {
    if (apps === null) void loadApps()
  }, [apps, loadApps])

  const modelOptions = useMemo(() => {
    const list: Array<{ providerId: string; providerName: string; model: string }> = []
    for (const provider of state.providers) {
      if (!isLocalAddress(provider.baseUrl) && !provider.hasKey) continue
      for (const model of provider.models) {
        list.push({ providerId: provider.id, providerName: provider.name, model })
      }
    }
    return list
  }, [state])

  const appRows = useMemo(() => {
    const map = new Map<string, AppRow>()
    for (const entry of apps ?? []) {
      const key = normalizeAppName(entry.processName)
      map.set(key, {
        key,
        processName: entry.processName,
        label: entry.name,
        running: entry.running,
        installed: entry.installed,
        count: 0,
        lastSeen: 0,
        title: entry.title
      })
    }
    for (const detected of state.settings.detectedApps) {
      const key = normalizeAppName(detected.name)
      const existing = map.get(key)
      if (existing) {
        existing.count = detected.count
        existing.lastSeen = detected.lastSeen
      } else {
        map.set(key, {
          key,
          processName: detected.name.endsWith('.exe') ? detected.name : `${detected.name}.exe`,
          label: detected.name.replace(/\.exe$/i, ''),
          running: false,
          installed: false,
          count: detected.count,
          lastSeen: detected.lastSeen
        })
      }
    }
    for (const name of state.settings.whitelist) {
      const key = normalizeAppName(name)
      if (!map.has(key)) {
        map.set(key, {
          key,
          processName: name,
          label: name.replace(/\.exe$/i, ''),
          running: false,
          installed: false,
          count: 0,
          lastSeen: 0
        })
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      if (a.running !== b.running) return a.running ? -1 : 1
      if (a.count !== b.count) return b.count - a.count
      return a.label.localeCompare(b.label, 'zh-CN')
    })
  }, [apps, state.settings.detectedApps, state.settings.whitelist])

  const visibleAppRows = useMemo(() => {
    const query = appQuery.trim().toLowerCase()
    if (!query) return appRows
    return appRows.filter(
      (row) =>
        row.label.toLowerCase().includes(query) ||
        row.processName.toLowerCase().includes(query) ||
        (row.title ?? '').toLowerCase().includes(query)
    )
  }, [appRows, appQuery])

  if (!active) return null
  const settings = state.settings
  const runningCount = apps?.filter((app) => app.running).length ?? 0
  const isRowWhitelisted = (key: string): boolean =>
    settings.whitelist.some((item) => normalizeAppName(item) === key)
  const toggleAppRow = (row: AppRow): void => {
    const exists = isRowWhitelisted(row.key)
    const next = exists
      ? settings.whitelist.filter((item) => normalizeAppName(item) !== row.key)
      : [...settings.whitelist, row.processName]
    void patch(
      { whitelist: next },
      exists ? t('已移出：{name}', { name: row.label }) : t('已加入：{name}', { name: row.label })
    )
  }
  const addApp = (): void => {
    const name = appInput.trim()
    if (!name) return
    if (settings.whitelist.includes(name)) {
      flash(t('已在列表中'))
      return
    }
    void patch({ whitelist: [...settings.whitelist, name] }, t('已加入：{name}', { name }))
    setAppInput('')
  }

  return (
    <section className="section">
      <header className="section-head">
        <div>
          <h1>{t('应用范围')}</h1>
          <p>{t('决定哪些应用里选中文字时会出现「注解」小框。')}</p>
        </div>
      </header>

      {modelOptions.length === 0 && (
        <div className="notice-card">
          <div>
            <strong>{t('还没有可用模型')}</strong>
            <p>{t('先启动 Ollama 或 LM Studio，再点「测试 / 拉取模型」。也可以添加任意 OpenAI 兼容接口。')}</p>
          </div>
          <button className="primary" onClick={() => onNavigate('models')}>
            {t('去配置')}
          </button>
        </div>
      )}

      <div className="choice-grid">
        <button
          className={settings.filterMode === 'all' ? 'choice active' : 'choice'}
          onClick={() => void patch({ filterMode: 'all' })}
        >
          <strong>{t('全部应用')}</strong>
          <span>{t('浏览器、PDF、Office、编辑器里都能用')}</span>
        </button>
        <button
          className={settings.filterMode === 'whitelist' ? 'choice active' : 'choice'}
          onClick={() => void patch({ filterMode: 'whitelist' })}
        >
          <strong>{t('仅指定应用')}</strong>
          <span>{t('只在下面勾选的应用中出现')}</span>
        </button>
      </div>

      <div className="panel-card">
        <div className="card-head">
          <h2>{t('应用列表')}</h2>
          <div className="app-tools">
            <span className="muted">
              {apps ? t('{count} 个应用', { count: appRows.length }) : t('扫描中…')}
              {runningCount > 0 ? ` · ${t('{count} 个运行中', { count: runningCount })}` : ''}
            </span>
            <button className="link" onClick={() => void loadApps(true)} disabled={appsLoading}>
              {appsLoading ? t('扫描中…') : t('刷新')}
            </button>
          </div>
        </div>

        <div className="app-search">
          <input
            value={appQuery}
            placeholder={t('搜索应用，例如 Chrome、微信、VS Code')}
            onChange={(event) => setAppQuery(event.target.value)}
          />
          {appQuery && (
            <button className="link" onClick={() => setAppQuery('')}>
              {t('清除')}
            </button>
          )}
        </div>

        {appsError && (
          <div className="test-error">
            {t('扫描应用失败：{error}', { error: appsError })}
            <button className="link" onClick={() => void loadApps(true)}>
              {t('重试')}
            </button>
          </div>
        )}

        {appsLoading && !apps && <p className="hint">{t('正在扫描电脑上的应用…')}</p>}

        {visibleAppRows.length === 0 ? (
          <div className="empty">
            {appQuery
              ? t('没有找到匹配的应用，换个关键词试试。')
              : t('没有扫描到应用，可以在下面手动输入进程名。')}
          </div>
        ) : (
          <ul className="app-list tall">
            {visibleAppRows.map((row) => (
              <li key={row.key}>
                <label className="app-row">
                  <input
                    type="checkbox"
                    checked={isRowWhitelisted(row.key)}
                    disabled={settings.filterMode !== 'whitelist'}
                    onChange={() => toggleAppRow(row)}
                  />
                  <span className="app-avatar">{row.label.slice(0, 1).toUpperCase()}</span>
                  <span className="app-info">
                    <span className="app-name">
                      {row.label}
                      {row.running && <span className="badge-running">{t('运行中')}</span>}
                      {row.count > 0 && (
                        <span className="badge-detected">{t('用过 {count} 次', { count: row.count })}</span>
                      )}
                    </span>
                    <span className="app-exe">
                      {row.processName}
                      {row.title ? ` · ${row.title}` : ''}
                    </span>
                  </span>
                  <span className="app-meta">
                    {row.lastSeen
                      ? t('上次使用：{time}', { time: relativeTime(row.lastSeen) })
                      : row.installed
                        ? t('已安装')
                        : ''}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}

        <div className="inline-form">
          <input
            value={appInput}
            placeholder={t('手动输入应用名或进程名，例如 chrome 或 WeChat')}
            onChange={(event) => setAppInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') addApp()
            }}
          />
          <button onClick={addApp} disabled={!appInput.trim()}>
            {t('添加')}
          </button>
        </div>
        <p className="hint">
          {settings.filterMode === 'all'
            ? t('当前是「全部应用」；切换到「仅指定应用」后，才能勾选下面的应用。')
            : t('勾选后，只有这些应用里划词才会出现小框。')}
          {t('勾选保存的是真实进程名（如 msedge.exe）；手动输入按进程名精确匹配，可省略 .exe。')}
          {t('应用列表会自动扫描电脑上已安装和正在运行的程序；在注解面板和设置窗口内不会触发。')}
        </p>
      </div>

      {state.hookStatus === 'error' && (
        <div className="warn-card">
          <strong>{t('取词服务启动失败')}</strong>
          <p>{state.hookError}</p>
          <p className="muted">{t('可尝试以管理员身份运行，或检查是否有安全软件拦截全局钩子。')}</p>
          <button className="ghost" disabled={hookBusy} onClick={() => void restartHook()}>
            {hookBusy ? t('正在重启…') : t('重启取词服务')}
          </button>
        </div>
      )}
    </section>
  )
}