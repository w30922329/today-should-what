<script setup lang="ts">
import { state } from './store'
import Home from './pages/Home.vue'
import Dish from './pages/Dish.vue'
import Outfit from './pages/Outfit.vue'
import Settings from './pages/Settings.vue'
import Agent from './pages/Agent.vue'
</script>

<template>
  <Home v-if="state.view === 'home'" />
  <Dish v-else-if="state.view === 'dish'" />
  <Outfit v-else-if="state.view === 'outfit'" />
  <Agent v-else-if="state.view === 'agent'" />
  <Settings v-else />
</template>
