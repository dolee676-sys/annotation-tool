/**
 * 更新提示 —— 从 `appBootstrap.ts` 迁出的更新器交互层。
 *
 * 为什么单独成模块：提示逻辑有两条分支（设置窗口可见弹对话框 / 不可见发
 * 系统通知）和一个跨调用的去重集合，是最容易在装配层被改坏的部分之一。
 * 隔离成工厂后，测试不需要装配整套服务就能覆盖全部分支。
 *
 * 依赖方向：只被 `appBootstrap.ts` 引用，不反向依赖它。
 */

/** 只写可见性判断用到的字段；真实窗口对象结构化兼容即可。 */
export interface UpdatePromptWindow {
  isDestroyed(): boolean
  isVisible(): boolean
}

/**
 * 提示所需的运行时上下文。全部用取值函数而不是直传对象，
 * 因为窗口与更新器都是启动后才建好的可空引用。
 */
export interface UpdatePromptContext {
  /** 当前设置窗口（可能为 null 或已销毁），决定走通知还是对话框。 */
  settingsWindow(): UpdatePromptWindow | null
  /** 用户点系统通知后打开设置窗口。 */
  openSettings(): void
  /** 用户在对话框里确认后触发下载。 */
  download(): void
  /** 界面文案。 */
  mt(key: string, params?: Record<string, string | number>): string
}

/** 弹窗与通知的宿主能力（appBootstrap 的 dialog/notification 结构化兼容）。 */
export interface UpdatePromptDialogDeps {
  dialog: {
    showMessageBox(
      window: unknown,
      options: Record<string, unknown>
    ): Promise<{ response: number }>
  }
  notification: {
    new (options: { title: string; body: string }): {
      on(event: string, listener: () => void): void
      show(): void
    }
    isSupported(): boolean
  }
}

/**
 * 造一个「发现新版本」提示函数。去重集合放在工厂闭包里，
 * 实例之间互不干扰，也避免在装配层留下可变模块状态。
 */
export function createUpdatePrompt(
  context: UpdatePromptContext,
  ui: UpdatePromptDialogDeps
): (latest: string) => void {
  // 同一版本只提示一次：重复弹窗是用户最反感的打扰，去重必须跨调用生效。
  const promptedUpdates = new Set<string>()

  return function promptUpdateDownload(latest: string): void {
    if (promptedUpdates.has(latest)) return
    promptedUpdates.add(latest)
    const settingsWindow = context.settingsWindow()
    const visible = Boolean(
      settingsWindow && !settingsWindow.isDestroyed() && settingsWindow.isVisible()
    )
    if (!visible) {
      if (ui.notification.isSupported()) {
        const note = new ui.notification({
          title: context.mt('发现新版本 v{version}', { version: latest }),
          body: context.mt('点此打开设置，下载并安装更新。')
        })
        note.on('click', () => context.openSettings())
        note.show()
      }
      return
    }

    const options: Record<string, unknown> = {
      type: 'info',
      title: context.mt('发现新版本'),
      message: context.mt('发现新版本 v{version}', { version: latest }),
      detail: context.mt('是否现在下载？下载完成后需要重启安装，配置和历史会保留。'),
      buttons: [context.mt('下载更新'), context.mt('稍后')],
      defaultId: 0,
      cancelId: 1,
      noLink: true
    }
    void ui.dialog.showMessageBox(settingsWindow, options).then((result) => {
      if (result.response === 0) void context.download()
    })
  }
}
