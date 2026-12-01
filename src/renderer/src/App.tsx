import { marked } from 'marked'
import { useCallback, useEffect, useRef, useState } from 'react'
import { isLocalAddress } from '../../shared/presets.ts'
import { t } from './i18n.ts'
import { readableError } from './logic/format.ts'
import { Icon } from './components/Icon.tsx'
import { useToast } from './hooks/useToast.ts'
import { useAppState, type Tab } from './hooks/useAppState.ts'
import { useUsage } from './hooks/useUsage.ts'
import { useFavorites } from './hooks/useFavorites.ts'
import { HomeTab } from './tabs/HomeTab.tsx'
import { AppsTab } from './tabs/AppsTab.tsx'
import { ModelsTab } from './tabs/ModelsTab.tsx'
import { PromptTab } from './tabs/PromptTab.tsx'
import { ProgrammingTab } from './tabs/ProgrammingTab.tsx'
import { HistoryTab } from './tabs/HistoryTab.tsx'
import { FavoritesTab } from './tabs/FavoritesTab.tsx'
import { UsageTab } from './tabs/UsageTab.tsx'
import { AboutTab } from './tabs/AboutTab.tsx'
import appIcon from './assets/app-icon.png'

marked.setOptions({ gfm: true, breaks: true })

const NAV: Array<{ id: Tab; label: string; icon: string }> = [
  { id: 'home', label: '首页', icon: 'home' },
  { id: 'apps', label: '应用范围', icon: 'apps' },
  { id: 'models', label: '模型服务', icon: 'chip' },
  { id: 'prompt', label: '注解提示词', icon: 'text' },
  { id: 'programming', label: '编程模式', icon: 'code' },
  { id: 'history', label: '历史记录', icon: 'clock' },
  { id: 'favorites', label: '收藏', icon: 'star' },
  { id: 'usage', label: '用量统计', icon: 'bars' },
  { id: 'about', label: '关于', icon: 'info' }
]

export function App(): JSX.Element {
  const [tab, setTab] = useState<Tab>('home')
  const [tabInitialized, setTabInitialized] = useState(false)
  const [hookBusy, setHookBusy] = useState(false)
  const tabRef = useRef(tab)

  const { toast, flash } = useToast()
  const handleNavigate = useCallback((nextTab: string) => {
    if (nextTab === 'programming') setTab('programming')
  }, [])
  const { state, setState, patch } = useAppState(flash, handleNavigate)
  const { usage, usageError, setUsage, refreshUsage } = useUsage(tab, tabRef)
  const { favorites, favoritesError, setFavorites, loadFavorites } = useFavorites(tab, tabRef)

  useEffect(() => {
    tabRef.current = tab
  }, [tab])

  useEffect(() => {
    if (!state || tabInitialized) return
    const hasUsableModel = state.providers.some(
      (provider) =>
        provider.models.length > 0 && (provider.hasKey || isLocalAddress(provider.baseUrl))
    )
    if (!state.settings.defaultModel || !hasUsableModel) setTab('models')
    setTabInitialized(true)
  }, [state, tabInitialized])

  const restartHook = async (): Promise<void> => {
    setHookBusy(true)
    try {
      setState(await window.zhujie.restartHook())
      flash(t('取词服务已重启'))
    } catch (error) {
      flash(readableError(error))
    } finally {
      setHookBusy(false)
    }
  }

  if (!state) {
    return <div className="boot">{t('正在读取本机配置…')}</div>
  }

  const settings = state.settings

  return (
    <div className="shell">
      <div className="titlebar">
        <div className="brand">
          <img className="brand-mark" src={appIcon} alt="" />
          <div>
            <strong>{t('注解')}</strong>
            <span>{t('划词 AI 助手')}</span>
          </div>
        </div>
        <div className="titlebar-spacer" />
        <span className={`hook-pill ${state.hookStatus}`}>
          <span className="dot" />
          {state.hookStatus === 'running'
            ? t('取词服务运行中')
            : state.hookStatus === 'error'
              ? t('取词服务异常')
              : t('取词服务未运行')}
        </span>
        <div className="win-actions">
          <button title={t('最小化')} onClick={() => void window.zhujie.minimizeWindow()}>
            ─
          </button>
          <button title={t('退出')} onClick={() => void window.zhujie.quitApp()}>
            ×
          </button>
        </div>
      </div>

      <div className="body">
        <aside className="sidebar">
          <nav>
            {NAV.map((item) => (
              <button
                key={item.id}
                className={tab === item.id ? 'nav-item active' : 'nav-item'}
                onClick={() => setTab(item.id)}
              >
                <Icon name={item.icon} />
                <span>{t(item.label)}</span>
              </button>
            ))}
          </nav>
          <div className="side-card">
            <div className="side-card-title">
              <span className={`live-dot ${settings.enabled ? 'on' : ''}`} />
              {settings.enabled ? t('划词注解已开启') : t('划词注解已暂停')}
            </div>
            <p>{t('选中任意文字，旁边会出现「注解」。')}</p>
            <label className="switch-row">
              <span>{t('总开关')}</span>
              <input
                type="checkbox"
                className="switch"
                checked={settings.enabled}
                onChange={(event) => void patch({ enabled: event.target.checked })}
              />
            </label>
          </div>
        </aside>

        <main className="content">
          {/* 各页常驻挂载、非激活时渲染 null：保持「首次进入才加载、离开后状态保留、
              IPC 监听常开、dirty 标记进入时刷新」的原有语义不变。 */}
          <HomeTab active={tab === 'home'} state={state} patch={patch} onNavigate={setTab} />
          <AppsTab
            active={tab === 'apps'}
            state={state}
            patch={patch}
            flash={flash}
            hookBusy={hookBusy}
            restartHook={restartHook}
            onNavigate={setTab}
          />
          <ModelsTab
            active={tab === 'models'}
            state={state}
            setState={setState}
            patch={patch}
            flash={flash}
          />
          <PromptTab active={tab === 'prompt'} state={state} patch={patch} flash={flash} />
          <ProgrammingTab active={tab === 'programming'} state={state} patch={patch} />
          <HistoryTab
            active={tab === 'history'}
            tabRef={tabRef}
            state={state}
            patch={patch}
            flash={flash}
            favorites={favorites}
            loadFavorites={loadFavorites}
            refreshUsage={refreshUsage}
          />
          <FavoritesTab
            active={tab === 'favorites'}
            favorites={favorites}
            favoritesError={favoritesError}
            loadFavorites={loadFavorites}
            setFavorites={setFavorites}
            flash={flash}
          />
          <UsageTab
            active={tab === 'usage'}
            usage={usage}
            usageError={usageError}
            setUsage={setUsage}
            refreshUsage={refreshUsage}
            flash={flash}
          />
          <AboutTab
            active={tab === 'about'}
            state={state}
            patch={patch}
            flash={flash}
            hookBusy={hookBusy}
            restartHook={restartHook}
          />
        </main>
      </div>

      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}