import { createRouter, createWebHashHistory } from 'vue-router'

const routes = [
  { path: '/login', component: () => import('../views/Login.vue') },
  { path: '/', component: () => import('../views/Home.vue'), meta: { requiresAuth: true } },
  { path: '/groups', component: () => import('../views/Groups.vue'), meta: { requiresAuth: true } },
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
