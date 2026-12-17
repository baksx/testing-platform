<script setup>
import { formatDateUa } from '../../composables/useAdminFormatters';

defineProps({
  items: {
    type: Array,
    default: () => []
  },
  isAdmin: {
    type: Boolean,
    default: false
  },
  getScaleNameById: {
    type: Function,
    required: true
  }
});

const emit = defineEmits(['view-results', 'reopen-assignment', 'delete-assignment']);
</script>

<template>
  <div v-if="items.length > 0">
    <h3 class="admin-results-title">Завершені запуски ({{ items.length }})</h3>
    <div class="admin-test-list">
      <div v-for="item in items" :key="item.id" class="admin-test-item">
        <div class="admin-test-info">
          <div class="admin-test-title-row">
            <span class="admin-test-title">{{ item.test_title }}</span>
            <span v-if="item.target_label" class="admin-type-badge">{{ item.target_label }}</span>
            <span class="admin-code-pill">Код: {{ item.access_code }}</span>
          </div>

          <div class="admin-test-meta">
            <span>Дата: <strong>{{ formatDateUa(item.scheduled_date) }}</strong></span>
            <span>Спроб: <strong>{{ item.attempts_count ?? 0 }}</strong></span>
            <span>Шкала: <strong>{{ getScaleNameById(item.grading_scale_id) }}</strong></span>
            <span v-if="isAdmin && item.creator_name">
              Автор: <strong>{{ item.creator_name }}</strong>
            </span>
          </div>
        </div>

        <div class="admin-actions">
          <button
            type="button"
            class="admin-btn admin-btn--primary"
            @click="emit('view-results', item, 1)"
          >
            Результати ({{ item.attempts_count ?? 0 }})
          </button>
          <button
            type="button"
            class="admin-btn admin-btn--secondary"
            @click="emit('reopen-assignment', item)"
          >
            Відкрити знову
          </button>
          <button
            type="button"
            class="admin-btn admin-btn--danger-text"
            @click="emit('delete-assignment', item)"
          >
            Видалити
          </button>
        </div>
      </div>
    </div>
  </div>
</template>