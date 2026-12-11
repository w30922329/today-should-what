<script setup lang="ts">
import { ref } from 'vue'
import { state, go } from '../store'

const q = ref('')
const examples = ['想吃点热的不太辣', '20 分钟能搞定的', '今天穿什么']

function ask(text?: string): void {
  const t = (text ?? q.value).trim()
  if (!t) return
  state.query = t
  state.agentResult = null
  q.value = ''
  go('agent')
}
</script>

<template>
  <h1 class="page-title">今天</h1>

  <div v-if="state.authError" class="card" style="border-color: #f3c0c0">
    <h2 style="color: var(--bad)">进不去</h2>
    <p class="muted" style="margin: 8px 0 0">{{ state.authError }}</p>
  </div>

  <template v-else>
    <!-- 两个入口左右并排，等宽等高 -->
    <div class="entries">
      <div class="card card-tap entry" data-testid="card-dish" @click="go('dish')">
        <div class="entry-icon">🍜</div>
        <div style="min-width: 0">
          <h2>今天吃什么</h2>
          <p>最多 6 组图</p>
        </div>
      </div>

      <div class="card card-tap entry" data-testid="card-outfit" @click="go('outfit')">
        <div class="entry-icon">🧥</div>
        <div style="min-width: 0">
          <h2>今天穿什么</h2>
          <p>内搭 + 外套分层</p>
        </div>
      </div>
    </div>

    <!-- 对话入口放在下面，只有后端真的配了大模型才显示 -->
    <div v-if="state.caps.agent" class="card" data-testid="ask-card" style="margin-top: 12px">
      <label style="margin-bottom: 8px">或者直接说一句</label>
      <div style="display: flex; gap: 8px">
        <input
          v-model="q"
          type="text"
          placeholder="想吃点热的不太辣…"
          data-testid="ask-input"
          @keyup.enter="ask()"
        />
        <button
          class="btn btn-primary"
          style="width: auto; padding: 0 18px"
          data-testid="ask-send"
          :disabled="!q.trim()"
          @click="ask()"
        >
          问
        </button>
      </div>
      <div style="margin-top: 10px; display: flex; flex-wrap: wrap; gap: 6px">
        <button
          v-for="ex in examples"
          :key="ex"
          class="tag"
          style="cursor: pointer; border: none; margin: 0"
          data-testid="ask-example"
          @click="ask(ex)"
        >
          {{ ex }}
        </button>
      </div>
    </div>

    <p v-if="state.caps.known && !state.caps.agent" class="tiny" style="margin-top: 12px">
      后端未配置大模型，只能用上面的点图方式。
    </p>
    <p v-if="state.caps.mock" class="tiny" style="margin-top: 6px; color: var(--warn)">
      当前为演示数据（USE_MOCK=true），不是真实天气与模型输出。
    </p>

    <div class="section-title">你的设置</div>

    <div class="card">
      <div class="row" style="align-items: center">
        <span class="muted">城市</span>
        <span style="text-align: right; font-weight: 550">{{ state.profile.city ?? '未设置' }}</span>
      </div>
      <div class="row" style="align-items: center; margin-top: 10px">
        <span class="muted">办公室</span>
        <span style="text-align: right; font-weight: 550">
          {{ state.profile.officeTemp }} · {{ state.profile.indoorTemp }}°C
        </span>
      </div>
      <button
        class="btn btn-ghost"
        style="margin-top: 12px"
        data-testid="go-settings"
        @click="go('settings')"
      >
        修改设置
      </button>
    </div>

    <p v-if="!state.online" class="tiny" style="margin-top: 18px">
      离线：吃什么可用；穿什么需要联网取天气。
    </p>
  </template>
</template>
