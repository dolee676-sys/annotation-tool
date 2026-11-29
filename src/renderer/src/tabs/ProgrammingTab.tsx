import { useEffect, useState } from 'react'
import type { AppState, ProjectIndexInfo, SettingsPatch } from '../../../shared/types'
import { t } from '../i18n'

interface ProgrammingTabProps {
  active: boolean
  state: AppState
  patch: (next: SettingsPatch, note?: string) => Promise<void>
}

export function ProgrammingTab({
  active,
  state,
  patch
}: ProgrammingTabProps): JSX.Element | null {
  const [programmingPromptDraft, setProgrammingPromptDraft] = useState('')
  const [programmingPromptDirty, setProgrammingPromptDirty] = useState(false)
  const [projectInfo, setProjectInfo] = useState<ProjectIndexInfo | null>(null)
  const [projectBusy, setProjectBusy] = useState(false)

  useEffect(() => {
    if (state && !programmingPromptDirty) {
      setProgrammingPromptDraft(state.settings.programmingPrompt ?? '')
    }
  }, [state, programmingPromptDirty])

  const saveProgrammingPrompt = async (): Promise<void> => {
    await patch(
      { programmingPrompt: programmingPromptDraft },
      t('编程模式提示词已保存')
    )
    setProgrammingPromptDirty(false)
  }

  const clearProgrammingPrompt = async (): Promise<void> => {
    setProgrammingPromptDraft('')
    setProgrammingPromptDirty(false)
    await patch({ programmingPrompt: '' }, t('编程模式提示词已清空'))
  }

  const pickCurrentProject = async (): Promise<void> => {
    const path = await window.zhujie.projectPickFolder()
    if (path) await patch({ currentProjectPath: path }, t('已选择当前项目'))
  }

  const pickReferenceProject = async (): Promise<void> => {
    const path = await window.zhujie.projectPickFolder()
    if (path) await patch({ referenceProjectPath: path }, t('已选择参考项目'))
  }

  const previewProject = async (): Promise<void> => {
    setProjectBusy(true)
    try {
      setProjectInfo(await window.zhujie.projectPreview())
    } finally {
      setProjectBusy(false)
    }
  }

  if (!active) return null
  const settings = state.settings
  return (
    <section className="section">
      <header className="section-head">
        <div>
          <h1>{t('编程模式')}</h1>
          <p>{t('面向「照着写好的项目抄着学」的场景：绑定当前项目与参考项目，提问时 AI 基于整份项目和两者差异帮你定位漏配/报错。')}</p>
        </div>
        <button
          className={settings.domainMode === 'programming' ? 'primary' : 'ghost'}
          onClick={() =>
            void patch({
              domainMode: settings.domainMode === 'programming' ? 'general' : 'programming'
            })
          }
        >
          {settings.domainMode === 'programming' ? t('已开启编程模式') : t('开启编程模式')}
        </button>
      </header>

      <div className="panel-card">
        <div className="card-head"><h2>{t('当前项目（你在写的）')}</h2></div>
        <p className="muted">{t('填好路径后会一直记住，除非你修改。提问时 AI 会读取这份项目的配置与相关代码。')}</p>
        <div className="row">
          <input
            type="text"
            key={settings.currentProjectPath}
            defaultValue={settings.currentProjectPath}
            placeholder="D:/path/to/your-project"
            onBlur={(event) => void patch({ currentProjectPath: event.target.value })}
          />
          <button className="ghost" onClick={() => void pickCurrentProject()}>
            {t('选择文件夹')}
          </button>
        </div>
      </div>

      <div className="panel-card">
        <div className="card-head"><h2>{t('参考项目（写好的）')}</h2></div>
        <p className="muted">{t('可选。AI 会对比两份项目，列出「参考有、当前缺/不同」的文件与配置差异，帮你找漏配。')}</p>
        <div className="row">
          <input
            type="text"
            key={settings.referenceProjectPath}
            defaultValue={settings.referenceProjectPath}
            placeholder="D:/path/to/reference-project"
            onBlur={(event) => void patch({ referenceProjectPath: event.target.value })}
          />
          <button className="ghost" onClick={() => void pickReferenceProject()}>
            {t('选择文件夹')}
          </button>
        </div>
      </div>

      <div className="panel-card">
        <div className="card-head"><h2>{t('读取方式与范围')}</h2></div>
        <div className="seg">
          <button
            className={settings.projectMode === 'retrieve' ? 'on' : ''}
            onClick={() => void patch({ projectMode: 'retrieve' })}
          >
            {t('智能检索')}
          </button>
          <button
            className={settings.projectMode === 'all' ? 'on' : ''}
            onClick={() => void patch({ projectMode: 'all' })}
          >
            {t('全部源码')}
          </button>
        </div>
        <p className="muted">{t('智能检索：按问题挑相关代码；报错指向的文件会优先读取并带上行号，再补充导入/调用文件。配置和差异全量带上。全部源码：读取全部代码，不设字数上限。')}</p>
        <p className="muted">{t('普通提问按需读取项目：概念解释只带当前文件；报错、文件路径、代码实现、对照参考项目或顶部检查才扫描项目。')}</p>
        <p className="muted">{t('可直接粘贴完整报错栈，带文件路径和行号时定位更准确')}</p>
        <label className="field">
          <span>{t('始终包含的文件（相对路径，每行一个）')}</span>
          <textarea
            className="prompt-box"
            key={settings.projectInclude.join('\n')}
            defaultValue={settings.projectInclude.join('\n')}
            placeholder={'src/main/resources/application.yml'}
            onBlur={(event) =>
              void patch({
                projectInclude: event.target.value
                  .split(/\r?\n/)
                  .map((s) => s.trim())
                  .filter(Boolean)
              })
            }
          />
        </label>
        <div className="row">
          <button className="primary" disabled={projectBusy} onClick={() => void previewProject()}>
            {projectBusy ? t('索引中…') : t('预览索引与差异')}
          </button>
        </div>
        {projectInfo && (
          <div className="muted">
            {projectInfo.ok ? (
              <>
                <div>{t('当前项目')}：{projectInfo.currentPath}</div>
                <div>{t('文件')} {projectInfo.fileCount} · {t('配置')} {projectInfo.configCount}</div>
                {projectInfo.evidenceFiles.length > 0 && (
                  <div>{t('报错证据文件')}：{projectInfo.evidenceFiles.join(', ')}</div>
                )}
                {projectInfo.unresolvedFiles.length > 0 && (
                  <div>{t('未能定位的报错文件')}：{projectInfo.unresolvedFiles.join(', ')}</div>
                )}
                {projectInfo.missing.length > 0 && (
                  <div>{t('参考有而当前缺')}：{projectInfo.missing.join(', ')}</div>
                )}
                {projectInfo.changed.length > 0 && (
                  <div>{t('内容不同')}：{projectInfo.changed.join(', ')}</div>
                )}
              </>
            ) : (
              <div>{projectInfo.error}</div>
            )}
          </div>
        )}
      </div>

      <div className="panel-card">
        <div className="card-head">
          <h2>{t('编程模式提示词')}</h2>
          <span className="muted">{t('{count} 字', { count: programmingPromptDraft.length })}</span>
        </div>
        <p className="muted">{t('这里写什么就发什么，应用只额外加选中/上下文/项目资料的边界标记和安全前缀。留空则使用内置编程排错提示词（仍会带项目资料）。')}</p>
        <textarea
          className="prompt-box"
          value={programmingPromptDraft}
          onChange={(event) => {
            setProgrammingPromptDraft(event.target.value)
            setProgrammingPromptDirty(true)
          }}
          placeholder={t('例如：你是一位资深技术专家。结合项目资料定位我的问题；先给结论，再指出漏配/报错的文件与行；不得编造 API、签名、默认值或版本行为。')}
          spellCheck={false}
        />
        <div className="prompt-foot">
          <span className="muted">{t('留空 = 使用内置编程排错提示词。')}</span>
          <div className="head-actions">
            <button className="ghost" onClick={() => void clearProgrammingPrompt()}>
              {t('清空')}
            </button>
            <button
              className="primary"
              disabled={!programmingPromptDirty}
              onClick={() => void saveProgrammingPrompt()}
            >
              {t('保存')}
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}