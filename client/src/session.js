// 登录会话（角色 / 用户名），供各页面共享
import { ref, computed } from 'vue'

export const role = ref(localStorage.getItem('role') || 'user')
export const username = ref(localStorage.getItem('username') || '')
export const isAdmin = computed(() => role.value === 'admin')

export function applySession(user) {
  if (!user) return
  if (user.role) {
    role.value = user.role
    localStorage.setItem('role', user.role)
  }
  if (user.username) {
    username.value = user.username
    localStorage.setItem('username', user.username)
  }
}

export function clearSession() {
  role.value = 'user'
  username.value = ''
  localStorage.removeItem('role')
  localStorage.removeItem('username')
}
