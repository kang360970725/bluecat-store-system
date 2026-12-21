<template>
  <div class="page-stack accounts">
    <div v-if="!mobile" class="section-head">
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
    <div v-if="mobile" class="mobile-tools">
      <div class="mobile-switch">
        <div class="segments" role="group" aria-label="管理内容">
          <button
            :aria-pressed="tab === 'accounts'"
            @click="changeTab('accounts')"
          >
            登录账号
          </button>
          <button :aria-pressed="tab === 'posts'" @click="changeTab('posts')">
            门店岗位
          </button>
        </div>
        <n-button
          type="primary"
          :disabled="!data || loading"
          @click="tab === 'accounts' ? edit('create') : edit('post')"
        >
          <svg class="glyph" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
          {{ tab === 'accounts' ? '开通账号' : '新增岗位' }}
        </n-button>
      </div>
      <div class="mobile-search">
        <n-input
          v-model:value="query"
          clearable
          :placeholder="
            tab === 'accounts' ? '搜索姓名、手机号或员工编号' : '搜索岗位或角色'
          "
        >
          <template #prefix
            ><svg class="glyph" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="10.5" cy="10.5" r="7" />
              <path d="m16 16 5 5" /></svg
          ></template>
        </n-input>
        <button
          class="filter-trigger"
          :class="{ active: store || status }"
          :aria-expanded="filtersOpen"
          @click="filtersOpen = !filtersOpen"
        >
          <svg class="glyph" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 7h8m5 0h5M3 17h4m5 0h9" />
            <circle cx="13.5" cy="7" r="2.5" />
            <circle cx="9.5" cy="17" r="2.5" /></svg
          >筛选
        </button>
      </div>
      <div v-if="filtersOpen" class="filter-fields">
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
      <div v-else-if="store || status" class="applied">
        <button v-if="store" @click="store = null">
          {{ storeName(store) }} ×
        </button>
        <button v-if="status" @click="status = null">
          {{ statusOptions.find((o) => o.value === status)?.label }} ×
        </button>
      </div>
      <div class="list-summary">
        <span v-if="loading">正在刷新…</span>
        <span v-else-if="!data">暂无可用数据</span>
        <span v-else-if="tab === 'accounts'"
          >共 {{ accounts.length }} 个账号 ·
          {{ accounts.filter((a) => a.status === 'ACTIVE').length }}
          个启用</span
        >
        <span v-else
          >共 {{ groups.length }} 种岗位{{
            store ? ' · 数量按全部门店统计' : ''
          }}</span
        >
        <button :disabled="loading" @click="load">
          <svg class="glyph" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M20 10a8 8 0 1 0-.7 6M20 4v6h-6" /></svg
          >刷新
        </button>
      </div>
    </div>
    <n-card
      :bordered="false"
      :content-style="mobile ? 'padding:0' : undefined"
      class="results"
    >
      <template v-if="!mobile">
        <n-tabs :value="tab" @update:value="changeTab">
          <n-tab name="accounts">登录账号</n-tab
          ><n-tab name="posts">门店岗位</n-tab>
        </n-tabs>
        <div class="filters">
          <n-input
            v-model:value="query"
            clearable
            :placeholder="
              tab === 'accounts'
                ? '搜索姓名、手机号或员工编号'
                : '搜索岗位或角色'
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
      </template>
      <n-alert
        v-if="tab === 'posts' && batch"
        class="batch-result"
        :type="batch.created.length ? 'success' : 'info'"
        closable
        @close="batch = null"
      >
        <div role="status">
          「{{ batch.name }}」新增 {{ batch.created.length }} 家，跳过
          {{ batch.skipped.length }} 家。
        </div>
        <details v-if="batch.skipped.length">
          <summary>查看已有同名岗位的门店</summary>
          {{ batch.skipped.map((s) => s.name).join('、') }}
        </details>
      </n-alert>
      <n-alert v-if="error" type="error"
        >{{ error }} <n-button text @click="load">重试</n-button></n-alert
      >
      <p v-if="loading && !mobile">正在读取账号和门店岗位…</p>
      <template v-if="data">
        <template v-if="tab === 'posts'">
          <div v-if="!mobile" class="hint">
            共 {{ groups.length }} 种岗位 · 点击适用门店数量查看列表。{{
              store ? '数量按全部门店统计。' : ''
            }}
          </div>
          <PostGroupList
            :groups="groups"
            :stores="data.stores"
            :roles="data.roles"
            :disabled="loading || saving"
            :store="store"
            @edit="edit('post', undefined, $event)"
            @add="addToStores"
          />
        </template>
        <template v-else-if="mobile">
          <button
            v-for="a in accounts"
            :key="a.id"
            class="contact"
            :disabled="loading"
            @click="edit('details', a)"
          >
            <span aria-hidden="true" class="avatar" :class="avatarTone(a)">{{
              Array.from(a.displayName)[0]
            }}</span>
            <span class="contact-copy">
              <span class="contact-heading"
                ><strong>{{ a.displayName }}</strong>
                <span class="state" :class="{ live: a.status === 'ACTIVE' }">{{
                  labels[a.status]
                }}</span>
              </span>
              <span class="phone"
                >{{ a.username
                }}{{ a.mustChangePassword ? ' · 下次登录需改密' : '' }}</span
              >
              <span class="assignment">{{ summary(a) }}</span>
            </span>
            <svg class="glyph arrow" viewBox="0 0 24 24" aria-hidden="true">
              <path d="m9 6 6 6-6 6" />
            </svg>
          </button>
        </template>
        <template v-else>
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
              <n-button @click="edit('reset', a)">重置密码</n-button>
              <n-button
                :type="a.status === 'ACTIVE' ? 'error' : 'primary'"
                text
                @click="edit('status', a)"
                >{{ a.status === 'ACTIVE' ? '停用' : '启用' }}</n-button
              >
            </n-space>
          </div>
        </template>
        <n-empty
          v-if="
            !loading &&
            !error &&
            !(tab === 'accounts' ? accounts : groups).length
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
    <DefineBody>
      <template v-if="mode === 'details' && selected">
        <div class="person">
          <span
            class="avatar"
            :class="avatarTone(selected)"
            aria-hidden="true"
            >{{ Array.from(selected.displayName)[0] }}</span
          >
          <div class="contact-copy">
            <span class="contact-heading"
              ><strong>{{ selected.displayName }}</strong
              ><span
                class="state"
                :class="{ live: selected.status === 'ACTIVE' }"
                >{{ labels[selected.status] }}</span
              ></span
            >
            <span class="phone"
              >{{ selected.username }} ·
              {{ selected.employee?.employeeNo || '独立账号' }}</span
            >
          </div>
        </div>
        <p class="hint">
          {{
            selected.mustChangePassword
              ? '下次登录需改密'
              : selected.lastLoginAt
                ? '最近登录 ' +
                  new Date(selected.lastLoginAt).toLocaleString('zh-CN')
                : '尚未登录'
          }}
        </p>
        <div class="assignments">
          <strong>{{ selected.usesStorePosts ? '门店岗位' : '原授权' }}</strong>
          <p v-if="!selected.usesStorePosts">
            {{
              selected.roles.map((r) => r.role.name).join('、') ||
              '未配置账号角色'
            }}
          </p>
          <p v-else-if="!selected.postBindings.length">未绑定岗位</p>
          <div
            v-for="b in selected.postBindings"
            :key="b.postId"
            class="assignment-row"
          >
            <template v-if="postMap.has(b.postId)">
              <span>{{ storeName(postMap.get(b.postId)!.storeId) }}</span>
              <strong>{{ postMap.get(b.postId)!.name }}</strong>
              <small>{{
                usable(postMap.get(b.postId)!)
                  ? roleName(postMap.get(b.postId)!.roleId)
                  : '岗位已失效'
              }}</small>
            </template>
            <span v-else>岗位已不可用</span>
          </div>
        </div>
        <p v-if="protectedAccount(selected)" class="hint">
          系统保护，无法在此修改。
        </p>
        <div v-else class="detail-actions">
          <n-button type="primary" @click="edit('bindings', selected)"
            >绑定岗位</n-button
          >
          <n-button @click="edit('profile', selected)">编辑账号</n-button>
          <n-button @click="edit('reset', selected)">重置密码</n-button>
          <n-button
            quaternary
            :type="selected.status === 'ACTIVE' ? 'error' : 'primary'"
            @click="edit('status', selected)"
            >{{
              selected.status === 'ACTIVE' ? '停用账号' : '启用账号'
            }}</n-button
          >
        </div>
      </template>
      <n-form v-else :key="mode" label-placement="top" :disabled="saving">
        <p v-if="selected" class="identity">
          {{ selected.displayName }} · {{ selected.username }}
        </p>
        <template v-if="mode === 'post'">
          <n-form-item
            v-if="!post && !fromGroup"
            label="添加范围"
            :show-feedback="false"
            class="post-scope"
          >
            <n-radio-group v-model:value="postScope" :disabled="saving">
              <n-radio-button value="one">单个门店</n-radio-button>
              <n-radio-button value="all" :disabled="!stores.length"
                >全部门店（{{ stores.length }}）</n-radio-button
              >
            </n-radio-group>
          </n-form-item>
          <p v-if="applyAll" class="batch-note">
            本次覆盖
            {{ stores.length }}
            家门店，不含已闭店的门店。已有同名岗位的门店会跳过，原配置保持不变。
          </p>
          <n-form-item v-else label="所属门店"
            ><n-select
              v-model:value="storeId"
              filterable
              :disabled="!!post || fromGroup"
              :options="stores"
              placeholder="选择门店"
          /></n-form-item>
          <n-form-item label="岗位名称"
            ><n-input
              v-model:value="name"
              :disabled="fromGroup"
              :maxlength="80"
              placeholder="例如 值班店长"
          /></n-form-item>
          <p
            v-if="post && !roles.some((r) => r.value === post?.roleId)"
            class="hint"
          >
            原角色不可用，请重新选择。
          </p>
          <p v-if="post && name.trim() !== post.name" class="hint">
            仅更改本店岗位名称，保存后将按新名称分组。
          </p>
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
            {{ post._count.accounts }}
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
              placeholder="留空则开通独立账号"
              @update:value="fillEmployee"
          /></n-form-item>
          <n-form-item label="显示名称"
            ><n-input
              v-model:value="name"
              placeholder="请输入姓名或昵称"
              :maxlength="80"
          /></n-form-item>
          <n-form-item label="登录手机号"
            ><n-input
              :input-props="{ inputmode: 'tel' }"
              v-model:value="username"
              :maxlength="11"
              placeholder="11 位手机号"
          /></n-form-item>
          <p v-if="mode === 'profile'" class="hint">
            修改登录手机号会使已有会话失效，账号启停状态保持不变。
          </p>
        </template>
        <template v-if="mode === 'reset' && selected">
          <n-alert
            v-if="
              selected.status !== 'ACTIVE' ||
              (selected.employee && selected.employee.status !== 'ACTIVE')
            "
            type="warning"
            class="reset-warning"
          >
            {{
              selected.status !== 'ACTIVE'
                ? '账号已' + labels[selected.status]
                : '关联员工不在职'
            }}，仅重置密码无法恢复登录。
          </n-alert>
          <p class="hint">
            重置后原密码和已登录的会话立即失效。请将临时密码私下交给本人，登录后须设置新密码。
          </p>
        </template>
        <template v-if="mode === 'create' || mode === 'reset'">
          <n-form-item :label="mode === 'create' ? '初始密码' : '临时密码'"
            ><n-input
              v-model:value="password"
              type="password"
              autocomplete="new-password"
              show-password-on="click"
              :placeholder="
                mode === 'create'
                  ? '至少 8 位，下次登录须修改'
                  : '至少 8 位，最多 72 字节'
              "
          /></n-form-item>
          <n-form-item v-if="mode === 'reset'" label="确认临时密码">
            <n-input
              v-model:value="confirmation"
              type="password"
              autocomplete="new-password"
              show-password-on="click"
              placeholder="再次输入临时密码"
            />
          </n-form-item>
        </template>
        <template v-if="mode === 'bindings' || mode === 'create'">
          <n-alert v-if="selected && !selected.usesStorePosts" type="warning"
            >保存后，原授权将被所选岗位替换。请核对所有兼岗。</n-alert
          >
          <AccountPostPicker
            v-if="mobile"
            v-model="postIds"
            :options="pickerItems"
            :disabled="saving"
          />
          <n-form-item v-else label="门店岗位（可多选）"
            ><n-select
              v-model:value="postIds"
              filterable
              multiple
              clearable
              :options="postOptions"
              placeholder="搜索门店或岗位"
          /></n-form-item>
          <p class="hint" v-if="!postIds.length">
            未绑定岗位时可以登录，但没有门店岗位权限。
          </p>
          <p v-if="selected" class="hint">
            同店权限合并，各店独立生效。保存后需重新登录。
          </p>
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
        <n-alert v-if="formError && !mobile" type="error">{{
          formError
        }}</n-alert>
      </n-form>
    </DefineBody>
    <DefineActions>
      <n-space justify="end">
        <n-button :disabled="saving" @click="visible = false">取消</n-button>
        <n-button
          :type="mode === 'status' && !enabled ? 'error' : 'primary'"
          :loading="saving"
          @click="save"
          >{{
            applyAll
              ? '一键添加到全部门店'
              : mode === 'status' || mode === 'reset'
                ? '确认' + title
                : mode === 'bindings' && !selected?.usesStorePosts
                  ? '切换为岗位授权'
                  : '保存'
          }}</n-button
        >
      </n-space>
    </DefineActions>
    <n-drawer
      v-if="mobile"
      v-model:show="visible"
      placement="bottom"
      class="account-drawer"
      height="auto"
      :auto-focus="false"
      :mask-closable="mode === 'details'"
      :close-on-esc="!saving"
      style="max-height: 92dvh; border-radius: 22px 22px 0 0; overflow: hidden"
      @after-leave="clearPasswords"
    >
      <n-drawer-content
        :title="title"
        :closable="!saving"
        :native-scrollbar="true"
        body-content-style="padding:16px 20px calc(16px + env(safe-area-inset-bottom));overflow-wrap:anywhere"
        footer-style="display:block;flex-shrink:0;padding:12px 20px calc(12px + env(safe-area-inset-bottom))"
      >
        <ReuseBody />
        <template v-if="mode !== 'details'" #footer>
          <p v-if="formError" role="alert" class="save-error">
            {{ formError }}
          </p>
          <ReuseActions />
        </template>
      </n-drawer-content>
    </n-drawer>
    <n-modal
      v-else
      v-model:show="visible"
      preset="card"
      class="bc-modal-md"
      :title="title"
      :closable="!saving"
      :mask-closable="false"
      :close-on-esc="!saving"
      content-style="max-height:calc(100dvh - 210px);overflow-y:auto"
      @after-leave="clearPasswords"
    >
      <ReuseBody />
      <template v-if="mode !== 'details'" #footer><ReuseActions /></template>
    </n-modal>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { createReusableTemplate, useMediaQuery } from '@vueuse/core';
import { NDrawer, NDrawerContent, NTab, NTabs, useMessage } from 'naive-ui';
import PostGroupList from './PostGroupList.vue';
import { groupPosts, type PostGroup } from './post-groups';
import AccountPostPicker from './AccountPostPicker.vue';
import { NSelect } from '@/components/Select';
import { useAuthStore } from '@/stores/auth';
import {
  getCatalog,
  saveEntry,
  createPostsForAllStores,
  type AllStoresResult,
  type Catalog,
  type Account,
  type Post
} from '@/api/account-admin';

const [DefineBody, ReuseBody] = createReusableTemplate();
const [DefineActions, ReuseActions] = createReusableTemplate();
const mobile = useMediaQuery('(max-width: 767px)');
const filtersOpen = ref(false);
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
function avatarTone(a: Account) {
  return a.status !== 'ACTIVE'
    ? 'inactive'
    : ['blue', 'violet', 'teal'][a.id.charCodeAt(a.id.length - 1) % 3];
}
function summary(a: Account) {
  if (!a.usesStorePosts)
    return (
      '原授权 · ' +
      (a.roles.map((r) => r.role.name).join('、') || '未配置账号角色')
    );
  if (!a.postBindings.length) return '未绑定岗位';
  const items = a.postBindings.map((b) => postMap.value.get(b.postId));
  const first =
    items.find(
      (p) => p && usable(p) && (!store.value || p.storeId === store.value)
    ) ?? items[0];
  if (!first) return '岗位已不可用';
  const label =
    storeName(first.storeId) +
    ' · ' +
    first.name +
    (usable(first) ? '' : '（已失效）');
  return items.length > 1 ? label + ' 等 ' + items.length + ' 个岗位' : label;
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
const pickerItems = computed(() =>
  postOptions.value.map(({ value: id }) => {
    const row = postMap.value.get(id);
    return {
      id,
      storeId: row?.storeId ?? '',
      store: row ? storeName(row.storeId) : '门店不可用',
      name: row?.name ?? '未知岗位',
      role: row ? roleName(row.roleId) : '',
      invalid: !row || !usable(row)
    };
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
const allGroups = computed(() => (data.value ? groupPosts(data.value) : []));
const groups = computed(() =>
  allGroups.value.filter((group) => {
    const selectedPost = store.value
      ? group.byStore.get(store.value)
      : undefined;
    if (store.value && !selectedPost) return false;
    if (matches(group.name)) return true;
    return selectedPost
      ? matches(roleName(selectedPost.roleId))
      : [...group.byStore.values()].some((p) => matches(roleName(p.roleId)));
  })
);
function changeTab(value: 'accounts' | 'posts') {
  if (tab.value === value) return;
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
const mode = ref<
  'details' | 'post' | 'create' | 'profile' | 'reset' | 'bindings' | 'status'
>('create');
const fromGroup = ref(false);
const postScope = ref<'one' | 'all'>('one');
const batch = ref<AllStoresResult | null>(null);
const applyAll = computed(
  () => mode.value === 'post' && !post.value && postScope.value === 'all'
);
const selected = ref<Account>(),
  post = ref<Post>();
const name = ref(''),
  username = ref(''),
  password = ref(''),
  confirmation = ref('');
function clearPasswords() {
  password.value = confirmation.value = '';
}
const employeeId = ref<string | null>(null),
  storeId = ref<string | null>(null),
  roleId = ref<string | null>(null);
const postIds = ref<string[]>([]),
  enabled = ref(true);
const title = computed(
  () =>
    ({
      details: '账号详情',
      post: post.value ? '编辑岗位' : '新增岗位',
      create: '开通账号',
      profile: '编辑账号',
      reset: '重置密码',
      bindings: '绑定岗位',
      status: enabled.value ? '启用账号' : '停用账号'
    })[mode.value]
);
function edit(action: typeof mode.value, account?: Account, position?: Post) {
  if (loading.value || saving.value) return;
  fromGroup.value = false;
  mode.value = action;
  selected.value = account;
  post.value = position;
  postScope.value = 'one';
  formError.value = '';
  clearPasswords();
  name.value = account?.displayName ?? position?.name ?? '';
  username.value = account?.username ?? '';
  employeeId.value = null;
  storeId.value = position?.storeId ?? store.value;
  roleId.value =
    position && roles.value.some((r) => r.value === position.roleId)
      ? position.roleId
      : null;
  enabled.value = position?.enabled ?? account?.status !== 'ACTIVE';
  postIds.value = account?.postBindings.map((b) => b.postId) ?? [];
  visible.value = true;
}
function addToStores(group: PostGroup, target: string | null) {
  if (loading.value || saving.value) return;
  edit('post');
  fromGroup.value = true;
  name.value = group.name;
  roleId.value = group.commonRole;
  storeId.value = target;
  postScope.value = target ? 'one' : 'all';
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
    if (
      (!applyAll.value && !storeId.value) ||
      !name.value.trim() ||
      !roleId.value
    )
      return (formError.value = fromGroup.value
        ? '请选择授权角色'
        : applyAll.value
          ? '请填写岗位名称并选择角色'
          : '请填写门店、岗位名称和角色');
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
    Object.assign(body, {
      displayName: name.value.trim(),
      username: username.value,
      employeeId: employeeId.value ?? undefined
    });
  }
  if (mode.value === 'create' || mode.value === 'reset') {
    if (
      Array.from(password.value).length < 8 ||
      !password.value.trim() ||
      new TextEncoder().encode(password.value).length > 72
    )
      return (formError.value = '密码至少 8 位，最多 72 字节，不能全为空格');
    if (mode.value === 'reset' && password.value !== confirmation.value)
      return (formError.value = '两次输入的临时密码不一致');
    body.password = password.value;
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
    if (applyAll.value && roleId.value) {
      batch.value = await createPostsForAllStores({
        name: name.value.trim(),
        roleId: roleId.value,
        enabled: enabled.value
      });
    } else {
      await saveEntry(
        mode.value === 'post' ? 'posts' : 'accounts',
        body,
        selected.value?.id ?? post.value?.id
      );
      if (mode.value === 'post') batch.value = null;
      message.success(title.value + '成功');
    }
    visible.value = false;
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
.post-scope {
  margin-bottom: 16px;
}
.post-scope :deep(.n-radio-button) {
  min-height: 44px;
  display: inline-flex;
  align-items: center;
}
.batch-note {
  margin-bottom: 16px;
  padding: 12px;
  border-radius: 12px;
  background: #eff6ff;
  color: #334155;
  line-height: 1.6;
}
.batch-result {
  margin: 8px 0;
  overflow-wrap: anywhere;
}
.batch-result summary {
  cursor: pointer;
  padding: 8px 0;
  color: var(--bc-primary);
}
.save-error {
  color: #b42318;
  margin-bottom: 10px;
  max-height: 16dvh;
  overflow: auto;
  overflow-wrap: anywhere;
}
.identity {
  overflow-wrap: anywhere;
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

.glyph {
  width: 18px;
  height: 18px;
  stroke: currentColor;
  fill: none;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
  flex-shrink: 0;
}
.mobile-tools,
.mobile-switch,
.mobile-search,
.segments,
.filter-trigger,
.filter-fields,
.applied,
.list-summary,
.list-summary button,
.contact,
.contact-heading,
.person {
  display: flex;
  align-items: center;
}
.mobile-tools {
  flex-direction: column;
  align-items: stretch;
  gap: 12px;
}
.mobile-switch,
.mobile-search,
.filter-fields,
.applied {
  gap: 10px;
}
.segments {
  flex: 1;
  padding: 3px;
  background: #e7edf6;
  border-radius: 13px;
}
.segments button {
  flex: 1;
  min-height: 38px;
  font-weight: 600;
  color: #52647c;
  white-space: nowrap;
  border-radius: 10px;
}
.segments button[aria-pressed='true'] {
  color: var(--bc-primary);
  background: white;
  box-shadow: 0 1px 4px #253e6914;
}
.mobile-switch :deep(.n-button) {
  height: 44px;
  padding: 0 12px;
}
.mobile-switch .glyph {
  margin-right: 4px;
}
.mobile-search :deep(.n-input) {
  --n-height: 44px !important;
  flex: 1;
  min-width: 0;
}
.mobile-search :deep(.n-input__prefix) {
  color: var(--bc-muted);
}
.filter-trigger {
  gap: 6px;
  padding: 0 12px;
  min-height: 44px;
  border-radius: 10px;
  background: white;
  border: 1px solid var(--bc-border);
  color: #334155;
}
.filter-trigger.active,
.filter-trigger[aria-expanded='true'],
.applied button {
  background: #eff6ff;
  color: #1d4ed8;
  border-color: #bfdbfe;
}
.applied {
  flex-wrap: wrap;
}
.applied button {
  padding: 8px 12px;
  border-radius: 10px;
  overflow-wrap: anywhere;
}
.list-summary {
  justify-content: space-between;
  font-size: 13px;
  color: var(--bc-muted);
  margin: -9px 0 -4px 4px;
}
.list-summary button {
  height: 44px;
  gap: 5px;
  padding: 0 6px;
}
.list-summary .glyph {
  width: 15px;
}
.contact {
  position: relative;
  text-align: left;
  width: 100%;
  padding: 17px 16px;
  gap: 12px;
}
.contact + .contact::before {
  content: '';
  height: 1px;
  position: absolute;
  left: 72px;
  right: 16px;
  top: 0;
  background: #e8edf4;
}
.contact:active,
.mobile-tools button:active {
  background: #eff6ff;
}
.contact:focus-visible,
.mobile-tools button:focus-visible {
  outline: 2px solid #2563eb;
  outline-offset: -2px;
  border-radius: 10px;
}
.avatar {
  align-self: flex-start;
  display: grid;
  place-items: center;
  flex: none;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  background: #e5efff;
  color: #2456b4;
  font-size: 18px;
  font-weight: 600;
}
.avatar.violet {
  background: #efeaff;
  color: #6b4eb6;
}
.avatar.teal {
  background: #dff6f3;
  color: #147769;
}
.avatar.inactive {
  background: #edf1f6;
  color: #65758b;
}
.avatar .glyph {
  width: 22px;
  height: 22px;
}
.contact-copy {
  display: grid;
  gap: 3px;
  min-width: 0;
  flex: 1;
  overflow-wrap: anywhere;
}
.contact-heading {
  gap: 9px;
}
.contact-heading strong {
  font-size: 16px;
  line-height: 1.45;
  color: #0f172a;
}
.state {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
  color: #66758a;
  font-size: 12px;
}
.state::before {
  content: '';
  width: 6px;
  height: 6px;
  background: #94a3b8;
  border-radius: 50%;
}
.state.live {
  color: #087759;
}
.state.live::before {
  background: #10b981;
}
.phone {
  font-size: 14px;
  color: #475569;
  font-variant-numeric: tabular-nums;
}
.assignment {
  color: #64748b;
  font-size: 13px;
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
.arrow {
  color: #94a3b8;
}
.person {
  gap: 12px;
}
.assignments {
  margin: 16px 0 20px;
  background: var(--bc-surface, #f4f7fb);
  border: 1px solid var(--bc-border);
  padding: 14px;
  border-radius: 14px;
}
.assignment-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  column-gap: 12px;
  align-items: center;
  padding: 12px 0;
}
.assignment-row:last-child {
  padding-bottom: 0;
}
.assignment-row + .assignment-row {
  border-top: 1px solid var(--bc-border);
}
.assignment-row span {
  grid-row: span 2;
}
.assignment-row strong,
.assignment-row small {
  text-align: right;
}
.assignment-row small {
  color: var(--bc-muted);
  font-size: 13px;
}
.assignments p {
  margin-top: 8px;
  color: #475569;
}
.detail-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}
.detail-actions :deep(.n-button) {
  min-height: 44px;
}
.reset-warning {
  margin-bottom: 12px;
}
@media (max-width: 767px) {
  .accounts {
    gap: 0;
  }
  .results {
    overflow: hidden;
  }
  .results :deep(.n-empty) {
    padding: 32px 12px;
  }
  .results :deep(.n-card__content) {
    min-width: 0;
  }
}
@media (max-width: 359px) {
  .mobile-switch :deep(.n-button),
  .filter-trigger {
    padding: 0 8px;
  }
  .mobile-search :deep(.n-input) {
    font-size: 12px;
  }
  .mobile-switch,
  .mobile-search {
    gap: 6px;
  }
}
</style>
<style>
.account-drawer .n-drawer-content-wrapper,
.account-drawer .n-drawer-content {
  max-height: 92dvh;
}
.account-drawer .n-drawer-content .n-drawer-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
}
.account-drawer .n-drawer-content .n-drawer-body-content-wrapper {
  height: auto;
}
.account-drawer .n-button {
  min-height: 44px;
}
</style>
