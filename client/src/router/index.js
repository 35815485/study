import { createRouter, createWebHashHistory } from 'vue-router'

const routes = [
  { path: '/login', component: () => import('../views/Login.vue') },
  { path: '/', component: () => import('../views/Home.vue'), meta: { requiresAuth: true } },
  // 学科页：独立出首页，导航「📚 学科」指向这里
  { path: '/subjects', component: () => import('../views/Subjects.vue'), meta: { requiresAuth: true } },
  // 旧「英文(english)」入口兼容：统一并入 IGCSE 英语
  { path: '/s/english/:category', redirect: to => `/s/igcse/english/${to.params.category}` },
  { path: '/s/english', redirect: '/s/igcse/english/vocab' },
  // 旧「无阶段」学科入口兼容：默认归 IGCSE
  { path: '/s/:subject/:category', redirect: to => `/s/igcse/${to.params.subject}/${to.params.category}` },
  { path: '/s/:subject', redirect: to => `/s/igcse/${to.params.subject}/vocab` },
  // 学科内容页：/s/:stage/:subject/:category
  { path: '/s/:stage/:subject/:category', component: () => import('../views/Groups.vue'), meta: { requiresAuth: true } },
  { path: '/s/:stage/:subject', redirect: to => `/s/${to.params.stage}/${to.params.subject}/vocab` },
  // 旧地址兼容
  { path: '/groups', redirect: '/s/igcse/english/vocab' },
  { path: '/groups/:id/words', component: () => import('../views/Words.vue'), meta: { requiresAuth: true } },
  // 题库 / 考核（阶段 3 / 4）
  { path: '/groups/:id/questions', component: () => import('../views/Questions.vue'), meta: { requiresAuth: true } },
  { path: '/groups/:id/exams', component: () => import('../views/TakeExam.vue'), meta: { requiresAuth: true } },
  { path: '/play/:mode/:groupId', component: () => import('../views/Play.vue'), meta: { requiresAuth: true } },
  { path: '/review', component: () => import('../views/Review.vue'), meta: { requiresAuth: true } },
  { path: '/mistakes', component: () => import('../views/Mistakes.vue'), meta: { requiresAuth: true } },
  { path: '/admin', component: () => import('../views/Admin.vue'), meta: { requiresAuth: true } },
  { path: '/admin/subjects', component: () => import('../views/AdminSubjects.vue'), meta: { requiresAuth: true } }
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
