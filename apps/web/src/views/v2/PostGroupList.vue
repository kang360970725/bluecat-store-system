<template>
  <div class="post-list">
    <div v-if="groups.length" class="column-labels post-line">
      <span>岗位名称</span><span>授权角色</span><span>适用门店</span
      ><span>操作</span>
    </div>
    <div v-for="group in groups" :key="group.key" class="group">
      <div class="post-line">
        <strong>{{ group.name }}</strong>
        <span class="role">{{ group.role }}</span>
        <button
          class="coverage"
          :disabled="disabled"
          :aria-label="
            group.name + '，适用 ' + group.activeStores.size + ' 家门店'
          "
          :aria-expanded="selected === group && scope === 'active'"
          @click="open(group, 'active', $event)"
        >
          <span class="compact">适用 </span>{{ group.activeStores.size }} 家
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="m4 6 4 4 4-4" />
          </svg>
        </button>
        <button
          class="manage"
          :disabled="disabled"
          :aria-expanded="selected === group && scope !== 'active'"
          @click="open(group, 'all', $event)"
        >
          {{
            selected === group && scope !== 'active' ? '收起列表' : '管理门店'
          }}
        </button>
      </div>
      <section
        v-if="selected === group"
        class="stores"
        :aria-label="group.name + '的门店'"
      >
        <div class="tools">
          <n-input v-model:value="search" clearable placeholder="搜索门店" />
          <n-button
            v-if="group.byStore.size < stores.length"
            secondary
            type="primary"
            :disabled="disabled"
            @click="emit('add', group, null)"
            >补齐全部门店</n-button
          >
        </div>
        <div role="group" aria-label="门店范围" class="scopes">
          <button
            v-for="item in scopes"
            :key="item.value"
            :aria-pressed="scope === item.value"
            @click="scope = item.value"
          >
            {{ item.label }} {{ item.count }}
          </button>
        </div>
        <div v-for="row in rows" :key="row.id" class="store-line">
          <div>
            <strong>{{ row.name }}</strong>
            <small v-if="row.post"
              >{{ row.role }} · {{ row.post._count.accounts }} 个账号</small
            >
          </div>
          <span :class="{ active: row.active }">{{ row.status }}</span>
          <button
            v-if="row.post"
            :disabled="disabled"
            @click="emit('edit', row.post)"
          >
            编辑
          </button>
          <button
            v-else
            :disabled="disabled"
            @click="emit('add', group, row.id)"
          >
            添加
          </button>
        </div>
        <p v-if="!rows.length">
          {{
            search.trim()
              ? '未找到匹配的门店'
              : scope === 'active'
                ? '暂无适用门店，可切换到全部门店进行管理'
                : '暂无需要调整的门店'
          }}
        </p>
        <button class="collapse" @click="collapse($event)">收起列表</button>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import type { Catalog, Post } from '@/api/account-admin';
import type { PostGroup } from './post-groups';

const props = defineProps<{
  groups: PostGroup[];
  stores: Catalog['stores'];
  roles: Catalog['roles'];
  disabled: boolean;
  store: string | null;
}>();
const emit = defineEmits<{
  edit: [post: Post];
  add: [group: PostGroup, storeId: string | null];
}>();
const expanded = ref<string | null>(null);
const selected = computed(() =>
  props.groups.find((g) => g.key === expanded.value)
);
const search = ref('');
const scope = ref<'active' | 'other' | 'all'>('all');
function revealHeading(event: MouseEvent, focus = false) {
  const heading = (event.currentTarget as HTMLElement)
    .closest('.group')
    ?.querySelector<HTMLElement>('.post-line');
  nextTick(() => {
    if (focus) heading?.querySelector('button')?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: 'nearest' });
  });
}
function collapse(event: MouseEvent) {
  expanded.value = null;
  revealHeading(event, true);
}
function open(group: PostGroup, next: 'active' | 'all', event: MouseEvent) {
  const close =
    selected.value === group &&
    (next === 'active' ? scope.value === 'active' : scope.value !== 'active');
  expanded.value = close ? null : group.key;
  search.value = '';
  scope.value = next;
  revealHeading(event);
}
watch(selected, (g) => {
  if (!g) expanded.value = null;
});
const scopes = computed(() => {
  const count = selected.value?.activeStores.size ?? 0;
  return [
    { value: 'all', label: '全部', count: props.stores.length },
    { value: 'active', label: '适用', count },
    { value: 'other', label: '未适用', count: props.stores.length - count }
  ] as const;
});
const rows = computed(() => {
  const group = selected.value;
  if (!group) return [];
  const roles = new Map(props.roles.map((r) => [r.id, r.name]));
  const term = search.value.trim().toLowerCase();
  return props.stores
    .filter((s) => s.name.toLowerCase().includes(term))
    .map((s) => {
      const post = group.byStore.get(s.id);
      const role = post && roles.get(post.roleId);
      const active = group.activeStores.has(s.id);
      const status = !post
        ? '未添加'
        : !post.enabled
          ? '已停用'
          : !role
            ? '角色失效'
            : '已启用';
      return { ...s, post, role: role ?? '角色不可用', active, status };
    })
    .filter(
      (s) => scope.value === 'all' || s.active === (scope.value === 'active')
    )
    .sort(
      (a, b) => Number(b.id === props.store) - Number(a.id === props.store)
    );
});
</script>

<style scoped>
.post-list {
  overflow-wrap: anywhere;
  font-variant-numeric: tabular-nums;
}
.post-line,
.store-line {
  display: grid;
  align-items: center;
  gap: 12px;
}
.post-line {
  grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr) 104px 88px;
  padding: 10px 12px;
  scroll-margin-top: 68px;
}
.column-labels {
  background: #f4f7fb;
  font-size: 13px;
  color: var(--bc-muted);
  border-radius: 10px;
}
.column-labels span:nth-child(n + 3) {
  text-align: center;
}
.group + .group {
  border-top: 1px solid var(--bc-border);
}
.group strong {
  color: var(--bc-text);
  font-size: 15px;
}
button {
  min-height: 44px;
  color: var(--bc-primary);
  border-radius: 10px;
  cursor: pointer;
  font-weight: 500;
}
button:disabled {
  opacity: 0.6;
  cursor: wait;
}
button:focus-visible {
  outline: 2px solid var(--bc-primary);
  outline-offset: -2px;
}
button:hover,
button:active,
.manage[aria-expanded='true'] {
  background: #eff6ff;
}
.manage {
  color: #334155;
  border: 1px solid var(--bc-border);
  min-height: 38px;
}
.coverage {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  font-weight: 600;
}
.coverage svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.coverage[aria-expanded='true'] svg {
  transform: rotate(180deg);
}
.compact {
  display: none;
}
.stores {
  padding: 16px 20px 4px;
  background: #f4f7fb;
  border-radius: 12px;
  margin-bottom: 12px;
}
.tools,
.scopes {
  display: flex;
  align-items: center;
  gap: 8px;
}
.tools :deep(.n-input) {
  flex: 1;
  min-width: 0;
  max-width: 360px;
  --n-height: 44px !important;
}
.tools {
  justify-content: space-between;
}
.scopes {
  margin: 8px 0;
  gap: 4px;
}
.scopes button {
  padding: 0 12px;
  color: #475569;
  font-size: 13px;
}
.scopes button[aria-pressed='true'] {
  color: #1d4ed8;
  background: #dbeafe;
  font-weight: 600;
}
.store-line {
  grid-template-columns: 1fr auto 52px;
  padding: 10px 0;
  border-top: 1px solid var(--bc-border);
}
.store-line small {
  display: block;
  color: var(--bc-muted);
  font-size: 13px;
}
.store-line span {
  color: #52647c;
  font-size: 13px;
}
.store-line .active {
  color: #087759;
}
.stores p,
.collapse {
  text-align: center;
  color: var(--bc-muted);
  padding: 12px 0;
  width: 100%;
}
.collapse {
  border-top: 1px solid var(--bc-border);
  border-radius: 0;
}
@media (max-width: 767px) {
  .column-labels {
    display: none;
  }
  .post-line {
    grid-template-columns: minmax(0, 1fr) auto auto;
    gap: 0 12px;
    padding: 12px 16px;
  }
  .group strong {
    font-size: 16px;
  }
  .role {
    grid-column: 1;
    grid-row: 2;
    color: var(--bc-muted);
    font-size: 13px;
  }
  .coverage {
    grid-column: 2;
    grid-row: 1 / 3;
    font-size: 13px;
    gap: 2px;
  }
  .compact {
    display: inline;
  }
  .manage {
    grid-column: 3;
    grid-row: 1 / 3;
    border: none;
    min-height: 44px;
    font-size: 13px;
    padding: 0 4px;
  }
  .stores {
    border-radius: 0;
    padding: 12px 16px 0;
    margin: 0;
  }
  .store-line {
    gap: 8px;
    grid-template-columns: 1fr auto 44px;
  }
  .store-line strong {
    font-size: 14px;
  }
  .scopes button {
    padding: 0 6px;
    flex: 1;
  }
  .tools :deep(.n-button) {
    padding: 0 10px;
    height: 44px;
  }
}
</style>
