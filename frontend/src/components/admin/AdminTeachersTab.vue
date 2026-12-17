<script setup>
import { ref, onMounted } from 'vue';
import { apiFetch } from '../../api';

const teachers = ref([]);
const loadingTeachers = ref(false);
const newTeacherName = ref('');
const newTeacherUsername = ref('');
const newTeacherPassword = ref('');
const creatingTeacher = ref(false);
const teacherError = ref('');
const teacherNotice = ref('');

const editingTeacherId = ref(null);
const editTeacherName = ref('');
const editTeacherUsername = ref('');
const editTeacherPassword = ref('');
const savingTeacherEdit = ref(false);

async function loadTeachers() {
  loadingTeachers.value = true;
  try {
    const data = await apiFetch('/api/admin/teachers');
    teachers.value = data.items || [];
  } catch (err) {
    teacherError.value = err.message || 'Не вдалося завантажити список вчителів';
  } finally {
    loadingTeachers.value = false;
  }
}

async function handleCreateTeacher() {
  teacherError.value = '';
  teacherNotice.value = '';
  if (!newTeacherName.value.trim() || !newTeacherUsername.value.trim() || !newTeacherPassword.value) {
    teacherError.value = 'Заповніть ПІБ, логін та пароль для нового вчителя.';
    return;
  }
  creatingTeacher.value = true;
  try {
    await apiFetch('/api/admin/teachers', {
      method: 'POST',
      body: JSON.stringify({
        fullName: newTeacherName.value.trim(),
        username: newTeacherUsername.value.trim(),
        password: newTeacherPassword.value
      })
    });
    newTeacherName.value = '';
    newTeacherUsername.value = '';
    newTeacherPassword.value = '';
    teacherNotice.value = 'Акаунт вчителя створено.';
    await loadTeachers();
  } catch (err) {
    teacherError.value = err.message || 'Помилка створення акаунту вчителя';
  } finally {
    creatingTeacher.value = false;
  }
}

function startEditingTeacher(teacher) {
  teacherError.value = '';
  teacherNotice.value = '';
  editingTeacherId.value = teacher.id;
  editTeacherName.value = teacher.full_name || '';
  editTeacherUsername.value = teacher.username || '';
  editTeacherPassword.value = '';
}

function cancelEditingTeacher() {
  editingTeacherId.value = null;
  editTeacherName.value = '';
  editTeacherUsername.value = '';
  editTeacherPassword.value = '';
}

async function handleSaveTeacherEdit(teacherId) {
  teacherError.value = '';
  teacherNotice.value = '';
  if (!editTeacherName.value.trim() || !editTeacherUsername.value.trim()) {
    teacherError.value = 'Заповніть ПІБ та логін вчителя.';
    return;
  }
  if (editTeacherPassword.value && editTeacherPassword.value.length < 6) {
    teacherError.value = 'Новий пароль має містити щонайменше 6 символів.';
    return;
  }
  savingTeacherEdit.value = true;
  try {
    const payload = {
      fullName: editTeacherName.value.trim(),
      username: editTeacherUsername.value.trim()
    };
    if (editTeacherPassword.value) {
      payload.password = editTeacherPassword.value;
    }
    await apiFetch(`/api/admin/teachers/${teacherId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload)
    });
    cancelEditingTeacher();
    teacherNotice.value = 'Дані вчителя оновлено.';
    await loadTeachers();
  } catch (err) {
    teacherError.value = err.message || 'Не вдалося оновити дані вчителя';
  } finally {
    savingTeacherEdit.value = false;
  }
}

async function handleDeleteTeacher(teacher) {
  teacherError.value = '';
  teacherNotice.value = '';
  if (!window.confirm(`Видалити вчителя «${teacher.full_name}» (${teacher.username})?`)) return;
  try {
    await apiFetch(`/api/admin/teachers/${teacher.id}`, { method: 'DELETE' });
    if (editingTeacherId.value === teacher.id) cancelEditingTeacher();
    teacherNotice.value = 'Акаунт вчителя видалено.';
    await loadTeachers();
  } catch (err) {
    teacherError.value = err.message || 'Не вдалося видалити акаунт вчителя';
  }
}

onMounted(loadTeachers);
</script>

<template>
  <section class="admin-card">
    <div class="admin-card-head">
      <div>
        <h2 class="admin-section-title">Додати вчителя</h2>
        <p class="admin-section-sub">
          Створений вчитель матиме доступ лише до власних тестів, запусків і результатів.
        </p>
      </div>
    </div>

    <p v-if="teacherNotice" class="admin-notice">{{ teacherNotice }}</p>
    <p v-if="teacherError" class="admin-error">{{ teacherError }}</p>

    <div class="admin-grid-main">
      <div>
        <label class="admin-label">Прізвище та ім'я</label>
        <input v-model="newTeacherName" type="text" placeholder="Напр. Іваненко Марія" class="admin-input" />
      </div>
      <div>
        <label class="admin-label">Логін</label>
        <input v-model="newTeacherUsername" type="text" placeholder="ivanenko_m" class="admin-input" />
      </div>
      <div>
        <label class="admin-label">Пароль (мін. 6 символів)</label>
        <input v-model="newTeacherPassword" type="password" placeholder="••••••••" class="admin-input" @keyup.enter="handleCreateTeacher" />
      </div>
    </div>

    <div class="admin-actions">
      <button type="button" :disabled="creatingTeacher" class="admin-btn admin-btn--create" @click="handleCreateTeacher">
        {{ creatingTeacher ? 'Створення...' : '+ Додати вчителя' }}
      </button>
    </div>
  </section>

  <section class="admin-card">
    <div class="admin-card-head">
      <div>
        <h2 class="admin-section-title">Список вчителів</h2>
        <p class="admin-section-sub">Акаунтів учителів: {{ teachers.length }}</p>
      </div>
    </div>

    <div v-if="loadingTeachers" class="admin-loading">Завантаження списку вчителів...</div>
    <div v-else-if="teachers.length === 0" class="admin-empty-box">
      <p class="admin-empty-title">Вчителів ще не додано</p>
    </div>
    <div v-else class="admin-test-list">
      <div v-for="tch in teachers" :key="tch.id" class="admin-test-item">
        <div class="admin-test-info" style="flex: 1 1 360px;">
          <div class="admin-test-title-row">
            <span class="admin-test-title">{{ tch.full_name }}</span>
            <span class="admin-code-pill">{{ tch.username }}</span>
          </div>
          <div class="admin-test-meta">
            <span>Створено тестів: <strong>{{ tch.tests_count }}</strong></span>
          </div>

          <div v-if="editingTeacherId === tch.id" class="admin-inline-edit-box">
            <div class="admin-grid-main">
              <div>
                <label class="admin-label">Прізвище та ім'я</label>
                <input v-model="editTeacherName" type="text" class="admin-input" />
              </div>
              <div>
                <label class="admin-label">Логін</label>
                <input v-model="editTeacherUsername" type="text" class="admin-input" />
              </div>
              <div>
                <label class="admin-label">Новий пароль (залиште порожнім, щоб не змінювати)</label>
                <input v-model="editTeacherPassword" type="password" placeholder="••••••••" class="admin-input" @keyup.enter="handleSaveTeacherEdit(tch.id)" />
              </div>
            </div>
            <div class="admin-actions" style="margin-top: 10px;">
              <button type="button" :disabled="savingTeacherEdit" class="admin-btn admin-btn--primary" @click="handleSaveTeacherEdit(tch.id)">
                {{ savingTeacherEdit ? 'Збереження...' : 'Зберегти зміни' }}
              </button>
              <button type="button" class="admin-btn admin-btn--secondary" @click="cancelEditingTeacher">
                Скасувати
              </button>
            </div>
          </div>
        </div>

        <div class="admin-actions">
          <button type="button" class="admin-btn admin-btn--secondary" @click="startEditingTeacher(tch)">
            Редагувати
          </button>
          <button type="button" class="admin-btn admin-btn--logout" @click="handleDeleteTeacher(tch)">
            Видалити
          </button>
        </div>
      </div>
    </div>
  </section>
</template>