<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import api, { getApiErrorMessage } from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BrandMark from '@/components/ui/BrandMark.vue'
import { useUserStore } from '@/stores/user'

declare const __APP_VERSION__: string

const userStore = useUserStore()
const route = useRoute()
const router = useRouter()
const appVersion = __APP_VERSION__
const gameVersion = ref('')
const wxGameVersion = ref('')
const username = ref('')
const password = ref('')
const totp = ref('')
const totpRequired = ref(false)
const renewalCode = ref('')
const renewalError = ref('')
const renewalDialog = ref<'enter' | 'success' | null>(null)
const setupToken = ref('')
const newAdminPassword = ref('')
const newAdminPasswordConfirmation = ref('')
const setupError = ref('')
const renewalReceipt = ref<{ days: number, expiresAt: number }>()
const renewalMessage = computed(() => {
  const receipt = renewalReceipt.value
  if (!receipt)
    return ''
  return `已续期 ${receipt.days} 天\n新到期时间 ${new Date(receipt.expiresAt).toLocaleString('zh-CN', { hour12: false })}（本地时间）`
})
const registrationCode = ref('')
const passwordConfirmation = ref('')
const registering = computed(() => route.query.mode === 'register')
const error = ref('')
const success = ref('')
const loading = ref(false)
const lockoutRemaining = ref(0)
const rateLimitRemaining = ref(0)

const usernameValid = computed(() => {
  const name = username.value.trim()
  if (!name)
    return { valid: false, message: '' }
  if (name.length < 3)
    return { valid: false, message: '用户名至少3位' }
  if (name.length > 32)
    return { valid: false, message: '用户名最多32位' }
  if (!/^[a-z0-9][a-z0-9_.-]*$/i.test(name))
    return { valid: false, message: '以字母或数字开头，可包含下划线、点和连字符' }
  return { valid: true, message: '' }
})

function validateForm(): boolean {
  if (!username.value) {
    error.value = '请输入用户名'
    return false
  }
  if (!usernameValid.value.valid) {
    error.value = usernameValid.value.message
    return false
  }
  if (!password.value) {
    error.value = '请输入密码'
    return false
  }
  if (registering.value && password.value !== passwordConfirmation.value) {
    error.value = '两次输入的密码不一致'
    return false
  }
  if (registering.value && !registrationCode.value.trim()) {
    error.value = '请输入注册卡密'
    return false
  }
  return true
}

function switchMode() {
  password.value = ''
  totp.value = ''
  totpRequired.value = false
  passwordConfirmation.value = ''
  renewalCode.value = ''
  registrationCode.value = ''
  error.value = ''
  success.value = ''
  lockoutRemaining.value = 0
  rateLimitRemaining.value = 0
  return router.replace({ query: { ...route.query, mode: registering.value ? undefined : 'register' } })
}

function finishLogin() {
  const notice = route.query.renewalNotice
  const query = typeof notice === 'string' && /^[a-f0-9-]{36}$/.test(notice) ? { renewalNotice: notice } : {}
  window.location.assign(router.resolve({ name: 'dashboard', query }).href)
}

function closeRenewal() {
  renewalDialog.value = null
  renewalError.value = ''
  renewalCode.value = ''
  renewalReceipt.value = undefined
}

function handleSubmit() {
  return submit(false)
}

function handleRenewalConfirm() {
  if (renewalDialog.value === 'success') {
    closeRenewal()
    return
  }
  if (!renewalCode.value.trim()) {
    renewalError.value = '请输入时长卡密'
    return
  }
  return submit(true)
}

function closeAdminSetup() {
  setupToken.value = ''
  newAdminPassword.value = ''
  newAdminPasswordConfirmation.value = ''
  setupError.value = ''
}

async function saveInitialPassword() {
  if (!newAdminPassword.value || newAdminPassword.value !== newAdminPasswordConfirmation.value) {
    setupError.value = '请输入新密码，两次输入应一致'
    return
  }
  loading.value = true
  setupError.value = ''
  try {
    const { data } = await api.post('/api/admin/credentials', {
      oldPassword: password.value,
      newPassword: newAdminPassword.value,
    }, { headers: { 'x-admin-token': setupToken.value }, skipErrorToast: true })
    if (!data.ok)
      throw new Error(data.error)
    closeAdminSetup()
    password.value = ''
    success.value = '管理员密码已设置，请使用新密码登录'
  }
  catch (cause) {
    setupError.value = getApiErrorMessage(cause, '设置密码失败，请重新登录后再试')
  }
  finally {
    loading.value = false
  }
}

async function submit(renewing: boolean) {
  if (loading.value || !validateForm())
    return

  const feedback = renewing ? renewalError : error
  loading.value = true
  feedback.value = ''
  success.value = ''

  try {
    const result = registering.value
      ? await userStore.register(username.value.trim(), password.value, registrationCode.value.trim())
      : await userStore.login(username.value.trim(), password.value, renewing ? renewalCode.value.trim() : undefined, totp.value.trim() || undefined)
    if (result.ok) {
      if (result.data?.renewal) {
        renewalReceipt.value = result.data.renewal
        renewalCode.value = ''
        renewalDialog.value = 'success'
        return
      }
      if (result.data?.mustChangePassword) {
        setupToken.value = result.data.token || ''
        return
      }
      setTimeout(finishLogin, 500)
    }
    else if (result.errorType === 'totp_required') {
      totpRequired.value = true
      totp.value = ''
      feedback.value = result.error || '请输入管理员验证码'
    }
    else if (result.errorType === 'account_expired' && !renewing) {
      renewalError.value = ''
      renewalCode.value = ''
      renewalDialog.value = 'enter'
    }
    else if (result.errorType === 'rate_limit') {
      feedback.value = result.error || '请求过于频繁，请稍后重试'
      if (result.remainingMs)
        rateLimitRemaining.value = Math.ceil(result.remainingMs / 1000)
    }
    else if (result.errorType === 'locked') {
      feedback.value = result.error || '账户已被锁定'
      if (result.remainingMs)
        lockoutRemaining.value = Math.ceil(result.remainingMs / 1000 / 60)
    }
    else {
      feedback.value = result.error || (renewing ? '续期失败' : registering.value ? '注册失败' : '登录失败')
    }
  }
  catch (e: any) {
    const data = e.response?.data
    if (data?.errorType === 'rate_limit') {
      feedback.value = getApiErrorMessage(data, '请求过于频繁')
      if (data.remainingMs)
        rateLimitRemaining.value = Math.ceil(data.remainingMs / 1000)
    }
    else if (data?.errorType === 'locked') {
      feedback.value = getApiErrorMessage(data, '账户已被锁定')
      if (data.remainingMs)
        lockoutRemaining.value = Math.ceil(data.remainingMs / 1000 / 60)
    }
    else {
      feedback.value = getApiErrorMessage(e, '操作异常')
    }
  }
  finally {
    loading.value = false
  }
}

async function fetchGameVersion() {
  try {
    const res = await api.get('/api/game-version')
    if (res.data.ok)
      gameVersion.value = res.data.clientVersion
    wxGameVersion.value = res.data.wxClientVersion || ''
  }
  catch (e) {
    console.error('获取游戏版本失败:', e)
  }
}

onMounted(fetchGameVersion)
</script>

<template>
  <main class="login-container">
    <section class="login-card">
      <header class="logo-area">
        <BrandMark class="logo-icon" :size="58" />
        <div>

          <h1 class="logo-title">
            经典农场助手
          </h1>
          <p class="logo-subtitle">
            {{ registering ? '持卡注册' : '面板登录' }}
          </p>
        </div>
      </header>

      <form class="form-area" @submit.prevent="handleSubmit">
        <div class="form-group">
          <label class="form-label" for="username">
            <span class="i-carbon-user" />
            用户名
          </label>
          <BaseInput
            id="username"
            v-model="username"
            type="text"
            placeholder="请输入用户名"
            autocomplete="username"
            required
          />
          <p v-if="username && !usernameValid.valid" class="form-hint error">
            {{ usernameValid.message }}
          </p>
        </div>

        <div class="form-group">
          <label class="form-label" for="password">
            <span class="i-carbon-locked" />
            密码
          </label>
          <BaseInput
            id="password"
            v-model="password"
            type="password"
            :placeholder="registering ? '至少 6 位，包含两类字符' : '请输入密码'"
            :autocomplete="registering ? 'new-password' : 'current-password'"
            required
          />
        </div>

        <template v-if="registering">
          <BaseInput id="confirm-password" v-model="passwordConfirmation" label="确认密码" type="password" autocomplete="new-password" required />
          <BaseInput id="registration-code" v-model="registrationCode" label="注册卡密" type="password" autocomplete="off" required />
        </template>
        <BaseInput v-else-if="totpRequired" id="admin-totp" v-model="totp" label="管理员验证码" inputmode="numeric" autocomplete="one-time-code" />
        <div v-if="error" class="message error-message" role="alert">
          <span class="i-carbon-warning-alt" />
          <div>
            {{ error }}
            <span v-if="lockoutRemaining > 0">（{{ lockoutRemaining }} 分钟后解锁）</span>
            <span v-if="rateLimitRemaining > 0">（{{ rateLimitRemaining }} 秒后可重试）</span>
          </div>
        </div>
        <div v-if="success" class="message success-message" role="status">
          <span class="i-carbon-checkmark-filled" />
          {{ success }}
        </div>

        <BaseButton type="submit" variant="primary" block :loading="loading" class="submit-btn">
          <span v-if="!loading" class="inline-flex items-center gap-2">
            <span class="i-carbon-login" />
            {{ registering ? '注册并登录' : '登录' }}
          </span>
        </BaseButton>
        <BaseButton type="button" variant="secondary" block :disabled="loading" @click="switchMode">
          {{ registering ? '已有账号？返回登录' : '有注册卡？注册账号' }}
        </BaseButton>
      </form>

      <footer class="card-footer">
        <div class="footer-info">
          <span>Web v{{ appVersion }}</span>
          <span v-if="gameVersion">QQ {{ gameVersion }}</span>
          <span v-if="wxGameVersion">微信 {{ wxGameVersion }}</span>
        </div>
        <a href="https://github.com/Foch0x97/Farm-Helper" target="_blank" rel="noopener noreferrer" class="github-link" aria-label="GitHub">
          <span class="i-carbon-logo-github" />
        </a>
      </footer>
    </section>
    <ConfirmModal
      :show="!!setupToken"
      title="设置管理员密码"
      message="首次登录需要修改默认密码。保存后使用新密码登录。"
      confirm-text="保存密码"
      :loading="loading"
      @confirm="saveInitialPassword"
      @cancel="closeAdminSetup"
    >
      <div class="mt-3 space-y-2">
        <BaseInput v-model="newAdminPassword" type="password" label="新密码" autocomplete="new-password" />
        <BaseInput v-model="newAdminPasswordConfirmation" type="password" label="确认新密码" autocomplete="new-password" />
        <p v-if="setupError" role="alert" class="text-sm text-red-600">{{ setupError }}</p>
      </div>
    </ConfirmModal>
    <ConfirmModal
      :show="renewalDialog !== null"
      :title="renewalDialog === 'success' ? '续期成功' : '账号已到期'"
      :message="renewalDialog === 'success' ? renewalMessage : '请输入时长卡密续期。'"
      :confirm-text="renewalDialog === 'success' ? '确定' : '确认'"
      :is-alert="renewalDialog === 'success'"
      :loading="loading"
      @confirm="handleRenewalConfirm"
      @cancel="closeRenewal"
    >
      <div v-if="renewalDialog === 'enter'" class="mt-3 space-y-2">
        <BaseInput id="renewal-code" v-model="renewalCode" label="时长卡密" type="password" autocomplete="off" :disabled="loading" @keydown.enter.prevent="handleRenewalConfirm" />
        <p v-if="renewalError" class="form-hint error" role="alert">{{ renewalError }}</p>
      </div>
    </ConfirmModal>
  </main>
</template>

<style scoped>
.login-container {
  position: relative;
  display: grid;
  width: 100%;
  min-height: 100dvh;
  place-items: center;
  overflow: hidden;
  padding: 28px 18px;
  color: var(--ui-ink);
  background-color: var(--ui-bg);

}



.login-card {
  position: relative;
  z-index: 1;
  width: min(430px, 100%);
  padding: 30px;
  border: 1px solid var(--ui-border);
  border-radius: 18px;
  background: var(--ui-surface-solid);
  box-shadow:
    0 12px 50px rgba(0, 0, 0, 0.07),
    inset 0 1px 0 var(--glass-highlight);


}

.logo-area {
  display: flex;
  align-items: center;
  gap: 14px;
  padding-bottom: 24px;
  border-bottom: 1px solid var(--ui-border);
}

.logo-icon {
  flex: none;

}

.logo-kicker {
  color: var(--ui-primary);
  font-size: 10px;
  font-weight: var(--fw-700);
}

.logo-title {
  margin: 2px 0 0;
  font-size: 22px;
  line-height: 1.2;
  letter-spacing: 0;
}

.logo-subtitle {
  margin: 5px 0 0;
  color: var(--ui-muted);
  font-size: 12px;
}

.form-area {
  display: flex;
  flex-direction: column;
  gap: 17px;
  padding-top: 24px;
}

.form-group {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 7px;
}

.form-label {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: var(--ui-ink);
  font-size: 13px;
  font-weight: var(--fw-600);
}

.form-label > span {
  color: var(--ui-primary);
}

.login-card :deep(.base-input) {
  height: 42px;
  border-color: var(--ui-border);
  border-radius: 10px;
  color: var(--ui-ink);
  background: color-mix(in srgb, var(--ui-surface-strong) 70%, transparent);
}

.login-card :deep(.base-input:focus) {
  border-color: rgba(67, 141, 99, 0.55);
  box-shadow: 0 0 0 3px rgba(67, 141, 99, 0.1);
}

.form-hint {
  margin: 0;
  color: var(--ui-danger);
  font-size: 11px;
}

.message {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 11px;
  border: 1px solid transparent;
  border-radius: 8px;
  font-size: 12px;
  line-height: 1.5;
}

.error-message {
  border-color: rgba(201, 95, 102, 0.18);
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
}

.success-message {
  border-color: rgba(67, 141, 99, 0.18);
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

.submit-btn {
  margin-top: 2px;
}

.card-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 22px;
  padding-top: 17px;
  border-top: 1px solid var(--ui-border);
  color: var(--ui-subtle);
  font-size: 10px;
}

.footer-info {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
}

.github-link {
  display: grid;
  width: 30px;
  height: 30px;
  place-items: center;
  border-radius: 8px;
  color: var(--ui-muted);
  text-decoration: none;
}

.github-link:hover {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

@media (max-width: 480px) {
  .login-container {
    align-items: center;
    padding: 16px 12px;
  }

  .login-container::before {
    inset: 4%;
    border-radius: 24px;
  }

  .login-card {
    padding: 24px 20px;
    border-radius: 16px;
  }

  .logo-icon {
    width: 52px;
    height: 52px;
  }

  .logo-title {
    font-size: 19px;
  }
}
</style>
