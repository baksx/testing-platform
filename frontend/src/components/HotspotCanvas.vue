<script setup>
import { ref } from 'vue';
import '../styles/hotspot.css';

const props = defineProps({
  imageUrl: { type: String, required: true },
  modelValue: { type: Object, default: null }
});

const emit = defineEmits(['update:modelValue']);
const imgRef = ref(null);
const isDragging = ref(false);

function updateCoordsFromPointer(event) {
  if (!imgRef.value) return;
  const rect = imgRef.value.getBoundingClientRect();
  if (!rect.width || !rect.height) return;

  const rawX = ((event.clientX - rect.left) / rect.width) * 100;
  const rawY = ((event.clientY - rect.top) / rect.height) * 100;

  const x = Number(Math.max(0, Math.min(100, rawX)).toFixed(2));
  const y = Number(Math.max(0, Math.min(100, rawY)).toFixed(2));

  emit('update:modelValue', { x, y });
}

function handlePointerDown(event) {
  isDragging.value = true;
  event.currentTarget.setPointerCapture?.(event.pointerId);
  updateCoordsFromPointer(event);
}

function handlePointerMove(event) {
  if (!isDragging.value) return;
  updateCoordsFromPointer(event);
}

function handlePointerUp(event) {
  if (!isDragging.value) return;
  isDragging.value = false;
  if (event.currentTarget?.hasPointerCapture?.(event.pointerId)) {
    event.currentTarget.releasePointerCapture(event.pointerId);
  }
}
</script>

<template>
  <div class="hc-wrapper">
    <div
      class="hc-canvas"
      @pointerdown="handlePointerDown"
      @pointermove="handlePointerMove"
      @pointerup="handlePointerUp"
      @pointercancel="handlePointerUp"
    >
      <img
        ref="imgRef"
        :src="imageUrl"
        alt="Зображення до завдання"
        class="hc-image"
        draggable="false"
      />
      <span
        v-if="modelValue && typeof modelValue.x === 'number' && typeof modelValue.y === 'number'"
        class="hc-marker"
        :style="{ left: `${modelValue.x}%`, top: `${modelValue.y}%` }"
      />
    </div>
    <p class="hc-coords-text">
      {{
        modelValue && typeof modelValue.x === 'number'
          ? `Обрано координати: X=${modelValue.x}%, Y=${modelValue.y}%`
          : 'Натисніть або проведіть по потрібній ділянці зображення.'
      }}
    </p>
  </div>
</template>