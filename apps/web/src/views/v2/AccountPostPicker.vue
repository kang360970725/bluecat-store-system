<template>
  <section class="picker" aria-label="门店岗位（可多选）">
    <div class="picker-head">
      <strong>门店岗位</strong>
      <button
        v-if="selected.length"
        type="button"
        :aria-pressed="onlySelected"
        @click="onlySelected = !onlySelected"
      >
        {{ onlySelected ? '查看全部' : '只看已选' }} · {{ selected.length }}
      </button>
      <span v-else>可多选</span>
    </div>
    <n-input
      v-if="options.length > 5 || query"
      v-model:value="query"
      clearable
      placeholder="搜索门店、岗位或角色"
    />
    <p v-if="!groups.length" class="empty">
      {{
        query
          ? '没有符合条件的岗位'
          : '暂无可用岗位，请先在「门店岗位」中新增。'
      }}
    </p>
    <div v-for="group in groups" :key="group.id" class="store-block">
      <h3>{{ group.name }}</h3>
      <label v-for="option in group.items" :key="option.id">
        <input
          v-model="selected"
          type="checkbox"
          :value="option.id"
          :disabled="disabled"
        />
        <span>{{ option.name }}</span>
        <small :class="{ invalid: option.invalid }">{{
          option.invalid ? '已失效，请移除' : option.role
        }}</small>
      </label>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';

type Item = {
  id: string;
  name: string;
  storeId: string;
  store: string;
  role: string;
  invalid: boolean;
};
const props = defineProps<{ options: Item[]; disabled: boolean }>();
const selected = defineModel<string[]>({ required: true });
const query = ref('');
const onlySelected = ref(false);
watch(
  () => selected.value.length,
  (count) => {
    if (!count) onlySelected.value = false;
  }
);
const groups = computed(() => {
  const byStore = new Map<
    string,
    { id: string; name: string; items: Item[] }
  >();
  const search = query.value.trim().toLowerCase();
  for (const item of props.options) {
    if (onlySelected.value && !selected.value.includes(item.id)) continue;
    if (
      ![item.store, item.name, item.role]
        .join(' ')
        .toLowerCase()
        .includes(search)
    )
      continue;
    const group = byStore.get(item.storeId) ?? {
      id: item.storeId,
      name: item.store,
      items: [] as Item[]
    };
    group.items.push(item);
    byStore.set(item.storeId, group);
  }
  return [...byStore.values()];
});
</script>

<style scoped>
.picker {
  margin: 4px 0 14px;
}
.picker-head,
label {
  display: flex;
  align-items: center;
  gap: 10px;
}
.picker-head {
  justify-content: space-between;
  min-height: 44px;
}
.picker-head button {
  color: var(--bc-primary);
  min-height: 44px;
}
.picker-head span,
label small,
.empty {
  color: var(--bc-muted);
  font-size: 13px;
}
.store-block {
  margin: 12px 0;
  border-radius: 14px;
  background: #f4f7fb;
  padding: 12px 14px 4px;
}
.store-block h3 {
  font-weight: 600;
  color: #334155;
  font-size: 13px;
  line-height: 20px;
}
label {
  min-height: 48px;
  cursor: pointer;
}
label + label {
  border-top: 1px solid var(--bc-border);
}
label span {
  font-weight: 600;
  flex: 1;
}
label small {
  max-width: 48%;
  text-align: right;
}
label .invalid {
  color: #b42318;
}
input {
  width: 20px;
  height: 20px;
  flex: none;
  accent-color: var(--bc-primary);
}
.empty {
  margin: 12px 0;
}
</style>
