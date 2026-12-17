<script setup>
import { ref, computed, onMounted, nextTick } from 'vue';
import { apiFetch } from '../api';
import AdminTestsTab from '../components/admin/AdminTestsTab.vue';
import AdminTestingTab from '../components/admin/AdminTestingTab.vue';
import AdminTeachersTab from '../components/admin/AdminTeachersTab.vue';
import '../styles/admin.css';
import '../styles/admin_roles.css';

const isAuthenticated = ref(false);
const checkingSession = ref(true);
const userName = ref('');
const userRole = ref('teacher');
const username = ref('');
const password = ref('');
const loginError = ref('');
const loggingIn = ref(false);

const isAdmin = computed(() => userRole.value === 'admin');
const activeTab = ref('tests'); // 'tests' | 'testing' | 'teachers'

const allTestOptions = ref([]);
const testsTabRef = ref(null);
const testingTabRef = ref(null);
const presetTestIdForLaunch = ref(null);

async function loadTestOptions() {
  try {
    const data = await apiFetch('/api/admin/tests?page=1&limit=100');
    allTestOptions.value = data.items || [];
  } catch (_) {
    allTestOptions.value = [];
  }
}

function applySessionUser(data) {
  isAuthenticated.value = true;
  userName.value = data.fullName || 'Користувач';
  userRole.value = data.role || 'teacher';
  activeTab.value = 'tests';
}

async function checkSession() {
  checkingSession.value = true;
  try {
    const me = await apiFetch('/api/auth/me');
    applySessionUser(me);
    await loadTestOptions();
  } catch (_) {
    isAuthenticated.value = false;
  } finally {
    checkingSession.value = false;
  }
}

async function handleLogin() {
  loginError.value = '';
  loggingIn.value = true;
  try {
    const data = await apiFetch('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        username: username.value,
        password: password.value
      })
    });
    applySessionUser(data);
    username.value = '';
    password.value = '';
    await loadTestOptions();
  } catch (err) {
    loginError.value = err.message || 'Помилка входу';
  } finally {
    loggingIn.value = false;
  }
}

async function handleLogout() {
  try {
    await apiFetch('/api/auth/logout', { method: 'POST' });
  } finally {
    isAuthenticated.value = false;
    userRole.value = 'teacher';
    activeTab.value = 'tests';
    allTestOptions.value = [];
    presetTestIdForLaunch.value = null;
  }
}

async function switchTab(tab) {
  if (tab === 'teachers' && !isAdmin.value) return;
  if (tab !== 'tests') {
    presetTestIdForLaunch.value = null;
  }
  testingTabRef.value?.closeResultsPanel?.();
  activeTab.value = tab;
  await nextTick();

  if (tab === 'tests') {
    await testsTabRef.value?.loadTests?.();
  } else if (tab === 'testing') {
    await testingTabRef.value?.loadAssignments?.();
  }
}

async function handleLaunchTestFromCatalog(testId) {
  presetTestIdForLaunch.value = testId;
  activeTab.value = 'testing';
  await nextTick();
  await testingTabRef.value?.applyLaunchPresetForTest?.(testId);
}

onMounted(checkSession);
</script>

<template>
  <div class="admin-page">
    <div v-if="checkingSession" class="admin-loading">
      Перевірка сесії...
    </div>

    <div v-else-if="!isAuthenticated" class="admin-login-card">
      <h1 class="admin-login-title">Вхід у панель керування</h1>
      <p v-if="loginError" class="admin-error">{{ loginError }}</p>
      <div class="admin-form-stack">
        <div>
          <label class="admin-label">Логін</label>
          <input v-model="username" type="text" class="admin-input" @keyup.enter="handleLogin" />
        </div>
        <div>
          <label class="admin-label">Пароль</label>
          <input v-model="password" type="password" class="admin-input" @keyup.enter="handleLogin" />
        </div>
        <button type="button" :disabled="loggingIn" class="admin-btn admin-btn--primary" @click="handleLogin">
          {{ loggingIn ? 'Вхід...' : 'Увійти' }}
        </button>
      </div>
    </div>

    <div v-else class="admin-shell">
      <header class="admin-topbar">
        <div>
          <h1 class="admin-page-title">Панель керування тестуванням</h1>
          <p class="admin-page-sub">
            {{ userName }} · {{ isAdmin ? 'Адміністратор' : 'Вчитель' }}
          </p>
        </div>

        <div class="admin-actions">
          <button
            type="button"
            class="admin-btn"
            :class="activeTab === 'tests' ? 'admin-btn--primary' : 'admin-btn--secondary'"
            @click="switchTab('tests')"
          >
            Тести
          </button>
          <button
            type="button"
            class="admin-btn"
            :class="activeTab === 'testing' ? 'admin-btn--primary' : 'admin-btn--secondary'"
            @click="switchTab('testing')"
          >
            Тестування
          </button>
          <button
            v-if="isAdmin"
            type="button"
            class="admin-btn"
            :class="activeTab === 'teachers' ? 'admin-btn--primary' : 'admin-btn--secondary'"
            @click="switchTab('teachers')"
          >
            Вчителі
          </button>
          <button type="button" class="admin-btn admin-btn--logout" @click="handleLogout">
            Вийти
          </button>
        </div>
      </header>

      <AdminTestsTab
        v-if="activeTab === 'tests'"
        ref="testsTabRef"
        :is-admin="isAdmin"
        @launch-test="handleLaunchTestFromCatalog"
        @tests-updated="loadTestOptions"
      />

      <AdminTestingTab
        v-if="activeTab === 'testing'"
        ref="testingTabRef"
        :is-admin="isAdmin"
        :test-options="allTestOptions"
        :initial-test-id="presetTestIdForLaunch"
        @refresh-tests="loadTestOptions"
      />

      <AdminTeachersTab
        v-if="isAdmin && activeTab === 'teachers'"
      />
    </div>
  </div>
</template>
