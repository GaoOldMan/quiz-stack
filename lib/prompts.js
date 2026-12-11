export const TYPE_META = {
  single: { label: '单选题', short: '单选' },
  multiple: { label: '多选题', short: '多选' },
  truefalse: { label: '判断题', short: '判断' },
  fill: { label: '填空题', short: '填空' },
  short: { label: '简答题', short: '简答' },
};

export const TYPE_KEYS = Object.keys(TYPE_META);

export const DIFFICULTY_META = {
  easy: { label: '入门', desc: '基础概念与识记' },
  medium: { label: '进阶', desc: '理解与简单应用' },
  hard: { label: '挑战', desc: '综合分析与易混辨析' },
};

const SCHEMA_HINT = `{
  "title": "试卷标题（不超过 24 字）",
  "questions": [
    {
      "type": "single",
      "stem": "题干",
      "options": ["选项A内容", "选项B内容", "选项C内容", "选项D内容"],
      "answer": [2],
      "optionNotes": ["A 为什么错", "B 为什么错", "正确项说明", "D 为什么错"],
      "explanation": "简要解析，说明为什么该答案成立",
      "errorTip": "学生最容易犯的错误点，一句话",
      "knowledgePoint": "考查的知识点名称"
    },
    {
      "type": "multiple",
      "stem": "题干",
      "options": ["选项A内容", "选项B内容", "选项C内容", "选项D内容"],
      "answer": [0, 2],
      "optionNotes": ["...", "...", "...", "..."],
      "explanation": "...",
      "errorTip": "...",
      "knowledgePoint": "..."
    },
    {
      "type": "truefalse",
      "stem": "一个可判真假的陈述句",
      "answer": true,
      "explanation": "...",
      "errorTip": "...",
      "knowledgePoint": "..."
    },
    {
      "type": "fill",
      "stem": "含一个空格的题干，用 ____ 表示空位",
      "answer": ["标准答案", "可接受的同义写法"],
      "explanation": "...",
      "errorTip": "...",
      "knowledgePoint": "..."
    },
    {
      "type": "short",
      "stem": "简答题目",
      "answer": "参考答案（完整要点表述）",
      "keyPoints": ["采分点1", "采分点2", "采分点3"],
      "explanation": "...",
      "errorTip": "...",
      "knowledgePoint": "..."
    }
  ]
}`;

export function buildSystemPrompt() {
  return [
    '你是一位资深命题专家，服务于中文在线测评系统。',
    '你的输出必须是一个合法的 JSON 对象，不能包含 Markdown 代码块标记、注释、前后说明文字。',
    '所有内容使用简体中文。数学与代码可保留原符号。',
    '题目必须专业准确，答案唯一可判定；不要编造不存在的事实或引用。',
  ].join('\n');
}

export function buildUserPrompt(cfg) {
  const typeList = cfg.types
    .map((t) => `${TYPE_META[t].label}(${t}) ${cfg.plan[t]} 题`)
    .join('；');

  const extra = cfg.extra ? cfg.extra.trim() : '无';

  return `请为下列需求出一套试题。

【主题】${cfg.topic}
【题目数量】共 ${cfg.count} 题
【题型分配】${typeList}
【难度】${cfg.difficulty}（${DIFFICULTY_META[cfg.difficulty].desc}）
【其他要求】${extra}

命题规则：
1. 严格按题型分配的数量出题，总题数必须等于 ${cfg.count}。
2. 题目之间不得重复或高度相似，尽量覆盖主题的不同侧面；题干自洽，不需要额外背景材料也能作答。
3. single（单选）：options 恰好 4 项，answer 为长度 1 的下标数组（0 起）。四个选项字数与风格尽量接近，干扰项必须是真实存在的常见误解，不能出现"以上都不对"之类的凑数项。
4. multiple（多选）：options 恰好 4 项，answer 为长度 2 或 3 的下标数组，正确项下标升序。
5. truefalse（判断）：不要 options 字段，answer 为布尔值 true 或 false。陈述句必须是明确可判定的，避免"总是/一定"这类无信息表述。true 与 false 的比例大致均衡。
6. fill（填空）：题干中用 ____ 标出唯一空位，answer 为字符串数组，第一项为标准答案，其余为可接受的等价写法（大小写、全半角、简写差异）。答案应当短小（不超过 20 字）。
7. short（简答）：answer 为参考答案文本，keyPoints 为 3-5 条采分点，每条不超过 20 字，便于分步给分。
8. 每题都必须提供 explanation（不超过 120 字，讲清原理而非重复答案）与 errorTip（不超过 40 字，指出典型错误思路）、knowledgePoint（不超过 16 字）。
9. 选择题必须提供 optionNotes，长度与 options 一致，逐项说明该项正确或错误的原因（每项不超过 40 字）。判断题、填空题、简答题不需要 optionNotes。

只输出如下结构的 JSON：
${SCHEMA_HINT}`;
}

export function buildRetryPrompt(reason) {
  return `上一次的输出无法被解析为合法 JSON（原因：${reason}）。请重新输出，且只输出 JSON 对象本身：第一个字符必须是 {，最后一个字符必须是 }，不要使用 \`\`\` 代码块，不要任何解释性文字。`;
}

export function buildGradingSystemPrompt() {
  return [
    '你是一位严格但公允的阅卷老师。',
    '你需要依据参考答案与采分点，判断学生答案的掌握程度，并按 0 / 0.5 / 1 三档给分：',
    '1 = 完全正确或要点齐全；0.5 = 抓住了部分要点但存在缺漏或表述不严谨；0 = 错误、答非所问或空白。',
    '同义表述、不同语序、举例说明只要语义等价都应判对，不要因为措辞不同而扣分。',
    '只输出合法 JSON，不要 Markdown 代码块，不要额外说明。',
  ].join('\n');
}

export function buildGradingUserPrompt(items) {
  const payload = items.map((it, i) => ({
    id: it.id,
    index: i + 1,
    type: TYPE_META[it.type].label,
    stem: it.stem,
    reference: it.answerText,
    keyPoints: it.keyPoints || [],
    student: it.userText,
  }));

  return `请批改以下 ${payload.length} 道主观题。部分作答可能为空字符串，空作答一律给 0 分。

${JSON.stringify(payload, null, 2)}

输出格式（results 长度必须与题目数量一致，顺序一致）：
{
  "results": [
    {
      "id": "与输入一致的 id",
      "ratio": 0,
      "errorPoint": "学生答案的具体问题；若答对则写「无」",
      "comment": "一句针对性点评（不超过 50 字）"
    }
  ]
}`;
}
