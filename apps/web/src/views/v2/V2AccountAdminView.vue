<template>
  <div class="page-stack accounts">
    <div class="section-head">
      <div>
        <h1>账号管理</h1>
        <p>账号可兼任多个门店岗位。同店角色权限合并，跨店切换后分别生效。</p>
      </div>
      <n-space>
        <n-button :loading="loading" @click="load">刷新</n-button>
        <n-button
          type="primary"
          :disabled="!data || loading"
          @click="tab === 'accounts' ? edit('create') : edit('post')"
          >{{ tab === 'accounts' ? '开通账号' : '新增岗位' }}</n-button
        >
      </n-space>
    </div>
    <n-card :bordered="false">
      <n-tabs :value="tab" @update:value="changeTab">
        <n-tab name="accounts">登录账号</n-tab
        ><n-tab name="posts">门店岗位</n-tab>
      </n-tabs>
      <div class="filters">
        <n-input
          v-model:value="query"
          clearable
          :placeholder="
            tab === 'accounts' ? '搜索姓名、手机号或员工编号' : '搜索岗位或角色'
          "
        />
        <n-select
          v-model:value="store"
          filterable
          clearable
          :options="stores"
          placeholder="全部门店"
        />
        <n-select
          v-if="tab === 'accounts'"
          v-model:value="status"
          clearable
          :options="statusOptions"
          placeholder="全部状态"
        />
      </div>
      <n-alert v-if="error" type="error"
        >{{ error }} <n-button text @click="load">重试</n-button></n-alert
      >
      <p v-if="loading">正在读取账号和门店岗位…</p>
      <template v-if="data">
        <template v-if="tab === 'accounts'">
          <div class="hint">
            共 {{ accounts.length }} 个账号 ·
            {{ accounts.filter((a) => a.status === 'ACTIVE').length }} 个启用
          </div>
          <div v-for="a in accounts" :key="a.id" class="entry">
            <div>
              <strong>{{ a.displayName }}</strong>
              <n-tag
                size="small"
                :bordered="false"
                :type="a.status === 'ACTIVE' ? 'success' : 'default'"
                >{{ labels[a.status] }}</n-tag
              >
              <small
                >{{ a.username }} ·
                {{ a.employee?.employeeNo || '独立账号' }}</small
              >
            </div>
            <div>
              <div v-if="!a.usesStorePosts">
                原授权 ·
                {{
                  a.roles.map((r) => r.role.name).join('、') || '未配置账号角色'
                }}
              </div>
              <div v-else-if="!a.postBindings.length">未绑定岗位</div>
              <div v-for="binding in a.postBindings" :key="binding.postId">
                {{ postLabel(binding.postId) }}
              </div>
              <small>{{
                a.mustChangePassword
                  ? '下次登录需改密'
                  : a.lastLoginAt
                    ? '最近登录 ' +
                      new Date(a.lastLoginAt).toLocaleString('zh-CN')
                    : '尚未登录'
              }}</small>
            </div>
            <div v-if="protectedAccount(a)" class="hint">系统保护</div>
            <n-space v-else class="actions">
              <n-button secondary @click="edit('bindings', a)"
                >绑定岗位</n-button
              >
              <n-button @click="edit('profile', a)">编辑</n-button>
              <n-button
                :type="a.status === 'ACTIVE' ? 'error' : 'primary'"
                text
                @click="edit('status', a)"
                >{{ a.status === 'ACTIVE' ? '停用' : '启用' }}</n-button
              >
            </n-space>
          </div>
        </template>
        <template v-else>
          <div class="hint">
            共 {{ posts.length }} 个岗位 ·
            每个岗位关联一个角色。这里的调整不影响薪资和排班。
          </div>
          <div v-for="p in posts" :key="p.id" class="entry">
            <div>
              <strong>{{ p.name }}</strong>
              <n-tag
                size="small"
                :bordered="false"
                :type="usable(p) ? 'success' : 'default'"
                >{{ usable(p) ? '启用' : '已失效' }}</n-tag
              >
              <small>{{ storeName(p.storeId) }}</small>
            </div>
            <div>
              {{ roleName(p.roleId)
              }}<small>已绑定 {{ p._count.accounts }} 个账号</small>
            </div>
            <n-button
              class="actions"
              secondary
              @click="edit('post', undefined, p)"
              >编辑岗位</n-button
            >
          </div>
        </template>
        <n-empty
          v-if="
            !loading &&
            !error &&
            !(tab === 'accounts' ? accounts : posts).length
          "
          :description="
            query || store || status
              ? '没有符合筛选条件的记录'
              : tab === 'accounts'
                ? '暂无账号，请先开通账号'
                : '暂无岗位，请先新增门店岗位'
          "
        />
      </template>
    </n-card>
    <n-modal
      v-model:show="visible"
      preset="card"
      class="bc-modal-md"
      :title="title"
      :closable="!saving"
      :mask-closable="false"
      :close-on-esc="!saving"
      content-style="max-height:calc(100dvh - 210px);overflow-y:auto"
      @after-leave="password = ''"
    >
      <n-form label-placement="top" :disabled="saving">
        <p v-if="selected" class="identity">
          {{ selected.displayName }} · {{ selected.username }}
        </p>
        <template v-if="mode === 'post'">
          <n-form-item label="所属门店"
            ><n-select
              v-model:value="storeId"
              filterable
              :disabled="!!post"
              :options="stores"
              placeholder="选择门店"
          /></n-form-item>
          <n-form-item label="岗位名称"
            ><n-input
              v-model:value="name"
              :maxlength="80"
              placeholder="例如 值班店长"
          /></n-form-item>
          <n-form-item label="授权角色"
            ><n-select
              v-model:value="roleId"
              filterable
              :options="roles"
              placeholder="选择角色"
          /></n-form-item>
          <p class="hint">
            仅授予门店内权限。系统管理、全店授权和工资批次权限不随岗位下发。
          </p>
          <p v-if="roleId" class="hint">
            生效权限 ·
            {{
              data?.roles.find((r) => r.id === roleId)?.actions?.join('、') ||
              '无门店功能权限'
            }}
          </p>
          <n-checkbox v-model:checked="enabled">启用岗位</n-checkbox>
          <p v-if="post" class="hint">
            此岗位已绑定
            {{
              post._count.accounts
            }}
            个账号。修改角色或启停岗位会立即更新这些账号在本店的权限。
          </p>
        </template>
        <template v-if="mode === 'create' || mode === 'profile'">
          <n-form-item v-if="mode === 'create'" label="关联员工（可选）"
            ><n-select
              v-model:value="employeeId"
              filterable
              clearable
              :options="employees"
              placeholder="搜索未开户员工，留空建立独立账号"
              @update:value="fillEmployee"
          /></n-form-item>
          <n-form-item label="显示名称"
            ><n-input v-model:value="name" :maxlength="80"
          /></n-form-item>
          <n-form-item label="登录手机号"
            ><n-input
              v-model:value="username"
              :maxlength="11"
              placeholder="11 位手机号"
          /></n-form-item>
          <n-form-item
            :label="mode === 'create' ? '初始密码' : '重置密码（留空不修改）'"
            ><n-input
              v-model:value="password"
              type="password"
              autocomplete="new-password"
              placeholder="至少 8 位，下次登录须修改"
          /></n-form-item>
          <p v-if="mode === 'profile'" class="hint">
            修改登录手机号或密码会使已有会话失效，账号启停状态保持不变。
          </p>
        </template>
        <template v-if="mode === 'bindings' || mode === 'create'">
          <n-form-item label="门店岗位（可多选）"
            ><n-select
              v-model:value="postIds"
              filterable
              multiple
              clearable
              :options="postOptions"
              placeholder="搜索门店或岗位"
          /></n-form-item>
          <p class="hint">
            未绑定岗位时可登录，无门店岗位权限。请在「门店岗位」页签维护可选岗位。
          </p>
          <n-alert v-if="selected && !selected.usesStorePosts" type="warning"
            >保存后将停用此账号的原授权，只按所选岗位授权。请核对所有门店和兼岗。</n-alert
          >
          <p v-if="selected" class="hint">保存后该账号需重新登录。</p>
        </template>
        <n-alert
          v-if="mode === 'status'"
          :type="enabled ? 'info' : 'warning'"
          >{{
            enabled
              ? '启用后恢复登录，沿用当前授权。'
              : '停用后立即撤销登录会话。员工档案、岗位绑定和历史记录均保留。'
          }}</n-alert
        >
        <n-alert v-if="formError" type="error">{{ formError }}</n-alert>
      </n-form>
      <template #footer>
        <n-space justify="end">
          <n-button :disabled="saving" @click="visible = false">取消</n-button>
          <n-button
            :type="mode === 'status' && !enabled ? 'error' : 'primary'"
            :loading="saving"
            @click="save"
            >{{
              mode === 'status'
                ? '确认' + title
                : mode === 'bindings' && !selected?.usesStorePosts
                  ? '切换为岗位授权'
                  : '保存'
            }}</n-button
          >
        </n-space>
      </template>
    </n-modal>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { NTab, NTabs, useMessage } from 'naive-ui';
import { NSelect } from '@/components/Select';
import { useAuthStore } from '@/stores/auth';
import {
  getCatalog,
  saveEntry,
  type Catalog,
  type Account,
  type Post
} from '@/api/account-admin';

const message = useMessage();
const auth = useAuthStore();
const data = ref<Catalog>();
const loading = ref(false),
  saving = ref(false),
  visible = ref(false);
const error = ref(''),
  formError = ref('');
const tab = ref<'accounts' | 'posts'>('accounts');
const store = ref<string | null>(null),
  status = ref<string | null>(null),
  query = ref('');
const labels = { ACTIVE: '启用', DISABLED: '停用', LOCKED: '锁定' };
const statusOptions = Object.entries(labels).map(([value, label]) => ({
  value,
  label
}));
const options = (rows?: { id: string; name: string }[]) =>
  rows?.map((r) => ({ label: r.name, value: r.id })) ?? [];
const stores = computed(() => options(data.value?.stores));
const roles = computed(() => options(data.value?.roles));
const employees = computed(() =>
  data.value?.employees.map((e) => ({
    label: e.name + ' · ' + e.employeeNo,
    value: e.id
  }))
);
const storeName = (id: string) =>
  stores.value.find((s) => s.value === id)?.label ?? '门店不可用';
const roleName = (id: string) =>
  roles.value.find((r) => r.value === id)?.label ?? '角色不可用';
const usable = (p: Post) =>
  p.enabled && roles.value.some((r) => r.value === p.roleId);
const postMap = computed(
  () => new Map(data.value?.posts.map((p) => [p.id, p]))
);
function postLabel(id: string) {
  const p = postMap.value.get(id);
  return p
    ? [storeName(p.storeId), p.name, roleName(p.roleId)].join(' / ') +
        (usable(p) ? '' : '（已失效）')
    : '岗位已不可用';
}
const postOptions = computed(() => [
  ...(data.value?.posts
    .filter(usable)
    .map((p) => ({ value: p.id, label: postLabel(p.id) })) ?? []),
  ...invalidPosts.value.map((id) => ({ value: id, label: postLabel(id) }))
]);
const invalidPosts = computed(() =>
  postIds.value.filter((id) => {
    const p = postMap.value.get(id);
    return !p || !usable(p);
  })
);
const protectedAccount = (a: Account) =>
  a.id === auth.user?.id || a.roles.some((r) => r.role.code === 'super_admin');
const matches = (text: string) =>
  text.toLowerCase().includes(query.value.trim().toLowerCase());
const accounts = computed(
  () =>
    data.value?.accounts.filter(
      (a) =>
        (!status.value || status.value === a.status) &&
        (!store.value ||
          a.postBindings.some(
            (b) => postMap.value.get(b.postId)?.storeId === store.value
          )) &&
        matches(
          [
            a.displayName,
            a.username,
            a.employee?.name,
            a.employee?.employeeNo
          ].join(' ')
        )
    ) ?? []
);
const posts = computed(
  () =>
    data.value?.posts.filter(
      (p) =>
        (!store.value || store.value === p.storeId) &&
        matches(p.name + ' ' + roleName(p.roleId))
    ) ?? []
);
function changeTab(value: 'accounts' | 'posts') {
  tab.value = value;
  query.value = '';
  status.value = null;
}
async function load() {
  if (loading.value) return;
  loading.value = true;
  error.value = '';
  try {
    data.value = await getCatalog();
  } catch (e) {
    error.value = e instanceof Error ? e.message : '读取失败，请重试';
  } finally {
    loading.value = false;
  }
}
const mode = ref<'post' | 'create' | 'profile' | 'bindings' | 'status'>(
  'create'
);
const selected = ref<Account>(),
  post = ref<Post>();
const name = ref(''),
  username = ref(''),
  password = ref('');
const employeeId = ref<string | null>(null),
  storeId = ref<string | null>(null),
  roleId = ref<string | null>(null);
const postIds = ref<string[]>([]),
  enabled = ref(true);
const title = computed(
  () =>
    ({
      post: post.value ? '编辑岗位' : '新增岗位',
      create: '开通账号',
      profile: '编辑账号',
      bindings: '绑定岗位',
      status: enabled.value ? '启用账号' : '停用账号'
    })[mode.value]
);
function edit(action: typeof mode.value, account?: Account, position?: Post) {
  if (loading.value || saving.value) return;
  mode.value = action;
  selected.value = account;
  post.value = position;
  formError.value = password.value = '';
  name.value = account?.displayName ?? position?.name ?? '';
  username.value = account?.username ?? '';
  employeeId.value = null;
  storeId.value = position?.storeId ?? store.value;
  roleId.value = position?.roleId ?? null;
  enabled.value = position?.enabled ?? account?.status !== 'ACTIVE';
  postIds.value = account?.postBindings.map((b) => b.postId) ?? [];
  visible.value = true;
}
function fillEmployee(id: string | null) {
  const employee = data.value?.employees.find((e) => e.id === id);
  username.value = employee?.phone ?? '';
  name.value = employee?.name ?? '';
}
async function save() {
  if (saving.value) return;
  formError.value = '';
  const body: Record<string, unknown> = {
    updatedAt: selected.value?.updatedAt ?? post.value?.updatedAt
  };
  if (mode.value === 'post') {
    if (!storeId.value || !name.value.trim() || !roleId.value)
      return (formError.value = '请填写门店、岗位名称和角色');
    Object.assign(body, {
      storeId: storeId.value,
      roleId: roleId.value,
      name: name.value.trim(),
      enabled: enabled.value
    });
  }
  if (mode.value === 'create' || mode.value === 'profile') {
    if (!name.value.trim() || !/^1[3-9]\d{9}$/.test(username.value))
      return (formError.value = '请输入显示名称和有效登录手机号');
    if (
      (mode.value === 'create' || password.value) &&
      (password.value.length < 8 ||
        !password.value.trim() ||
        new TextEncoder().encode(password.value).length > 72)
    )
      return (formError.value = '密码至少 8 位，最多 72 字节');
    Object.assign(body, {
      displayName: name.value.trim(),
      username: username.value,
      password: password.value || undefined,
      employeeId: employeeId.value ?? undefined
    });
  }
  if (mode.value === 'create' || mode.value === 'bindings') {
    if (invalidPosts.value.length)
      return (formError.value = '请移除已失效的岗位后再保存');
    body.postIds = postIds.value;
  }
  if (mode.value === 'status')
    body.status = enabled.value ? 'ACTIVE' : 'DISABLED';
  saving.value = true;
  try {
    await saveEntry(
      mode.value === 'post' ? 'posts' : 'accounts',
      body,
      selected.value?.id ?? post.value?.id
    );
    visible.value = false;
    message.success(title.value + '成功');
    await load();
  } catch (e) {
    formError.value = e instanceof Error ? e.message : '保存失败，请重试';
  } finally {
    saving.value = false;
  }
}
onMounted(load);
</script>

<style scoped>
.accounts {
  min-width: 0;
}
.filters,
.entry {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.35fr) auto;
  align-items: center;
  gap: 16px;
}
.filters {
  grid-template-columns: minmax(0, 320px) minmax(0, 240px) minmax(0, 160px);
  margin: 16px 0;
}
.entry {
  border-top: 1px solid var(--bc-border);
  padding: 16px 0;
  overflow-wrap: anywhere;
}
.entry strong {
  margin-right: 8px;
}
.entry small,
.hint {
  display: block;
  color: var(--bc-muted);
  font-size: 13px;
  line-height: 1.7;
  margin: 4px 0 8px;
}
.identity {
  font-weight: 600;
  margin-bottom: 16px;
}
.actions {
  justify-self: end;
  align-items: center;
}
@media (max-width: 1199px) {
  .entry {
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .actions {
    grid-column: 1 / -1;
    justify-self: start;
  }
}
@media (max-width: 767px) {
  .filters,
  .entry {
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
  }
  .entry :deep(.n-button) {
    min-height: 44px;
  }
}
</style>
