<script setup>
import { ref, onMounted, onBeforeUnmount } from 'vue';
import StudentView from './views/StudentView.vue';
import AdminView from './views/AdminView.vue';

function getRouteFromPath() {
  const path = window.location.pathname || '/';
  return path.startsWith('/admin') ? 'admin' : 'student';
}

const currentRoute = ref(getRouteFromPath());

function handlePopState() {
  currentRoute.value = getRouteFromPath();
}

onMounted(() => {
  window.addEventListener('popstate', handlePopState);
});

onBeforeUnmount(() => {
  window.removeEventListener('popstate', handlePopState);
});
</script>

<template>
  <div class="min-h-screen bg-slate-100 text-slate-900 flex flex-col">
    <main class="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-6">
      <AdminView v-if="currentRoute === 'admin'" />
      <StudentView v-else />
    </main>
  </div>
</template>