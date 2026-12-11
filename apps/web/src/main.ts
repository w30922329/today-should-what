import { createApp } from 'vue'
import App from './App.vue'
import './style.css'
import { boot } from './store'

const app = createApp(App)
app.mount('#app')
void boot()
