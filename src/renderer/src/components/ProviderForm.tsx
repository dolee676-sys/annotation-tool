import type { ProviderKind } from '../../../shared/types.ts'
import { t } from '../i18n.ts'
import type { ProviderEditorState } from '../hooks/useCustomProviders.ts'

interface ProviderFormProps {
  editor: ProviderEditorState
  setEditor: (editor: ProviderEditorState | null) => void
  savingProvider: boolean
  saveProvider: () => Promise<void>
  flash: (message: string) => void
}

export function ProviderForm({
  editor,
  setEditor,
  savingProvider,
  saveProvider,
  flash
}: ProviderFormProps): JSX.Element {
  return (
    <div className="panel-card editor">
      <div className="card-head">
        <h2>{editor.id ? t('编辑服务') : t('添加服务')}</h2>
        <button className="link" onClick={() => setEditor(null)}>
          {t('取消')}
        </button>
      </div>
      <div className="form-grid">
        <label>
          <span>{t('名称')}</span>
          <input
            value={editor.name}
            placeholder={t('例如 公司内网模型')}
            onChange={(event) => setEditor({ ...editor, name: event.target.value })}
          />
        </label>
        <label>
          <span>{t('协议')}</span>
          <select
            value={editor.kind}
            onChange={(event) =>
              setEditor({ ...editor, kind: event.target.value as ProviderKind })
            }
          >
            <option value="openai">{t('OpenAI 兼容')}</option>
            <option value="ollama">{t('Ollama 原生')}</option>
          </select>
        </label>
        <label className="full">
          <span>Base URL</span>
          <input
            value={editor.baseUrl}
            placeholder="http://127.0.0.1:11434 or http://127.0.0.1:1234/v1"
            onChange={(event) => setEditor({ ...editor, baseUrl: event.target.value })}
          />
        </label>
        <label className="full">
          <span>{t('API Key（可选，保存在本机密钥存储）')}</span>
          <input
            type="password"
            value={editor.apiKey}
            placeholder={t('留空表示不修改已保存的密钥')}
            onChange={(event) => setEditor({ ...editor, apiKey: event.target.value })}
          />
        </label>
        <label>
          <span>{t('输入价格（元 / 百万 tokens）')}</span>
          <input
            type="number"
            min="0"
            step="0.1"
            value={editor.priceIn}
            onChange={(event) =>
              setEditor({ ...editor, priceIn: Math.max(0, Number(event.target.value) || 0) })
            }
          />
        </label>
        <label>
          <span>{t('输出价格（元 / 百万 tokens）')}</span>
          <input
            type="number"
            min="0"
            step="0.1"
            value={editor.priceOut}
            onChange={(event) =>
              setEditor({ ...editor, priceOut: Math.max(0, Number(event.target.value) || 0) })
            }
          />
        </label>
      </div>
      <p className="hint">{t('费用按这里的价格估算；内置服务商已带默认价目，本机模型为 0。')}</p>
      <div className="form-actions">
        <button
          className="primary"
          disabled={savingProvider}
          onClick={() => void saveProvider()}
        >
          {savingProvider ? t('保存中…') : t('保存')}
        </button>
        {editor.id && (
          <button
            className="ghost danger"
            onClick={async () => {
              await window.zhujie.saveProvider({
                id: editor.id,
                name: editor.name,
                kind: editor.kind,
                baseUrl: editor.baseUrl,
                apiKey: null
              })
              flash(t('已清除密钥'))
            }}
          >
            {t('清除密钥')}
          </button>
        )}
      </div>
    </div>
  )
}
