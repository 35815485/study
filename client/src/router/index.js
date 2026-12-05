import { createRouter, createWebHashHistory } from 'vue-router'

const routes = [
  { path: '/login', component: () => import('../views/Login.vue') },
  { path: '/', component: () => import('../views/Home.vue'), meta: { requiresAuth: true } },
  // 旧「英文(english)」入口兼容：统一并入 IGCSE 英语
  { path: '/s/english/:category', redirect: to => `/s/igcse/${to.params.category}` },
  { path: '/s/english', redirect: '/s/igcse/vocab' },
  // 学科内容页：/s/:subject/:category（词汇 vocab / 知识点 knowledge / 题库 question / 考核 exam）
  { path: '/s/:subject/:category', component: () => import('../views/Groups.vue'), meta: { requiresAuth: true } },
  { path: '/s/:subject', redirect: to => `/s/${to.params.subject}/vocab` },
  // 旧地址兼容
  { path: '/groups', redirect: '/s/igcse/vocab' },
  { path: '/groups/:id/words', component: () => import('../views/Words.vue'), meta: { requiresAuth: true } },
  { path: '/play/:mode/:groupId', component: () => import('../views/Play.vue'), meta: { requiresAuth: true } },
  { path: '/review', component: () => import('../views/Review.vue'), meta: { requiresAuth: true } },
  { path: '/mistakes', component: () => import('../views/Mistakes.vue'), meta: { requiresAuth: true } },
  { path: '/admin', component: () => import('../views/Admin.vue'), meta: { requiresAuth: true } }
]

const router = createRouter({
  history: createWebHashHistory(),
  routes
})

router.beforeEach((to) => {
  if (to.meta.requiresAuth && !localStorage.getItem('token')) {
    return '/login'
  }
})

export default router
