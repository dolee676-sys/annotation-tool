import { t } from '../i18n.ts'
import { ProviderForm } from './ProviderForm.tsx'
import { ProviderList } from './ProviderList.tsx'
import type { ProviderEditorState } from '../hooks/useCustomProviders.ts'
import type { TestState } from './ProviderCard.tsx'
import type { AppState, SettingsPatch } from '../../../shared/types.ts'

interface AdvancedProvidersProps {
  state: AppState
  setState: (next: AppState) => void
  patch: (next: SettingsPatch, note?: string) => Promise<void>
  flash: (message: string) => void
  tests: Record<string, TestState>
  editor: ProviderEditorState | null
  setEditor: (editor: ProviderEditorState | null) => void
  savingProvider: boolean
  saveProvider: () => Promise<void>
  testProvider: (id: string) => Promise<void>
}

export function AdvancedProviders(props: AdvancedProvidersProps): JSX.Element {
  return (
    <details className="advanced-block">
      <summary>{t('高级：手动填写接口地址（一般不用）')}</summary>
      <p className="hint">
        {t('只有在使用公司内网、自建代理，或上面的服务商里没有你要的接口时，才需要改这里。')}
      </p>

      <details className="mini-advanced provider-guide">
        <summary>{t('怎么配置自定义接口、怎么购买 tokens')}</summary>
        <ol className="guide-steps">
          <li>{t('向服务商获取三样东西：Base URL、API Key、模型名。')}</li>
          <li>
            {t('Base URL 一般以')} <code>/v1</code> {t('结尾；不确定时看服务商文档。')}
          </li>
          <li>{t('在服务商控制台充值或购买 tokens 后，把 Key 和模型名填到上面的表单。')}</li>
          <li>{t('保存后点「测试」，能拉到模型列表就说明配置成功。')}</li>
        </ol>
        <p className="hint">
          {t('如果是中转或聚合服务，确认它兼容 OpenAI 协议；不要购买来源不明的低价 Key。')}
        </p>
      </details>

      {props.editor && (
        <ProviderForm
          editor={props.editor}
          setEditor={props.setEditor}
          savingProvider={props.savingProvider}
          saveProvider={props.saveProvider}
          flash={props.flash}
        />
      )}

      <ProviderList
        state={props.state}
        tests={props.tests}
        setState={props.setState}
        setEditor={props.setEditor}
        testProvider={props.testProvider}
        patch={props.patch}
        flash={props.flash}
      />

      <button
        className="ghost"
        onClick={() =>
          props.setEditor({ name: '', kind: 'openai', baseUrl: '', apiKey: '', priceIn: 0, priceOut: 0 })
        }
      >
        {t('添加自定义服务')}
      </button>
    </details>
  )
}
