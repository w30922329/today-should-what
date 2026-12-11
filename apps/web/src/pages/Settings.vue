<script setup lang="ts">
import { computed, reactive } from 'vue'
import type { ColdTolerance, Commute, DietTag, OfficeTemp, ScenePref, UserProfile } from '@app/shared'
import { state, go, saveProfile } from '../store'

const COMMUTES: Commute[] = ['步行', '骑行', '公交地铁', '开车']
const COLD: ColdTolerance[] = ['怕冷', '正常', '怕热']
const SCENES: ScenePref[] = ['通勤为主', '休闲为主', '都要']
const OFFICE: OfficeTemp[] = ['偏冷', '正常', '偏热']
const DIETS: DietTag[] = ['素食', '清真', '辣', '牛羊肉', '海鲜', '内脏', '香菜']

const OFFICE_MAP: Record<OfficeTemp, number> = { 偏冷: 18, 正常: 21, 偏热: 25 }

/** 编辑中的草稿：改动不落库，点「确定」才生效 */
const draft = reactive<UserProfile>({ ...state.profile, dietTags: [...state.profile.dietTags] })

const snapshot = (p: UserProfile): string =>
  JSON.stringify({
    city: p.city,
    commute: p.commute,
    coldTolerance: p.coldTolerance,
    scenePref: p.scenePref,
    officeTemp: p.officeTemp,
    indoorTemp: p.indoorTemp,
    dietTags: [...p.dietTags].sort(),
  })

const dirty = computed(() => snapshot(draft) !== snapshot(state.profile))

function setOffice(v: OfficeTemp): void {
  draft.officeTemp = v
  // 三档一变，实际温度跟着走；用户随后还能手动精调
  draft.indoorTemp = OFFICE_MAP[v]
}

function toggleDiet(t: DietTag): void {
  draft.dietTags = draft.dietTags.includes(t)
    ? draft.dietTags.filter((x) => x !== t)
    : [...draft.dietTags, t]
}

async function confirm(): Promise<void> {
  if (!dirty.value) {
    go('home')
    return
  }
  await saveProfile({
    city: draft.city,
    commute: draft.commute,
    coldTolerance: draft.coldTolerance,
    scenePref: draft.scenePref,
    officeTemp: draft.officeTemp,
    indoorTemp: draft.indoorTemp,
    dietTags: [...draft.dietTags],
  })
  go('home')
}

function cancel(): void {
  go('home')
}
</script>

<template>
  <button class="back" data-testid="back" @click="cancel()">‹ 返回</button>
  <h1 class="page-title">
    设置<span v-if="dirty" class="dirty-dot" title="有未保存的更改" />
  </h1>

  <div class="card">
    <div class="field">
      <label>城市</label>
      <input
        v-model="draft.city"
        type="text"
        placeholder="例如 北京"
        data-testid="city"
      />
    </div>

    <div class="field">
      <label>通勤方式</label>
      <div class="seg">
        <button
          v-for="c in COMMUTES"
          :key="c"
          :class="{ on: draft.commute === c }"
          @click="draft.commute = c"
        >
          {{ c }}
        </button>
      </div>
    </div>

    <div class="field">
      <label>怕冷还是怕热</label>
      <div class="seg">
        <button
          v-for="c in COLD"
          :key="c"
          :class="{ on: draft.coldTolerance === c }"
          @click="draft.coldTolerance = c"
        >
          {{ c }}
        </button>
      </div>
    </div>

    <div class="field">
      <label>常穿场合</label>
      <div class="seg">
        <button
          v-for="c in SCENES"
          :key="c"
          :class="{ on: draft.scenePref === c }"
          @click="draft.scenePref = c"
        >
          {{ c }}
        </button>
      </div>
    </div>
  </div>

  <div class="section-title">办公室</div>

  <div class="card">
    <div class="field">
      <label>冷热（决定内搭厚薄）</label>
      <div class="seg">
        <button
          v-for="c in OFFICE"
          :key="c"
          :class="{ on: draft.officeTemp === c }"
          data-testid="office-option"
          @click="setOffice(c)"
        >
          {{ c }}
        </button>
      </div>
    </div>

    <div class="field">
      <label>实际室内温度（可精调）</label>
      <input v-model.number="draft.indoorTemp" type="number" min="16" max="28" />
      <p class="tiny" style="margin: 6px 0 0">按 {{ draft.indoorTemp }}°C 计算内搭</p>
    </div>
  </div>

  <div class="section-title">忌口</div>

  <div class="card">
    <p class="tiny" style="margin: 0 0 10px">
      素食、清真 是「必须满足」，其余是「必须排除」
    </p>
    <div class="seg">
      <button
        v-for="t in DIETS"
        :key="t"
        :class="{ on: draft.dietTags.includes(t), danger: draft.dietTags.includes(t) }"
        data-testid="diet-option"
        @click="toggleDiet(t)"
      >
        {{ t }}
      </button>
    </div>
  </div>

  <div class="actionbar">
    <button class="btn" style="text-align: center" data-testid="cancel" @click="cancel()">取消</button>
    <button
      class="btn btn-primary"
      data-testid="save"
      :disabled="!dirty"
      @click="confirm()"
    >
      {{ dirty ? '保存' : '没有改动' }}
    </button>
  </div>
</template>
