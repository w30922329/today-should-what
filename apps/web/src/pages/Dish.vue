<script setup lang="ts">
import { computed, ref } from 'vue'
import { CLUSTERS, DISHES, TREE } from '@app/data'
import { ANY_ID, pruneTree, rankCandidates, resolveStep } from '@app/domain'
import { state, go } from '../store'

const SEED = `${new Date().toISOString().slice(0, 10)}|${state.uid}`

const path = ref<string[]>([])
const offset = ref(0)

const pruned = computed(() =>
  pruneTree({ tree: TREE, clusters: CLUSTERS, dishes: DISHES, dietTags: state.profile.dietTags }),
)

const step = computed(() => resolveStep(pruned.value, path.value))
const clusterId = computed(() => (step.value.kind === 'leaf' ? step.value.clusterId : null))
const empty = computed(() => pruned.value.empty)

const ranked = computed(() => {
  if (!clusterId.value) return []
  const ids = pruned.value.clusterDishes.get(clusterId.value) ?? []
  return rankCandidates(ids, DISHES, {
    dietTags: state.profile.dietTags,
    history: [],
    now: Date.now(),
    seed: SEED,
  })
})

const shown = computed(() => {
  const list = ranked.value
  if (list.length === 0) return list
  const start = offset.value % Math.max(1, list.length)
  return [list[start]!, list[(start + 1) % list.length]!].filter(
    (d, i, arr) => arr.findIndex((x) => x.id === d.id) === i,
  )
})

const answered = computed(() => path.value.length)
const totalSteps = 4

function choose(id: string): void {
  path.value = [...path.value, id]
  offset.value = 0
}

function back(): void {
  if (path.value.length === 0) {
    go('home')
    return
  }
  path.value = path.value.slice(0, -1)
  offset.value = 0
}

function retry(): void {
  path.value = []
  offset.value = 0
}
</script>

<template>
  <button class="back" data-testid="back" @click="back()">‹ 返回</button>

  <template v-if="empty">
    <h1 class="page-title">没有可选的了</h1>
    <div class="notice">按你设置的忌口，整棵树都被剪空了。去设置里放宽一下。</div>
    <button class="btn btn-primary" style="margin-top: 18px" @click="go('settings')">
      去设置
    </button>
  </template>

  <template v-else-if="step.kind === 'done'">
    <h1 class="page-title">走不下去了</h1>
    <div class="notice">{{ step.reason }}</div>
    <button class="btn btn-primary" style="margin-top: 18px" @click="retry()">重来</button>
  </template>

  <template v-else-if="step.kind === 'question'">
    <div class="steps">
      <i
        v-for="n in totalSteps"
        :key="n"
        :class="{ done: n <= answered, now: n === answered + 1 }"
      />
    </div>

    <p class="tiny" style="margin: 0 0 4px">第 {{ answered + 1 }} 组 · 最多 6 组</p>
    <h1 class="page-title">{{ step.question }}</h1>

    <div class="stack">
      <button
        v-for="(opt, i) in step.options"
        :key="opt.id"
        class="btn option"
        data-testid="option"
        @click="choose(opt.id)"
      >
        <span class="option-index">{{ i + 1 }}</span>
        <span style="flex: 1">
          <span class="option-label">{{ opt.label }}</span>
          <span class="option-caption">{{ opt.caption }}</span>
        </span>
      </button>

      <button v-if="step.any" class="btn btn-ghost" data-testid="option-any" @click="choose(ANY_ID)">
        {{ step.any.label }}
      </button>
    </div>
  </template>

  <template v-else>
    <p class="tiny" style="margin: 0">定了</p>
    <h1 class="page-title" style="margin-bottom: 14px">今天就吃这个</h1>

    <div
      v-for="(d, i) in shown"
      :key="d.id"
      class="card"
      :class="{ 'res-main': i === 0 }"
      :data-testid="i === 0 ? 'result-main' : 'result-alt'"
    >
      <div class="res-label">{{ i === 0 ? '主推' : '备选' }}</div>
      <div class="res-dish">{{ d.name }}</div>
      <div>
        <span v-for="t in d.dietTags" :key="t" class="tag hot">{{ t }}</span>
        <span class="tag">{{ d.acquire.join(' · ') }}</span>
        <span class="tag">约 {{ d.minutes }} 分钟</span>
      </div>
    </div>

    <div class="row" style="margin-top: 18px">
      <button class="btn btn-primary food" data-testid="another" @click="offset++">换一个</button>
      <button class="btn" style="text-align: center" @click="retry()">重来</button>
    </div>
  </template>
</template>

<style scoped>
.option-label {
  display: block;
}
.option-caption {
  display: block;
}
</style>
