/**
 * en-US · Programming — 编程模式 / 检查 / 全盘诊断
 *
 * 键为中文原文，值为英文译文。键名与文案逐字保持拆分前的原文。
 * 共 66 个键。
 */
export const programming: Record<string, string> = {
  '通用': 'General',
  '编程': 'Programming',
  '选择模式': 'Choose a mode',
  '通用模式用于日常阅读；编程模式绑定项目，帮你照着写好的项目排查漏配/报错。':
    'General mode is for everyday reading; Programming mode binds your projects and checks missing config/errors against a finished reference project.',
  '通用模式': 'General mode',
  '划词注解 / 提问，结合上下文解释文章、概念、代码。':
    'Select-to-annotate / ask, explaining prose, concepts, and code with context.',
  '点击切换': 'Click to switch',
  '绑定当前项目与参考项目，AI 通读项目与两者差异，定位漏配/报错。':
    'Bind the current and reference projects; the AI reads both and their diff to locate missing config/errors.',
  '按应用自动切换模式': 'Switch mode automatically by app',
  '开启后，编辑器（IntelliJ IDEA、PyCharm、VS Code、Cursor、VSCodium）自动使用编程模式，其他应用自动使用通用模式。':
    'When on, editors (IntelliJ IDEA, PyCharm, VS Code, Cursor, VSCodium) use Programming mode automatically; other apps use General mode.',
  '编程模式设置': 'Programming mode settings',
  '通用提示词设置': 'General prompt settings',
  '编程模式提示词': 'Programming mode prompt',
  '留空 = 使用内置编程排错提示词。': 'Blank = use the built-in programming debugging prompt.',
  '留空 = 使用通用提示词。': 'Leave blank = use the general prompt.',
  '编程模式提示词已保存': 'Programming prompt saved',
  '编程模式提示词已清空': 'Programming prompt cleared',
  '清空': 'Clear',
  '编程模式：使用你在设置里写的编程模式提示词': 'Programming mode: uses the programming prompt you wrote in Settings',
  '编程模式': 'Programming mode',
  '编程模式设置（项目 / 提示词）': 'Programming mode settings (projects / prompt)',
  '开启编程模式': 'Enable programming mode',
  '已开启编程模式': 'Programming mode on',
  '关闭编程模式，回到通用': 'Turn off programming mode and return to General',
  '当前项目（你在写的）': 'Current project (the one you are writing)',
  '参考项目（写好的）': 'Reference project (the finished one)',
  '选择文件夹': 'Choose folder',
  '读取方式与范围': 'Read mode & scope',
  '全盘诊断': 'Full diagnosis',
  '开启后，每次编程提问都会先编译项目并读取全部源码、配置和依赖，再沿报错与调用关系定位根因。更慢、消耗更多 Token。':
    'When on, each programming question compiles the project and reads all source, config and dependencies, then traces the error and calls to find the root cause. Slower and uses more tokens.',
  '正在编译项目…': 'Compiling project…',
  '正在读取项目资料…': 'Reading project data…',
  '正在扫描整个项目…': 'Scanning the entire project…',
  '正在分析根因…': 'Analyzing the root cause…',
  '智能检索': 'Smart retrieval',
  '全部源码': 'All source',
  '始终包含的文件（相对路径，每行一个）': 'Always-include files (relative paths, one per line)',
  '预览索引与差异': 'Preview index & diff',
  '索引中…': 'Indexing…',
  '参考有而当前缺': 'In reference but missing here',
  '内容不同': 'Content differs',
  '已选择当前项目': 'Current project selected',
  '已选择参考项目': 'Reference project selected',
  '面向「照着写好的项目抄着学」的场景：绑定当前项目与参考项目，提问时 AI 基于整份项目和两者差异帮你定位漏配/报错。':
    'For learning by copying a finished project: bind the current and reference projects; when you ask, the AI uses the whole project and their diff to locate missing config/errors.',
  '填好路径后会一直记住，除非你修改。提问时 AI 会读取这份项目的配置与相关代码。':
    'Once set, the path is remembered until you change it. The AI reads this project\'s config and relevant code when you ask.',
  '可选。AI 会对比两份项目，列出「参考有、当前缺/不同」的文件与配置差异，帮你找漏配。':
    'Optional. The AI compares the two projects and lists files/config present in the reference but missing or different here.',
  '智能检索：按问题挑相关代码；报错指向的文件会优先读取并带上行号，再补充导入/调用文件。配置和差异全量带上。全部源码：读取全部代码，不设字数上限。':
    'Smart retrieval: selects relevant code, prioritizes files named in the error with line numbers, then adds imported/calling files. Config and diffs are included in full. All source: reads all code without a character cap.',
  '普通提问按需读取项目：概念解释只带当前文件；报错、文件路径、代码实现、对照参考项目或顶部检查才扫描项目。':
    'Normal questions load the project on demand: concept explanations use the current file; errors, file paths, implementation questions, reference comparisons, or the top check buttons scan the project.',
  '当前项目': 'Current project',
  '文件': 'Files',
  '配置': 'Config',
  '这里写什么就发什么，应用只额外加选中/上下文/项目资料的边界标记和安全前缀。留空则使用内置编程排错提示词（仍会带项目资料）。':
    'Whatever you write here is sent as-is; the app only adds selection/context/project boundary markers and a safety prefix. Leave blank to use the built-in programming debugging prompt (project material is still included).',
  '例如：你是一位资深技术专家。结合项目资料定位我的问题；先给结论，再指出漏配/报错的文件与行；不得编造 API、签名、默认值或版本行为。':
    'e.g. You are a senior technical expert. Use the project material to locate my problem; give the conclusion first, then the files/lines with missing config or errors; never invent APIs, signatures, defaults, or version behavior.',
  '本次是提问：以用户的问题为中心直接回答；不要套用固定分节或模板，选中文字和项目资料只作为依据。':
    'This is a question: answer it directly and center the answer on the user’s question. Do not use fixed sections or templates; the selected text and project material are evidence only.',
  '默认智能检索：按问题挑相关代码；报错指向的文件会优先读取并带上行号，再补充导入/调用文件。配置和差异全量带上。':
    'Smart retrieval selects code by the question; files named in errors are read first with line numbers, then imports/callers are added. Configuration and diffs are included in full.',
  '普通注解和提问不扫描项目，只有报错、文件路径、代码实现、对照参考项目或顶部检查才读取；需要全部源码请用瞄准框全盘诊断。':
    'Normal annotations and questions do not scan the project. Only errors, file paths, implementation questions, reference-project comparisons, or the top check buttons read project files. Use the crosshair full diagnosis when you need all source.',
  '已输出部分': 'Already produced',
  '请从断点继续，只输出剩余内容，不要重复已输出部分。':
    'Continue from where you stopped. Output only the remaining content and do not repeat what you already produced.',
  '请直接输出最终回答，不要只输出思考过程；内容较长时优先保证完整。':
    'Return the final answer directly; do not output only your reasoning. If the answer is long, prioritize completeness.',
  '{count} 字': '{count} characters',
  '建议保留 Markdown 约束；字数上限只影响简明/标准模式。':
    'Keep Markdown constraints. The length cap applies to Brief/Standard.',
  '建议保留 Markdown 约束；字数上限只影响简明/标准模式，「增强」会自动放开。':
    'Keep Markdown constraints. The length cap applies to Brief/Standard; Deep relaxes it automatically.',
  '已取消本次检查': 'This check was cancelled.',
  '轻量检查': 'Quick check',
  '轻量检查（仅下一次提问）：先编译项目一次，再结合该问题回答':
    'Quick check (next question only): compile once, then answer that question.',
  '全盘诊断（仅下一次提问）：编译并读取全部源码、配置和依赖后定位根因':
    'Full diagnosis (next question only): compile, read all source/config/dependencies, then diagnose.',
  '勾选后，本次提问会先编译项目一次再回答；发送后自动取消，不会让之后的每次提问都编译。':
    'When checked, this question compiles the project once before answering. It resets after sending so later questions do not compile automatically.',
  '提示词已保存': 'Prompt saved',
}
