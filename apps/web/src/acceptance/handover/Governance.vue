<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { NButton } from 'naive-ui';
import { officeRequest } from './office-api';
import { shanghaiTime as time } from './audit-summary';
const levels = {
  NONE: '未授权',
  VIEW: '仅查看区域摘要',
  TRACK: '查看与追踪',
  REVIEW: '追踪及原店复核'
};
type Level = keyof typeof levels;
type Log = {
  by: string;
  at: number;
  label: string;
  detail: string;
  due?: number;
};
type Item = { id: string; version: number; title: string; status: string };
type Sheet = {
  governed: boolean;
  grant: {
    active: Level;
    version: number;
    until?: number;
    history: (Log & { level: Level; until?: number })[];
  };
  escalations: (Item & { kind: string; owner: string; follow: Log[] })[];
  photos: (Item & {
    digest: string;
    hold: boolean;
    references: string[];
    history: Log[];
    until: number;
    audit?: {
      operationId: string;
      approval: string;
      approvedBy: string;
      executor: string;
      executedAt: number;
      bytes: number;
    };
  })[];
};
function exportAudit(row: Sheet['photos'][number]) {
  if (!row.audit) return;
  const file = new Blob(
    [
      JSON.stringify(
        {
          title: row.title,
          status: row.status,
          history: row.history,
          audit: row.audit
        },
        null,
        2
      )
    ],
    { type: 'application/json' }
  );
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = '演练销毁回执-' + row.id.slice(-8) + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const sheet = ref<Sheet>(),
  busy = ref(false),
  error = ref(''),
  notice = ref('');
const tabs = ['分店授权', '升级响应', '销毁与审计'];
const tab = ref(tabs[0]),
  edit = ref(''),
  proof = ref(''),
  confirm = ref(''),
  days = ref(30),
  level = ref<Level>('NONE'),
  minutes = ref(30);
function begin(id = '') {
  edit.value = id;
  proof.value = '';
  confirm.value = '';
  error.value = '';
  notice.value = '';
  minutes.value = 30;
}
let key = '',
  last = '';
async function run(row?: Item | 'grant') {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  notice.value = '';
  try {
    if (row && sheet.value) {
      const operation =
        row === 'grant'
          ? {
              type: 'GRANT',
              lineId: 'REGION',
              version: sheet.value.grant.version,
              proof: proof.value,
              level: level.value,
              days: days.value
            }
          : {
              lineId: row.id,
              version: row.version,
              proof: proof.value,
              ...(row.id.startsWith('KEEP-')
                ? { type: 'DESTROY_EXECUTE', confirm: confirm.value }
                : { type: 'ADMIN_REPLY', minutes: minutes.value })
            };
      const json = JSON.stringify(operation);
      if (!key || last !== json) {
        last = json;
        key = 'w-' + crypto.randomUUID();
      }
      await officeRequest('admin', { operationId: key, operation });
      key = '';
      notice.value =
        row === 'grant'
          ? '本店授权已更新'
          : row.id.startsWith('KEEP-')
            ? '原图已销毁，审计记录已保存'
            : '已响应，督导仍需跟进至销项';
    }
    const result = await officeRequest('admin');
    if (!result.governed) throw new Error('请使用第六版新演练组');
    sheet.value = result;
    level.value = result.grant.active;
    edit.value = '';
    proof.value = '';
    confirm.value = '';
  } catch (e) {
    error.value = e instanceof Error ? e.message : '请刷新核对';
    if (!row) sheet.value = undefined;
  } finally {
    busy.value = false;
  }
}
onMounted(() => run());
</script>
<template>
  <section class="gov">
    <header>
      <h2>分店授权与审计</h2>
      <n-button :loading="busy" @click="run()">刷新记录</n-button>
    </header>
    <nav>
      <n-button
        v-for="t in tabs"
        :key="t"
        :type="tab === t ? 'primary' : 'default'"
        :disabled="busy"
        @click="
          tab = t;
          begin();
        "
        >{{ t
        }}{{
          t === '升级响应' && sheet?.escalations.length
            ? ' · ' + sheet.escalations.length
            : ''
        }}</n-button
      >
    </nav>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="notice" role="status">{{ notice }}</p>
    <template v-if="sheet">
      <template v-if="tab === tabs[0]">
        <h3>区域督导 · {{ levels[sheet.grant.active] }}</h3>
        <p>
          仅作用于本店当前演练组。{{
            sheet.grant.until
              ? '授权截止 ' + time(sheet.grant.until)
              : sheet.grant.version
                ? '无有效授权'
                : '初始演练配置'
          }}。撤权和到期会阻止后续读取及办理。
        </p>
        <form @submit.prevent="run('grant')">
          <div class="grid">
            <label
              >本店权限<select v-model="level">
                <option v-for="(title, id) in levels" :key="id" :value="id">
                  {{ title }}
                </option>
              </select></label
            >
            <label v-if="level !== 'NONE'"
              >有效天数<input
                type="number"
                required
                v-model.number="days"
                min="1"
                max="365"
            /></label>
          </div>
          <label
            >授权变更依据<input
              required
              v-model.trim="proof"
              maxlength="200"
              placeholder="填写授权范围或撤权原因"
          /></label>
          <n-button
            :type="level === 'NONE' ? 'error' : 'primary'"
            attr-type="submit"
            :disabled="busy || !proof"
            >{{ level === 'NONE' ? '撤销授权' : '保存本店授权' }}</n-button
          >
        </form>
        <article v-for="(h, i) in sheet.grant.history" :key="i">
          <b
            >{{ levels[h.level] }} {{ h.until ? '至 ' + time(h.until) : '' }}</b
          >
          <p>{{ time(h.at) }} · {{ h.by }} · {{ h.detail }}</p>
        </article>
      </template>
      <template v-else-if="tab === tabs[1]">
        <p>
          督导主动升级或追踪超期后转到这里。响应只登记处置意见和下次回查时间。
        </p>
        <p v-if="!sheet.escalations.length">本店暂无待响应的升级事项。</p>
        <article v-for="r in sheet.escalations" :key="r.id">
          <header>
            <b>{{ r.kind }} · {{ r.title }}</b
            ><strong>{{ r.status }}</strong>
          </header>
          <p>{{ r.owner }} · {{ r.id }}</p>
          <p v-for="(h, i) in r.follow" :key="i">
            {{ time(h.at) }}　{{ h.by }} · {{ h.label }} · {{ h.detail }}
            {{ h.due ? '回查 ' + time(h.due) : '' }}
          </p>
          <n-button
            v-if="edit !== r.id"
            :disabled="busy || !!edit"
            @click="begin(r.id)"
            >响应升级</n-button
          >
          <form v-else @submit.prevent="run(r)">
            <label
              >处置要求<input required v-model.trim="proof" maxlength="200"
            /></label>
            <label
              >督导回查间隔（分钟）<input
                required
                v-model.number="minutes"
                type="number"
                min="1"
                max="1440"
            /></label>
            <div class="bar">
              <n-button type="primary" :disabled="busy" attr-type="submit"
                >确认响应</n-button
              ><n-button :disabled="busy" @click="begin()">取消</n-button>
            </div>
          </form>
        </article>
      </template>
      <template v-else>
        <p>只列已核准及已执行的证据。销毁后保留摘要、点位引用和办理记录。</p>
        <p v-if="!sheet.photos.length">暂无核准销毁的证据。</p>
        <article v-for="r in sheet.photos" :key="r.id">
          <header>
            <b>{{ r.title }}</b
            ><strong>{{ r.status }}</strong>
          </header>
          <p>
            证据 {{ r.id.slice(5) }} · {{ r.references.length }} 处引用 ·
            {{ time(r.until) }} 到期
          </p>
          <p>SHA-256　{{ r.digest }}</p>
          <details :open="!r.audit">
            <summary>申请与审批过程</summary>
            <p v-for="(h, i) in r.history" :key="i">
              {{ time(h.at) }} · {{ h.by }} · {{ h.label }}　{{ h.detail }}
            </p>
          </details>
          <div v-if="r.audit" class="receipt">
            <b>执行回执 {{ r.audit.operationId }}</b>
            <p>审批 {{ r.audit.approvedBy }} · {{ r.audit.approval }}</p>
            <p>
              执行 {{ r.audit.executor }} · {{ time(r.audit.executedAt) }} ·
              原图 {{ r.audit.bytes }} 字节
            </p>
            <n-button size="small" @click="exportAudit(r)"
              >下载审计回执</n-button
            >
          </div>
          <p v-else-if="r.hold" role="alert">督导追踪未销项，暂缓执行。</p>
          <n-button
            v-else-if="edit !== r.id"
            type="error"
            ghost
            :disabled="!!edit || busy"
            @click="begin(r.id)"
            >核对销毁</n-button
          >
          <form v-else @submit.prevent="run(r)">
            <p role="alert">仅清除本张演练原图。执行后无法在系统中恢复。</p>
            <label
              >输入证据编号末八位<input
                required
                v-model.trim="confirm"
                maxlength="8"
                autocomplete="off"
            /></label>
            <label
              >执行依据<input required v-model.trim="proof" maxlength="200"
            /></label>
            <p v-if="error" role="alert">{{ error }}</p>
            <div class="bar">
              <n-button :disabled="busy" @click="begin()">取消</n-button
              ><n-button
                type="error"
                :disabled="busy || confirm !== r.id.slice(-8) || !proof"
                attr-type="submit"
                >确认销毁原图</n-button
              >
            </div>
          </form>
        </article>
      </template>
    </template>
  </section>
</template>
<style scoped>
.gov {
  background: white;
  padding: 18px;
  border-radius: 12px;
  border: 1px solid #dce4ef;
  overflow-wrap: anywhere;
}
h2,
h3 {
  margin: 0;
  font-size: 18px;
}
header,
.bar,
nav {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}
header {
  justify-content: space-between;
}
nav,
details {
  margin: 16px 0;
}
article {
  border-top: 1px solid #dce4ef;
  padding: 16px 0;
}
p {
  color: #52657c;
}
strong,
summary,
[role='status'] {
  color: #1a56a6;
}
summary {
  cursor: pointer;
}
[role='alert'] {
  color: #ac321c;
}
.grid {
  display: grid;
  gap: 10px;
  grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr));
}
.receipt,
form {
  padding: 14px;
  background: #f2f6fc;
  border-radius: 10px;
  margin: 12px 0;
}
label {
  display: grid;
  gap: 6px;
  min-width: 0;
  margin-bottom: 14px;
}
input,
select {
  width: 100%;
  min-width: 0;
  background: white;
  padding: 8px;
  border: 1px solid #bccade;
  border-radius: 6px;
  color: inherit;
  font: inherit;
  box-sizing: border-box;
}
</style>
