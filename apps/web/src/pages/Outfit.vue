<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { OutfitTemplate, Scene, WeatherSnapshot } from '@app/shared'
import { ITEM_MAP, OUTFITS, PALETTE_MAP } from '@app/data'
import {
  adjustOutdoorTemp,
  bandOf,
  computeWarmth,
  composeOutfits,
  decideMode,
  indoorRange,
  outerTargetDelta,
  outdoorRange,
} from '@app/domain'
import { api } from '../api'
import { state, go } from '../store'

const weather = ref<WeatherSnapshot | null>(null)
const manualT = ref<number | null>(null)
const loading = ref(false)
const err = ref('')
const result = ref<ReturnType<typeof composeOutfits> | null>(null)
const composedBand = ref('')

const city = computed(() => state.profile.city)

const scene = computed<Scene>(() => (state.profile.scenePref === '休闲为主' ? '休闲' : '通勤'))

function localDate(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

function compose(tOut: number): void {
  const tIn = state.profile.indoorTemp
  const commute = state.profile.commute
  const cold = state.profile.coldTolerance
  const tOutEff = adjustOutdoorTemp(tOut, commute)
  const mode = decideMode(tOutEff, tIn)
  const band = bandOf(tOutEff)
  composedBand.value = band

  result.value = composeOutfits(OUTFITS, ITEM_MAP, {
    mode,
    band,
    tOutRow: tOut,
    tOutEff,
    tIn,
    cold,
    commute,
    scene: scene.value,
    formalityBump: 0,
    weather: weather.value,
    items: ITEM_MAP,
    historyIds: [],
    now: Date.now(),
    seed: `${localDate()}|${state.uid}`,
    palette: PALETTE_MAP,
  })
}

async function load(): Promise<void> {
  if (!city.value) return
  loading.value = true
  err.value = ''
  result.value = null
  try {
    const w = await api.weather(city.value, localDate())
    if (typeof w?.feelsLike !== 'number') throw new Error('天气数据不完整')
    weather.value = w
    compose(w.feelsLike)
  } catch (e) {
    weather.value = null
    err.value = e instanceof Error ? e.message : '天气获取失败'
  } finally {
    loading.value = false
  }
}

// 进入即取：城市和办公室温度已经在设置里定过了，不需要再问一遍
onMounted(() => {
  if (!state.caps.weather) return // 后端没接天气，直接走手动温度那条路
  // 会话还没建好就发请求会拿到「用户不存在」，等一小会儿再取
  if (!state.sessionReady) {
    const timer = setInterval(() => {
      if (state.sessionReady) {
        clearInterval(timer)
        void load()
      }
    }, 150)
    setTimeout(() => clearInterval(timer), 8000)
    return
  }
  void load()
})

function useManual(): void {
  if (manualT.value === null) return
  err.value = ''
  compose(manualT.value)
}

function name(id: string): string {
  return ITEM_MAP.get(id)?.name ?? id
}

function swatch(n: string): string {
  return PALETTE_MAP.get(n)?.hex ?? '#555'
}

function outerNote(o: OutfitTemplate): string {
  if (o.outer === null) return ''
  if (o.mode === '夏季') return '随身带进办公室'
  const removal = ITEM_MAP.get(o.outer)?.removal
  return removal === '必脱' || removal === '通常脱' ? '进门可脱' : '室内也穿'
}

function why(o: OutfitTemplate): string {
  const tIn = state.profile.indoorTemp
  const tOut = weather.value ? weather.value.feelsLike : (manualT.value ?? 0)
  const tOutEff = adjustOutdoorTemp(tOut, state.profile.commute)
  const band = bandOf(tOutEff)
  const w = computeWarmth(o, ITEM_MAP)
  const [inLo, inHi] = indoorRange(tIn, state.profile.coldTolerance, state.profile.commute)
  const [outLo, outHi] = outdoorRange(band, state.profile.coldTolerance)

  if (o.mode === '冬季') {
    const delta = outerTargetDelta(band, tIn)
    return `内搭 ${w.inner} 分，落在室内 ${inLo}–${inHi} 之间；外套补 ${delta.toFixed(1)} 分温差，总分 ${w.total}`
  }
  if (o.mode === '夏季') {
    return `室外上限 ${outHi} 分内，内搭 ${w.inner} 分；加外搭 ${w.outer} 分够办公室 ${inLo} 分下限`
  }
  return `无外层，总分 ${w.total} 分落在室外 ${outLo}–${outHi} 之间`
}
</script>

<template>
  <button class="back" data-testid="back" @click="go('home')">‹ 返回</button>

  <div class="row" style="align-items: flex-end; margin-bottom: 18px">
    <div style="flex: 1">
      <h1 class="page-title" style="margin: 0">今天穿什么</h1>
    </div>
    <button
      class="btn btn-ghost"
      style="width: auto; padding: 4px 0; font-size: 13px"
      @click="go('settings')"
    >
      {{ city ?? '未设城市' }} ›
    </button>
  </div>

  <!-- 后端没接天气：不编温度，让用户自己给 -->
  <template v-if="!state.caps.weather">
    <div class="notice">
      后端还没配置天气服务（WEATHER_KEY）。不想看假数据的话，直接告诉我今天体感多少度。
    </div>
    <div class="field" style="margin-top: 16px">
      <label>今天的室外体感温度</label>
      <input v-model.number="manualT" type="number" placeholder="例如 8" data-testid="manual-temp" />
    </div>
    <button class="btn btn-primary" style="margin-top: 12px" @click="useManual()">
      用这个温度
    </button>
  </template>

  <!-- 没设城市：唯一需要拦截的情况 -->
  <template v-else-if="!city">
    <div class="notice">
      还没设置城市，取不到当地天气。去设置里填一下，或者直接手选一个体感温度。
    </div>
    <button class="btn btn-primary" style="margin-top: 14px" @click="go('settings')">
      去设置城市
    </button>
    <div class="field" style="margin-top: 16px">
      <label>手选体感温度</label>
      <input v-model.number="manualT" type="number" placeholder="例如 8" />
    </div>
    <button class="btn" style="margin-top: 10px; text-align: center" @click="useManual()">
      用手动温度
    </button>
  </template>

  <!-- 取天气中 -->
  <template v-else-if="loading">
    <div class="card" style="text-align: center; padding: 32px 16px">
      <div class="muted">正在取 {{ city }} 今天的天气…</div>
    </div>
  </template>

  <!-- 天气失败：降级到手动温度 -->
  <template v-else-if="err">
    <div class="notice">{{ err }}。可以手选一个温度继续。</div>
    <div class="field" style="margin-top: 16px">
      <label>手选体感温度</label>
      <input v-model.number="manualT" type="number" placeholder="例如 8" />
    </div>
    <div class="row" style="margin-top: 12px">
      <button class="btn btn-primary" @click="useManual()">用这个温度</button>
      <button class="btn" style="text-align: center" @click="load()">重试</button>
    </div>
  </template>

  <!-- 结果 -->
  <template v-else-if="result">
    <div class="card">
      <div class="row" style="text-align: center">
        <div>
          <div class="tiny">室外体感</div>
          <div style="font-size: 21px; font-weight: 650">{{ weather?.feelsLike }}°</div>
        </div>
        <div>
          <div class="tiny">办公室</div>
          <div style="font-size: 21px; font-weight: 650">{{ state.profile.indoorTemp }}°</div>
        </div>
        <div>
          <div class="tiny">模式</div>
          <div style="font-size: 21px; font-weight: 650">{{ result.mode }}</div>
        </div>
      </div>
      <p class="tiny" style="margin: 12px 0 0; text-align: center">
        {{ weather?.text }} · 今天 {{ weather?.tempMin }}–{{ weather?.tempMax }}°C · {{ composedBand }}
      </p>
    </div>

    <div
      v-for="(o, i) in result.outfits"
      :key="o.id"
      class="card"
      :data-testid="i === 0 ? 'outfit-main' : 'outfit-alt'"
    >
      <div class="row" style="align-items: baseline">
        <h2>方案 {{ i + 1 }}</h2>
        <span class="tiny" style="text-align: right">{{ o.scene }}</span>
      </div>

      <div class="layer layer-inner">
        <div class="layer-label">内搭</div>
        <div class="layer-item">{{ o.inner.map(name).join(' + ') }}</div>
      </div>

      <div v-if="o.outer" class="layer layer-outer">
        <div class="layer-label">外层</div>
        <div class="layer-item">
          {{ name(o.outer) }}
          <span class="tag hot" style="margin-left: 6px">{{ outerNote(o) }}</span>
        </div>
      </div>

      <div class="swatches">
        <span class="tiny" style="margin-right: 4px">配色</span>
        <span
          v-for="c in o.colors"
          :key="c"
          class="swatch"
          :style="{ background: swatch(c) }"
          :title="c"
        />
        <span class="tiny" style="margin-left: 4px">{{ o.colors.join(' + ') }}</span>
      </div>

      <p class="tiny" style="margin: 10px 0 0; line-height: 1.5">{{ why(o) }}</p>
    </div>

    <p v-if="result.degradations.length" class="tiny" style="margin-top: 12px">
      降级：{{ result.degradations.join(' / ') }}
    </p>

    <div class="row" style="margin-top: 16px">
      <button class="btn" style="text-align: center" @click="load()">重新取天气</button>
      <button class="btn" style="text-align: center" @click="go('settings')">调设置</button>
    </div>
  </template>
</template>
