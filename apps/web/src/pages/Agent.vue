<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { api } from '../api'
import { state, go } from '../store'

const err = ref('')

const r = computed(() => state.agentResult)

async function run(): Promise<void> {
  if (!state.query.trim()) return
  state.agentLoading = true
  err.value = ''
  state.agentResult = null
  try {
    state.agentResult = await api.agent(state.query)
  } catch (e) {
    err.value = e instanceof Error ? e.message : 'Agent 调用失败'
  } finally {
    state.agentLoading = false
  }
}

onMounted(() => {
  if (state.query) void run()
})

function again(): void {
  state.query = ''
  state.agentResult = null
  go('home')
}

const outcomeText: Record<string, string> = {
  ok: '正常返回',
  degraded: '已降级',
  fallback: '模型不可用',
}

function argsBrief(args: unknown): string {
  if (!args || typeof args !== 'object') return ''
  const entries = Object.entries(args as Record<string, unknown>)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
  return entries.join(' · ')
}
</script>

<template>
  <button class="back" data-testid="back" @click="go('home')">‹ 返回</button>

  <p class="tiny" style="margin: 0 0 4px">你说</p>
  <h1 class="page-title" style="margin-bottom: 18px">{{ state.query }}</h1>

  <div v-if="state.agentLoading" class="card" style="text-align: center; padding: 28px 16px">
    <div class="muted">正在理解…</div>
  </div>

  <template v-else-if="err">
    <div class="notice">{{ err }}</div>
    <div class="row" style="margin-top: 14px">
      <button class="btn btn-primary" @click="run()">重试</button>
      <button class="btn" style="text-align: center" @click="again()">换个说法</button>
    </div>
  </template>

  <template v-else-if="r">
    <div v-if="r.kind === 'degraded'" class="notice" data-testid="agent-degraded">
      {{ r.message ?? '这次没接上（' + (r.reason ?? '未知原因') + '）' }}。可以用下面的手动方式继续。
    </div>

    <p v-if="r.text" class="muted" data-testid="agent-text" style="margin: 0 0 16px">
      {{ r.text }}
    </p>

    <div v-for="c in r.cards" :key="c.id" class="card" data-testid="agent-card">
      <div class="res-label">{{ c.kind === 'dish' ? '菜品' : '搭配' }}</div>
      <h2 style="margin: 4px 0 8px; font-size: 18px">{{ c.title }}</h2>
      <p class="tiny" style="margin: 0 0 8px">{{ c.subtitle }}</p>
      <div>
        <span v-for="t in c.tags" :key="t" class="tag">{{ t }}</span>
      </div>
    </div>

    <!-- Trace 只在 ?debug=1 时显示：普通用户不需要看工具调用过程 -->
    <template v-if="state.debug && r.trace">
      <div class="section-title" style="margin-top: 24px">
        它做了什么
        <span class="tag" :class="r.trace.outcome === 'ok' ? 'cool' : 'hot'" style="margin-left: 6px">
          {{ outcomeText[r.trace.outcome] ?? r.trace.outcome }}
        </span>
      </div>

      <div class="card" data-testid="agent-trace" style="padding: 4px 0">
        <div
          v-for="(t, i) in r.trace.turns"
          :key="i"
          class="turn"
          :class="{ bad: t.rejected }"
        >
          <span class="turn-dot" :class="t.kind" />
          <div style="flex: 1; min-width: 0">
            <div class="turn-head">
              <span class="turn-kind">{{ t.kind === 'llm' ? '模型' : t.name }}</span>
              <span class="tiny">{{ t.latencyMs }}ms</span>
            </div>
            <div v-if="t.kind === 'tool' && t.args" class="tiny turn-args">
              {{ argsBrief(t.args) }}
            </div>
            <div v-if="t.resultSummary" class="tiny turn-result">→ {{ t.resultSummary }}</div>
            <div v-if="t.rejected" class="tiny turn-reject">被拒绝：{{ t.rejected }}</div>
            <div v-if="t.tokens" class="tiny">tokens {{ t.tokens.in }}/{{ t.tokens.out }}</div>
          </div>
        </div>
      </div>
    </template>

    <div class="row" style="margin-top: 18px">
      <button class="btn btn-primary" data-testid="agent-again" @click="again()">再问一句</button>
      <button class="btn" style="text-align: center" @click="go('home')">回首页</button>
    </div>
  </template>
</template>

<style scoped>
.turn {
  display: flex;
  gap: 10px;
  padding: 10px 16px;
  border-left: 2px solid transparent;
}

.turn + .turn {
  border-top: 1px solid var(--line);
}

.turn.bad {
  background: #fef6f6;
}

.turn-dot {
  flex: 0 0 6px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  margin-top: 7px;
}

.turn-dot.llm {
  background: var(--primary);
}

.turn-dot.tool {
  background: #94b4f0;
}

.turn-head {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 8px;
}

.turn-kind {
  font-size: 13px;
  font-weight: 600;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

.turn-args,
.turn-result,
.turn-reject {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  line-height: 1.5;
  word-break: break-all;
}

.turn-result {
  color: var(--ok);
}

.turn-reject {
  color: var(--bad);
}
</style>
