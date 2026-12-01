import { useEffect, useState } from 'react'
import type { AppState, SettingsPatch, UpdateProgress } from '../../../shared/types.ts'
import { t } from '../i18n.ts'
import { readableError } from '../logic/format.ts'

interface AboutTabProps {
  active: boolean
  state: AppState
  patch: (next: SettingsPatch, note?: string) => Promise<void>
  flash: (message: string) => void
  hookBusy: boolean
  restartHook: () => Promise<void>
}

export function AboutTab({
  active,
  state,
  patch,
  flash,
  hookBusy,
  restartHook
}: AboutTabProps): JSX.Element | null {
  const [updateProgress, setUpdateProgress] = useState<UpdateProgress | null>(null)

  useEffect(
    () => window.zhujie.on('update:progress', (payload) => setUpdateProgress(payload)),
    []
  )

  const downloadUpdate = async (): Promise<void> => {
    try {
      const status = await window.zhujie.downloadUpdate()
      if (status.phase === 'error') flash(status.message ?? t('下载更新失败'))
    } catch (error) {
      flash(readableError(error))
    }
  }

  if (!active) return null
  const settings = state.settings
  return (
    <section className="section">
      <header className="section-head">
        <div>
          <h1>{t('关于')}</h1>
          <p>{t('划词注解 · 本地优先的阅读辅助工具。')}</p>
        </div>
      </header>

      <div className="panel-card about-grid">
        <div>
          <span className="muted">{t('版本')}</span>
          <strong>{state.version}</strong>
        </div>
        <div>
          <span className="muted">{t('制作')}</span>
          <strong>piona</strong>
        </div>
        <div>
          <span className="muted">GitHub</span>
          <a
            className="link"
            href="https://github.com/dolee676-sys/annotation-tool"
            target="_blank"
            rel="noreferrer"
          >
            dolee676-sys/annotation-tool
          </a>
        </div>
        <div>
          <span className="muted">{t('平台')}</span>
          <strong>{state.platform}</strong>
        </div>
        <div>
          <span className="muted">{t('取词服务')}</span>
          <div className="copy-line">
            <strong>
              {state.hookStatus === 'running' ? t('运行中') : state.hookStatus}
            </strong>
            <button className="link" disabled={hookBusy} onClick={() => void restartHook()}>
              {hookBusy ? t('重启中…') : t('重启')}
            </button>
          </div>
        </div>
        <div>
          <span className="muted">{t('数据目录')}</span>
          <div className="copy-line">
            <code title={state.dataDir}>{state.dataDir}</code>
            <button
              className="link"
              onClick={() => {
                void window.zhujie.writeClipboard(state.dataDir)
                flash(t('路径已复制'))
              }}
            >
              {t('复制')}
            </button>
          </div>
        </div>
      </div>

      <div className="panel-card support-card">
        <div className="card-head">
          <h2>{t('支持项目')}</h2>
        </div>
        <p className="muted">
          {t('如果你觉得好用，欢迎到 GitHub 给这个项目点个 Star。')}{' '}
          <a
            className="link"
            href="https://github.com/dolee676-sys/annotation-tool"
            target="_blank"
            rel="noreferrer"
          >
            {t('去点 Star')}
          </a>
        </p>
        <p className="muted">{t('谢谢支持！')}</p>
      </div>

      <div className="panel-card update-card">
        <div className="card-head">
          <h2>{t('版本更新')}</h2>
          <span className="muted">{t('当前 v{version}', { version: state.version })}</span>
        </div>
        <p className="muted">
          {state.update.phase === 'idle' &&
            t('应用会在启动后自动检查 GitHub Releases。')}
          {state.update.phase === 'checking' && t('正在检查更新…')}
          {state.update.phase === 'latest' &&
            (state.update.latestVersion === state.version
              ? t('已是最新版本 v{version}', { version: state.version })
              : t('线上最新 v{latest}；当前本地 v{current}（本地构建较新）', {
                  latest: state.update.latestVersion ?? '',
                  current: state.version
                }))}
          {state.update.phase === 'available' &&
            t('发现新版本 v{version}。{action}', {
              version: state.update.latestVersion ?? '',
              action: settings.autoDownloadUpdates
                ? t('正在自动下载…')
                : t('点击「下载更新」后再下载。')
            })}
          {state.update.phase === 'downloading' &&
            t('正在下载 v{version}（{percent}%）。', {
              version: state.update.latestVersion ?? '',
              percent: updateProgress?.progress ?? state.update.progress ?? 0
            })}
          {state.update.phase === 'ready' &&
            t('v{version} 已下载并通过 SHA-256 校验；重启后替换程序文件，配置和历史会保留。', {
              version: state.update.latestVersion ?? ''
            })}
          {state.update.phase === 'error' &&
            (state.update.latestVersion ? t('更新未完成。') : t('检查更新失败。'))}
        </p>
        {state.update.phase === 'downloading' && (
          <div className="update-progress">
            <span
              style={{
                width: `${Math.min(
                  100,
                  updateProgress?.progress ?? state.update.progress ?? 0
                )}%`
              }}
            />
          </div>
        )}
        {state.update.phase === 'error' && (
          <p className="test-error">{state.update.message}</p>
        )}
        <div className="update-actions">
          <button
            className="ghost"
            disabled={['checking', 'downloading', 'ready'].includes(state.update.phase)}
            onClick={() => void window.zhujie.checkUpdates()}
          >
            {state.update.phase === 'checking' ? t('检查中…') : t('检查更新')}
          </button>
          {state.update.phase === 'available' && (
            <button className="primary" onClick={() => void downloadUpdate()}>
              {t('下载更新')}
            </button>
          )}
          {state.update.phase === 'error' && state.update.latestVersion && (
            <button className="primary" onClick={() => void downloadUpdate()}>
              {t('重试下载')}
            </button>
          )}
          {state.update.phase === 'ready' && (
            <button
              className="primary"
              onClick={async () => {
                const result = await window.zhujie.installUpdate()
                if (!result.ok) flash(result.error ?? t('更新失败'))
              }}
            >
              {t('重启并更新')}
            </button>
          )}
          <button className="link" onClick={() => void window.zhujie.openReleasePage()}>
            {t('打开发布页')}
          </button>
        </div>
        <label className="switch-row update-auto">
          <span>{t('启动时检查更新')}</span>
          <input
            type="checkbox"
            className="switch"
            checked={settings.checkUpdatesOnStartup}
            onChange={(event) =>
              void patch({ checkUpdatesOnStartup: event.target.checked })
            }
          />
        </label>
        <label className="switch-row update-auto">
          <span>{t('发现新版本后自动下载')}</span>
          <input
            type="checkbox"
            className="switch"
            checked={settings.autoDownloadUpdates}
            onChange={(event) => void patch({ autoDownloadUpdates: event.target.checked })}
          />
        </label>
        <p className="hint">
          {t('关闭时只弹出提示，点「下载更新」后才下载；无论开关如何，都需要你点「重启并更新」才会替换程序。')}
        </p>
        <p className="hint">
          {t('安装包未做代码签名；SHA-256 主要防传输损坏，不能完全防止发布账号被入侵。只从本仓库 Releases 更新，介意供应链风险可关闭自动下载。')}
        </p>
      </div>

      <div className="panel-card">
        <div className="card-head">
          <h2>{t('启动')}</h2>
          <input
            type="checkbox"
            className="switch"
            checked={settings.launchAtLogin}
            onChange={(event) => void patch({ launchAtLogin: event.target.checked })}
          />
        </div>
        <p className="muted">{t('开机后自动在托盘运行，不弹窗；需要时点托盘图标打开设置。')}</p>
      </div>

      <div className="panel-card">
        <div className="card-head">
          <h2>{t('隐私')}</h2>
        </div>
        <p className="prose">
          {t('配置、用量记录、历史对话和综合摘要都只保存在本机数据目录。历史和摘要是明文文件，未做额外加密。默认开启「仅本机」，请求只会发往 localhost。关闭后才会使用你自行配置的云端接口；本应用没有内置遥测、账号或云同步。')}
        </p>
      </div>

      <div className="panel-card">
        <div className="card-head">
          <h2>{t('参考项目与许可')}</h2>
          <span className="muted">{t('MIT · 制作 piona')}</span>
        </div>
        <ul className="ref-list">
          <li>
            <a href="https://github.com/0xfullex/selection-hook" target="_blank" rel="noreferrer">
              selection-hook
            </a>
            <span className="license">MIT</span>
            <span>{t('全局划词取词与鼠标/键盘钩子，返回文本、坐标与应用名。')}</span>
          </li>
          <li>
            <a href="https://github.com/zcx960/AIA-selection-assistan" target="_blank" rel="noreferrer">
              AIA-selection-assistan
            </a>
            <span className="license">MIT</span>
            <span>{t('Electron 划词助手的交互与窗口定位思路参考。')}</span>
          </li>
          <li>
            <a href="https://github.com/CherryHQ/cherry-studio" target="_blank" rel="noreferrer">
              Cherry Studio
            </a>
            <span className="license warn">AGPL-3.0</span>
            <span>{t('划词助手产品形态调研；未复用其代码。')}</span>
          </li>
          <li>
            <a href="https://github.com/pot-app/pot-desktop" target="_blank" rel="noreferrer">
              pot-desktop
            </a>
            <span className="license warn">GPL-3.0</span>
            <span>{t('划词翻译交互调研；仓库已归档，未复用其代码。')}</span>
          </li>
          <li>
            <a href="https://github.com/nextai-translator/nextai-translator" target="_blank" rel="noreferrer">
              nextai-translator
            </a>
            <span className="license warn">AGPL-3.0</span>
            <span>{t('桌面划词产品调研；未复用其代码。')}</span>
          </li>
        </ul>
        <p className="hint">
          {t('本项目直接依赖 MIT 的 selection-hook 与常用开源库；GPL/AGPL 项目仅作产品与交互调研，未复制其代码。')}
        </p>
      </div>
    </section>
  )
}