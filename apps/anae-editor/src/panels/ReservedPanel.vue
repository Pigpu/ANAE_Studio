<script setup lang="ts">
defineProps<{
  phase: string;
  badgeText: string;
  title: string;
  description?: string;
  previewTabs?: readonly string[];
}>();
</script>

<template>
  <div class="reserved-panel">
    <span class="reserved-badge" :data-phase="phase">{{ badgeText }}</span>
    <h3 class="reserved-title">{{ title }}</h3>
    <p v-if="description" class="reserved-desc">{{ description }}</p>
    <div v-if="previewTabs && previewTabs.length > 0" class="reserved-tabs" aria-hidden="true">
      <span v-for="(tab, idx) in previewTabs" :key="tab" class="reserved-tab-chip" :class="{ active: idx === 0 }">
        {{ tab }}
      </span>
    </div>
    <slot></slot>
  </div>
</template>

<style scoped>
.reserved-panel {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
  padding: 16px;
  border: 1px solid var(--anae-border-subtle);
  border-radius: var(--anae-radius-md);
  background: var(--anae-bg-card);
  box-shadow: var(--anae-glass-rim-subtle), 0 8px 24px rgba(0, 0, 0, 0.16);
  backdrop-filter: var(--anae-glass-blur);
}

.reserved-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid var(--anae-border-default);
  background: var(--anae-bg-control);
  color: var(--anae-accent-primary);
  font-family: var(--anae-font-mono);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.reserved-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--anae-text-primary);
}

.reserved-desc {
  font-size: 12px;
  line-height: 1.6;
  color: var(--anae-text-secondary);
}

.reserved-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 2px;
}

.reserved-tab-chip {
  padding: 3px 9px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-well);
  color: var(--anae-text-muted);
  font-size: 11px;
}

.reserved-tab-chip.active {
  border-color: var(--anae-glass-pill-border);
  background: var(--anae-glass-pill-active);
  color: var(--anae-text-primary);
  box-shadow: var(--anae-glass-rim-subtle);
}
</style>
