# Agent 层设计

| 项 | 值 |
|---|---|
| 版本 | v0.1-draft |
| 状态 | 待审 |
| 上游 | `01-prd.md` v0.7 D19–D21、`02-architecture.md` ADR-8 |
| 用途 | 实现依据；**面试时的主要讲解材料** |

---

## 1. 一句话定位

> **Agent 负责"听懂"和"安排"，规则负责"判定"。它没有裁定权。**

这句话是整个设计的支点。所有取舍都从它推出来。

---

## 2. 为什么不做"纯 LLM 决定"

朴素做法是：把用户需求丢给 LLM，让它直接吐一套搭配或一道菜。这条路在本项目上有三个硬障碍：

| 障碍 | 具体表现 |
|---|---|
| 不可复现 | 同一输入两次调用可能给不同结果，无法做回归测试，改一个 prompt 不知道是变好还是变坏 |
| 不可保证 | PRD G1 要求"最多 6 组内必出结果"，LLM 无法承诺收敛；G2 要求"不乱搭"，LLM 没有约束求解能力 |
| 不可控成本 | 每次生成都要一轮完整推理，且要多轮自我修正才勉强可用，成本是现在的 5–10 倍 |

于是把职责切开：

```
用户 → [Agent: 听懂 + 安排] → [规则: 判定 + 生成] → 结果
         LLM，有自由度          确定性代码，无自由度
```

**Agent 能自由发挥的部分，是"理解"和"调度"；不能发挥的部分，是"这套搭配合不合法"。**

---

## 3. 五个工具

Agent 只能通过这五个工具影响世界。工具之外没有能力。

| # | 工具 | 执行位置 | 输入 | 输出 | 为什么必须是工具 |
|---|---|---|---|---|---|
| 1 | `get_weather` | 后端 → 天气 API | `city`, `date` | `WeatherSnapshot` | 外部依赖，且 agent 需要"先知道天气才能规划" |
| 2 | `query_dishes` | `packages/domain` | `intent`, `dietTags` | `{clusters, dishes}`（已按规则过滤排序） | 过滤条件由 intent 决定，内容由规则产出 |
| 3 | `compose_outfits` | `packages/domain` | `T_out`, `T_in`, `scene`, `mode`, `history` | `Outfit[]`（2–3 套，已过 H1–H15） | 确定性组合，agent 只选不造 |
| 4 | `check_outfit` | 后端 → 视觉模型 | `imageRef` | `CheckResponse` | 外部依赖 |
| 5 | `recall_memory` | 本地 | `userId` | `MemoryEntry[]`（≤5 条） | 会话上下文 |

### 3.1 工具契约设计的三条约束

| 约束 | 说明 |
|---|---|
| 参数必须窄 | 每个工具的入参字段数 ≤ 6。参数越多，LLM 填错的概率越高 |
| 返回必须结构化 | 全部返回 JSON，不用自然语言。这样 agent 的下一步可以被程序断言 |
| 不做复合工具 | 不允许出现 `do_everything(context)` 这种。工具粒度决定 agent 的规划空间 |

### 3.2 关键细节：`compose_outfits` 的返回是"已合法"的

它内部跑完 PRD §6.6 的十五条硬约束，返回的每一套都已通过校验。所以 agent 拿到的候选集里**不存在非法搭配**。

**这就是"没有裁定权"的技术含义**——agent 想乱搭也没得搭，可选项里全是合法的。

---

## 4. 调用循环

```ts
async function runAgent(req: AgentRequest): Promise<AgentReply> {
  const trace = newTrace(req.sessionId)
  const messages = [
    systemPrompt(),
    ...memoryToMessages(req.history),   // 最多 5 条
    { role: 'user', content: req.text },
  ]

  let llmCalls = 0

  while (llmCalls < MAX_LLM_CALLS) {          // MAX_LLM_CALLS = 3
    llmCalls++
    const res = await llm(messages, TOOL_SCHEMAS, { timeoutMs: 3000 })
    trace.llm(res)

    if (!res.toolCalls?.length) {
      return { kind: 'text', text: res.content, trace: trace.done('ok') }
    }

    for (const call of res.toolCalls) {
      const parsed = TOOL_SCHEMAS[call.name]?.safeParse(call.args)
      if (!parsed?.success) {
        trace.reject(call, parsed?.error)
        continue                            // 只丢这一次调用，不中断会话
      }
      const out = await tools[call.name](parsed.data, req.ctx)
      trace.tool(call.name, parsed.data, out, res.latencyMs)
      messages.push(toolResult(call.id, out))
    }
  }

  return { kind: 'degraded', reason: 'max-llm-calls', trace: trace.done('degraded') }
}
```

### 4.1 三处值得讲的设计

| 设计 | 理由 |
|---|---|
| **参数非法只丢弃该次调用，不中断会话** | agent 可能自己换个参数重试，或者换用别的工具。整会话降级是过度反应 |
| **`while` 上限 3 次，而不是靠 prompt 说"别调太多次"** | 成本护栏必须是代码级硬约束，不能靠模型自觉 |
| **trace 在每一步写入，不在最后补** | 降级时也能看到"它错在哪一步"，否则调试等于猜 |

### 4.2 两个模块的调用形态不同（如实说明）

| 模块 | Agent 主要做什么 | 是不是多步规划 |
|---|---|---|
| 吃什么 | 把一句话解析成 `DishIntent`（形式/主食/辣度/时间/获取方式），然后由规则决定跳过哪几层 | **基本是单步**（NLU 为主） |
| 穿什么 | 必须先 `get_weather`，再 `recall_memory`，再 `compose_outfits` | **是真多步**：没有天气就无法给 `compose_outfits` 的 `T_out` |

这个差别不掩饰：菜品模块的 agent 更像"结构化解析器"，穿搭模块才展示完整的"感知—规划—行动"循环。面试时按这个说，比硬吹两个模块都是多步 agent 更可信。

---

## 5. Intent 与校验

### 5.1 `DishIntent`

```ts
const DishIntent = z.object({
  form:       z.enum(['汤水', '干爽']).optional(),
  staple:     z.enum(['米饭', '面食']).optional(),
  heat:       z.enum(['辣', '不辣']).optional(),
  meatRatio:  z.enum(['肉多', '菜多']).optional(),
  maxMinutes: z.number().int().min(5).max(120).optional(),
  acquire:    z.array(z.enum(['自己做', '外卖', '堂食'])).min(1).optional(),
})
```

Agent 返回示例（用户说"想吃点热的，但别太辣，二十分钟能搞定的"）：

```json
{
  "form": "汤水",
  "heat": "不辣",
  "maxMinutes": 20
}
```

**层覆盖是确定性推导的，不是 agent 决定的**：

| 已确定的 intent 字段 | 跳过的层 |
|---|---|
| `form` | L1 |
| `staple` | L2 |
| `heat` | L3 |
| `meatRatio` | L4 |

上例只填了 3 个字段 → 只剩 L2（米饭/面食）要问 → **用户走 1 组就出结果**。

> 这一条是"agent 让流程变短"的具体机制。不是 agent 在跳题，是它的解析结果让规则能跳。

### 5.2 `OutfitIntent`

```ts
const OutfitIntent = z.object({
  scene:        z.enum(['通勤', '休闲', '运动户外']).optional(),
  formalityBump: z.number().int().min(-1).max(1).optional(),  // 见客户 +1，随便逛逛 -1
  needCheck:    z.boolean().optional(),                        // 是否要体检
  city:         z.string().max(32).optional(),
  date:         z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
})
```

### 5.3 输出守卫（可断言）

| 编号 | 规则 | 实现 |
|---|---|---|
| O1 | 所有 tool 参数先过 zod | §4 循环里 |
| O2 | 最终答复里出现的每个菜品 id / 模板 id，**必须出现在某次 tool 返回中** | 答复生成后扫描 id，与 trace 里 tool 输出的 id 集合求差，差集非空则丢弃答复并降级 |
| O3 | `intent` 不得包含 `dietTags` | 忌口只能来自画像，agent 无权修改 |
| O4 | 单次会话 tool 调用数 ≤ 8 | 计数器 |

**O2 是这家设计里最值得说的一条**：它把"agent 不许发明"从一句口号变成了一个可运行的断言。

---

## 6. 记忆

### 6.1 结构

```ts
interface MemoryEntry {
  date: string          // YYYY-MM-DD
  kind: 'dish' | 'outfit'
  summary: string       // '选了辣的汤面'（给 LLM 读）
  facts: {              // 给规则读，结构化
    form?: string; staple?: string; heat?: string
    scene?: string; mode?: string
  }
}
```

### 6.2 三条纪律

| 纪律 | 理由 |
|---|---|
| **只存事实，不存推断** | 不让 LLM 写"这个人应该喜欢吃辣"，只存"2026-11-27 选了辣"。推断会漂移，且越滚越离谱 |
| 最多 5 条 | prompt 预算；也避免最近偏好淹没当下输入 |
| 存本地，不上服务器 | 与架构 ADR-7 一致；换设备丢失可接受 |

---

## 7. Trace（可观测性）

### 7.1 记录什么

```ts
interface AgentTrace {
  sessionId: string
  startedAt: string
  turns: Array<{
    kind: 'llm' | 'tool'
    name?: string
    args?: unknown
    tokens?: { in: number; out: number }
    latencyMs: number
    rejected?: string          // 校验失败原因
    resultSummary?: string     // 截断后的结果摘要，不存全量
  }>
  outcome: 'ok' | 'degraded' | 'fallback'
}
```

### 7.2 为什么不只是日志

日志是给人翻的，trace 是给**回放**用的。开发模式下把它渲染成时间线：

```
14:32:01  LLM    决定调 get_weather                1.2s  (in 2180 / out 96)
14:32:02  TOOL   get_weather {"city":"上海"}        0.3s  → 体感 8°C，多云
14:32:03  LLM    决定调 compose_outfits            0.9s  (in 2410 / out 180)
14:32:03  TOOL   compose_outfits {"scene":"通勤"}   6ms   → 3 套
14:32:04  LLM    生成解释                          0.8s
```

面试时能直接演示"agent 是怎么想的"，也回答了 agent 项目最常被问的那句"你怎么调试它"。

### 7.3 落地成本

存 localStorage（上限 20 条会话，超出滚动删除），导出为 JSON。零后端改动、零额外费用。

---

## 8. 成本护栏

| 项 | 数值 |
|---|---|
| 单次会话 LLM 调用上限 | **3 次**（代码硬约束） |
| 单次调用超时 | 3s |
| prompt 上限 | 3000 token（超出截断历史，保 system + 当下输入） |
| 单次会话 tool 调用上限 | 8 次 |
| 平均调用次数（实测前估算） | 1.6 次 |
| 单次平均 token | 输入 ~2200 / 输出 ~350 |
| 月调用量（20 人 × 2 次 × 30 天） | 1200 次 |
| 模型档位 | 便宜档（qwen-turbo / deepseek-chat 级别） |
| **月成本** | **≈ ¥2.5–5** |
| 视觉体检 | 另计，≈ ¥1.5/月 |

**结论**：文本调用的成本不构成约束。真正要控的是"别让 agent 无限自我循环"，所以护栏是**次数**，不是模型。

---

## 9. 降级链

| 触发条件 | 行为 | 用户感知 |
|---|---|---|
| 未配置 LLM key | 启动时检测，直接不显示输入框 | 无 |
| LLM 超时 3s | 走纯点图 / 纯天气 | 无提示，只是没有"一句话"结果 |
| 调用次数达上限 | 用已获得的 intent 继续 | 无 |
| tool 参数校验失败 | 丢该次调用，继续循环 | 无 |
| tool 执行抛错 | 丢弃该 tool，agent 可换一个 | 无 |
| O2 守卫命中（答复含未生成的 id） | 丢弃答复并降级 | 无 |
| 全部失败 | 纯规则路径 | 无 |

**降级是无感的。** 因为纯规则路径是**默认路径**，不是应急路径——它每天都被走，所以它一定可用。这一点比任何兜底设计都可靠。

---

## 10. 四条"不做"

| 不做 | 理由 |
|---|---|
| **不做多轮 ReAct 自主循环** | 工具只有 5 个，一轮就够。多轮的成本是线性增长，收益在本项目近乎为零 |
| **不让 agent 生成搭配或菜品** | 会乱搭、不可测。这条是 PRD 红线，也是本项目最核心的判断 |
| **不做 RAG / 向量检索** | 菜品 120 条、模板 72 套，元数据合计约 8KB，全量塞进 prompt 比做 embedding 检索**更准且更便宜**。RAG 在这个规模是负优化 |
| **不做多 agent 协作** | 单人使用，没有角色分工的需求。加进来只是复杂度 |

第二条与第三条是这个项目最容易被质疑的地方，也是最能体现工程判断的地方——**它们的共同点是"多用了技术，反而更差"**。

---

## 11. 面试问答预案

> 这部分不是设计，是准备。每条给出要点，不背稿。

**Q1：这是智能体还是工作流？**

混合。Agent 负责入口的解码——听懂一句话、决定调哪些工具、按什么顺序；工作流负责可验证的部分——保暖分怎么算、哪些搭配合法。

判断标准我总结成一句：**错了会不会静默**。会静默的（保暖分算错、配色冲突）交给确定性代码；不会静默的（没听懂你想吃什么）交给模型，因为用户马上会发现并重说。

**Q2：为什么不让 LLM 直接推荐菜品/搭配？**

三个原因，按重要性排：

1. 不可复现。同一句话两次调用可能给不同结果，我没法写回归测试，也说不清"改了 prompt 是变好还是变坏"。
2. 不可保证。产品目标是"最多 6 组内一定给结论"，模型无法承诺收敛；"不能乱搭"更是约束求解问题，不是生成问题。
3. 成本高 5–10 倍，且要多轮自我修正才勉强能用。

**Q3：那这个项目里智能体的价值在哪？**

在"缩短流程"和"跨轮理解"。

举个具体例子：用户说"想吃点热的，但别太辣，二十分钟能搞定"。解析出三个约束后，四层决策树只剩一层要问——从 4 组图变成 1 组。这是规则做不到的，因为它需要理解自然语言。

另一个是穿搭：用户说"明天见客户"，agent 必须先调天气、再调记忆、再调搭配。这个顺序是它自己排的。

**Q4：你怎么知道 agent 做得对？**

三层。第一层 zod 校验 tool 参数，不合法直接丢。第二层 O2 守卫——最终答复里的每个菜品/模板 id 必须出现在某次工具返回里，否则判定它在编造，丢弃并降级。第三层 trace 回放，能看它每一步调了什么、为什么。

**Q5：LLM 挂了怎么办？**

降级到纯点图路径，功能不损失。关键设计是：**纯规则路径是默认路径，agent 是旁路**。所以降级不是"应急方案"，是"回到主路径"——这条路每天都被走，一定可用。

**Q6：为什么不做 RAG？**

数据规模不够。120 道菜的元数据 8KB，全量塞进 prompt 比向量检索更准（没有召回损失）也更便宜（省一次 embedding）。RAG 在万级以下的数据量上是负优化。

**Q7：成本多少？**

对话约 4 块一个月，视觉体检约 1.5 块。真正的护栏不是省钱，是防止 agent 无限自我循环——所以限制的是调用次数（3 次），不是模型档位。

**Q8：这个项目的技术难点是什么？**

不是 agent，是**保暖模型**。我在 P0 阶段手算了 7 个真实场景，只有 2 个通过，发现了 7 个结构性错误——其中最严重的是夏天方向反了：室外 33°C、办公室 22°C 时，"出门加外套"的逻辑失效，正确解是"进门加薄外搭"。

后来改成了冬/单层/夏三模式，并且把每个模型都做成纯函数，才能用手算验证。**这件事的价值在于：我在写代码之前，用一个下午发现了会让整个模块重做的错误。**

**Q9：如果给你更多时间，你会做什么？**

补真实的体感数据。现在 8 个温度带的区间是我拍的，只有 7 个场景验证过；拿 20–30 个真实天气样本批量跑一遍，才能把参数定下来。

**Q10：这个项目有什么已知缺陷？**

没有鉴权。`X-User-Id` 只做数据归属不做权限校验，知道别人的 id 就能读别人的画像。20 人自用可以接受，但它是真实的缺陷，写在 README 里。

---

## 12. 验收标准

| 编号 | 指标 | 目标 |
|---|---|---|
| A-1 | 意图解析字段准确率（30 条人工标注样本） | ≥ 85% |
| A-2 | 降级后纯规则路径可用率 | 100% |
| A-3 | trace 完整率（每会话都有 outcome） | 100% |
| A-4 | O2 守卫误杀率 | < 2% |
| A-5 | 单会话 LLM 调用次数 P95 | ≤ 2 |
| A-6 | 月成本 | < ¥10 |

> A-4 值得单列：O2 守卫如果误杀太多（比如把合法的渲染内容误判成编造），会频繁降级，体验变差。上线前要用真实会话跑一遍。

---

## 13. 与文档的对应

| 本文章节 | 依据 |
|---|---|
| §2 分工 | PRD §7.3 两条红线 |
| §3 工具表 | 架构 ADR-8 |
| §5.1 层覆盖 | PRD §5.3.2 四层 + §5.3.3 剪枝 |
| §7 trace | PRD G7 |
| §8 成本护栏 | PRD D20 |
| §9 降级链 | PRD G6 |
| §11 Q8 | `01-poc/01-warmth-calibration.md` |
