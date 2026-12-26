<script setup lang="ts">
import { onMounted, ref, nextTick } from 'vue';
import Photo from './Photo.vue';
import Manager from './Manager.vue';
import { NButton, NConfigProvider, NInput } from 'naive-ui';
import { blueCatTheme } from '@/design/theme';
import {
  useFloor,
  lineStatus,
  portionStatus,
  roles,
  phases,
  posts,
  counts,
  comparing,
  storageKey
} from './floor-client';

const {
  post,
  shift,
  pairCode,
  duties,
  reason,
  showDuties,
  manage,
  issue,
  role,
  view,
  busy,
  error,
  notice,
  edit,
  values,
  pending,
  retry,
  part,
  items,
  uploadPhoto,
  acknowledge,
  hint,
  actions,
  cancel,
  refresh,
  submit,
  repeat
} = useFloor(
  {
    async request(path, token, body) {
      const res = await fetch(path, {
        method: body ? 'POST' : 'GET',
        headers: {
          'X-Bluecat-Uat': 'floor-v1',
          'X-Uat-Operator':
            document.querySelector<HTMLMetaElement>('meta[name=uat-operator]')
              ?.content ?? '',
          'X-Uat-Session': token,
          'Content-Type': 'application/json'
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(10000)
      });
      return { status: res.status, data: await res.json() };
    },
    read: () => sessionStorage.getItem(storageKey),
    save: (data) => sessionStorage.setItem(storageKey, data),
    clear: () => sessionStorage.removeItem(storageKey)
  },
  'OUT'
);
const supervising = ref(false);
async function openIssue(p: keyof typeof posts, n: number, id?: string) {
  supervising.value = false;
  await refresh('SUPERVISOR', p, n);
  await nextTick();
  if (id)
    document.getElementById('line-' + id)?.scrollIntoView({ block: 'center' });
}
const time = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Asia/Shanghai'
});
onMounted(() => refresh());
</script>
<template>
  <n-config-provider :theme-overrides="blueCatTheme">
    <header>
      <div class="wrap row">
        <b>蓝猫电竞　/　门店工作台</b
        ><span class="chip">本机验收 · 保留原表</span>
      </div>
    </header>
    <main class="wrap" v-if="supervising">
      <Manager
        @back="
          supervising = false;
          refresh();
        "
        @take="
          (p, s, r) => {
            supervising = false;
            refresh(r, p, s);
          }
        "
        @open="openIssue"
      />
    </main>
    <main class="wrap" v-else>
      <div class="row title">
        <div>
          <h1>{{ posts[post] }}交接</h1>
          <p>
            {{ comparing ? '虚构对照店' : '蓝猫演练店' }} · 第
            {{ shift + 1 }} 轮　{{ view?.sheet.outgoing }} →
            {{ view?.sheet.incoming }}
          </p>
        </div>
        <div class="buttons">
          <n-button
            type="primary"
            :disabled="busy || !!pending || !!edit"
            @click="
              supervising = true;
              pairCode = '';
              showDuties = false;
            "
            >店长当班监管</n-button
          >
          <n-button :loading="busy" @click="refresh()">{{
            pending ? '查询原回执' : '刷新记录'
          }}</n-button>
        </div>
      </div>
      <div class="roles">
        <button
          v-for="(label, p) in posts"
          :key="p"
          :aria-pressed="post === p"
          :disabled="busy || !!pending"
          @click="refresh('OUT', p, 0)"
        >
          {{ label }}
        </button>
      </div>
      <div class="roles">
        <button
          v-for="(label, key) in roles"
          :key="key"
          :aria-pressed="role === key"
          :disabled="!!pending || busy"
          @click="refresh(key)"
        >
          {{ key === 'SUPERVISOR' && post !== 'FLOOR' ? '管理查看' : label }}
        </button>
      </div>
      <div class="buttons admin">
        <n-button
          v-if="shift > 0"
          :disabled="busy || !!pending"
          @click="refresh('IN', post, shift - 1)"
          >上一班记录</n-button
        >
        <n-button
          v-if="view?.sheet.following"
          type="primary"
          :disabled="busy || !!pending"
          @click="refresh('OUT', post, shift + 1)"
          >进入下一班</n-button
        >
        <n-button
          v-if="view && role !== 'SUPERVISOR'"
          :disabled="busy || !!pending"
          @click="issue"
          >小程序配对</n-button
        >
        <n-button
          :disabled="busy || !!pending"
          @click="showDuties ? (showDuties = false) : manage()"
          >{{ showDuties ? '收起授权' : '岗位授权' }}</n-button
        >
      </div>
      <p class="hint" v-if="pairCode">
        仅供 {{ view?.actor }} 使用，5 分钟内有效一次　<b>{{ pairCode }}</b>
      </p>
      <section v-if="showDuties" class="admin">
        <h2>{{ posts[post] }}岗位授权 · 本机验收管理员</h2>
        <label
          >每次变更前填写原因<n-input
            v-model:value="reason"
            placeholder="仅使用虚构信息"
            maxlength="200"
        /></label>
        <div v-for="d in duties" :key="d.personId" class="buttons">
          <b>{{ d.personId }}</b>
          <n-button
            size="small"
            :disabled="busy"
            @click="manage(d, 'enabled')"
            >{{ d.enabled ? '停用岗位' : '恢复岗位' }}</n-button
          >
          <n-button
            size="small"
            :disabled="busy"
            @click="manage(d, 'onDuty')"
            >{{ d.onDuty ? '转为离岗' : '核实到岗' }}</n-button
          >
          <n-button
            v-if="d.personId !== '值班经理'"
            size="small"
            :disabled="busy"
            @click="manage(d, 'canHold')"
            >{{ d.canHold ? '撤销保管' : '授予保管' }}</n-button
          >
          <n-button
            v-else
            size="small"
            :disabled="busy"
            @click="manage(d, 'canSign')"
            >{{ d.canSign ? '撤销签字' : '授予签字' }}</n-button
          >
          <n-button
            size="small"
            v-if="post === 'CASHIER' && d.personId === '值班经理'"
            :disabled="busy"
            @click="manage(d, 'canCollect')"
            >{{ d.canCollect ? '撤销收款' : '授予收款' }}</n-button
          >
          <n-button
            v-if="post === 'CASHIER' && d.personId === '值班经理'"
            size="small"
            :disabled="busy"
            @click="manage(d, 'canApprove')"
            >{{ d.canApprove ? '撤销差异审批' : '授予差异审批' }}</n-button
          >
        </div>
      </section>
      <p v-if="pending && !busy" class="alert" role="alert">
        结果待确认，请先查原回执。不要再次交物。<n-button
          v-if="retry"
          @click="repeat"
          >原操作号重试登记</n-button
        >
      </p>
      <p v-if="error" role="alert" class="alert">{{ error }}</p>
      <p v-if="notice" role="status" class="ok">{{ notice }}</p>
      <div v-if="view" class="grid">
        <section>
          <div class="row">
            <h2>{{ view.actor }} · 本轮清单</h2>
            <b class="phase">{{ phases[view.phase] }}</b>
          </div>
          <p class="hint">{{ hint }}</p>
          <p class="alert" v-for="a in view.alerts" :key="a.item + a.cycle">
            {{ a.item.startsWith('G-') ? '差异核查超期' : '整改超期' }} ·
            {{ a.item }}　{{ a.ackAt ? '已知悉' : ''
            }}<n-button v-if="!a.ackAt" @click="acknowledge(a)" :disabled="busy"
              >我已知悉</n-button
            >
          </p>
          <p class="summary" v-for="row in view.summary" :key="row">
            {{ row }}
          </p>
          <article v-for="l in items" :id="'line-' + l.id" :key="l.id">
            <div class="row">
              <h3>{{ l.title }}</h3>
              <b
                :class="{
                  done: l.completedAt || (l.kind === 'NOTICE' && !l.progress)
                }"
                >{{ lineStatus(l) }}</b
              >
            </div>
            <p v-if="l.kind === 'CASH' && counts(l)" class="hint">
              {{ counts(l) }}
            </p>
            <p v-for="row in l.display" :key="row" class="sub">{{ row }}</p>
            <p v-if="l.fromRound" class="sub">上一班接续 · 请核对原回执</p>
            <p v-if="l.fault">故障现象　{{ l.fault }}</p>
            <p>
              {{
                l.completedAt && l.kind === 'ACTION' && !l.outage
                  ? '核实依据已记录，详见回执。'
                  : l.next
              }}
            </p>
            <p v-if="l.kind !== 'NOTICE' && !l.completedAt" class="sub">
              {{ l.holder ? '当前保管' : '跟进人' }}　{{ l.holder || l.owner }}
            </p>
            <p v-if="l.reason" class="alert">已退回 · {{ l.reason }}</p>
            <template v-if="!pending">
              <form
                v-if="edit && edit.lineId === l.id"
                @submit.prevent="submit(edit)"
              >
                <label v-for="f in edit.fields" :key="f.key"
                  >{{ f.title
                  }}<Photo
                    v-if="f.camera"
                    :action="edit"
                    :field="f"
                    :upload="uploadPhoto"
                    v-model="values[f.key]" /><select
                    v-else-if="f.options"
                    v-model="values[f.key]"
                    :disabled="busy"
                  >
                    <option disabled :value="undefined">请选择</option>
                    <option
                      v-for="option in f.options"
                      :key="option"
                      :value="option"
                    >
                      {{ option }}
                    </option></select
                  ><n-input
                    v-else
                    v-model:value="values[f.key]"
                    maxlength="200"
                    placeholder="仅填写演练内容"
                    :disabled="busy"
                /></label>
                <p role="alert" class="alert" v-if="error">{{ error }}</p>
                <div class="buttons">
                  <n-button attr-type="submit" type="primary" :loading="busy">{{
                    edit.label.startsWith('确认')
                      ? edit.label
                      : '确认' + edit.label
                  }}</n-button
                  ><n-button :disabled="busy" @click="cancel">取消</n-button>
                </div>
              </form>
              <div v-else-if="actions(l.id).length" class="buttons">
                <n-button
                  v-for="a in actions(l.id)"
                  :key="a.type"
                  :type="
                    [
                      'DISPUTE',
                      'REWORK_REPAIR',
                      'CANCEL',
                      'PAUSE',
                      'AMEND',
                      'STOP',
                      'MOVE',
                      'REMAKE',
                      'DEFER',
                      'COORDINATE',
                      'OUTAGE'
                    ].includes(a.type)
                      ? 'default'
                      : 'primary'
                  "
                  :disabled="busy || !!edit"
                  @click="submit(a)"
                  >{{ a.label }}</n-button
                >
              </div>
            </template>
          </article>
          <form
            v-if="!pending && edit && !edit.lineId"
            @submit.prevent="submit(edit)"
          >
            <p v-if="edit.type === 'CARRY'">
              接续后本轮只读，新班须重新交出和接收，实物不会自动转移。
            </p>
            <label v-for="field in edit.fields" :key="field.key"
              >{{ field.title
              }}<n-input
                v-model:value="values[field.key]"
                :placeholder="
                  field.key === 'amount'
                    ? '独立填写，精确到分'
                    : '填写现场核验意见'
                "
                :maxlength="field.key === 'amount' ? 11 : 200"
                :disabled="busy"
            /></label>
            <div class="buttons">
              <n-button type="primary" attr-type="submit" :loading="busy">{{
                edit.label.startsWith('确认') ? edit.label : '确认' + edit.label
              }}</n-button
              ><n-button :disabled="busy" @click="cancel">取消</n-button>
            </div>
          </form>
          <div
            v-else-if="!pending && !edit && actions().length"
            class="buttons"
          >
            <n-button
              v-for="a in actions()"
              :key="a.type"
              type="primary"
              :disabled="busy"
              @click="submit(a)"
              >{{ a.label }}</n-button
            >
          </div>
        </section>
        <aside>
          <section v-if="post === 'FLOOR'">
            <h2>旧件去向</h2>
            <p v-if="!part">复机登记后，旧件在这里单独跟踪。</p>
            <template v-else
              ><h3>{{ part.id }} · {{ lineStatus(part) }}</h3>
              <p>
                {{
                  part.repair?.location ||
                  part.holder ||
                  part.repair?.destination
                }}
              </p>
              <p class="sub">
                {{ part.completedAt ? '已验收归位' : '跟进人　' + part.owner }}
              </p></template
            >
            <p class="sub">管理签字　{{ view.sheet.signedBy || '尚未签字' }}</p>
          </section>
          <section v-if="view.portions?.length">
            <h2>吧台余单 · 同步状态</h2>
            <p v-for="p in view.portions" :key="p.id">
              {{ p.title }}　{{ portionStatus(p) }}
            </p>
          </section>
          <section>
            <div class="row">
              <h2>办理回执</h2>
              <span>{{ view.receipts.length }} 条</span>
            </div>
            <p v-if="!view.receipts.length">本轮暂无办理回执。</p>
            <div
              v-for="r in view.receipts"
              :key="r.operationId"
              class="receipt"
            >
              <b>{{ r.lineId }} {{ r.label }}</b>
              <p v-if="r.details">{{ r.details }}</p>
              <p class="sub">
                {{ r.personId }} · {{ time.format(new Date(r.acceptedAt)) }} ·
                #{{ r.version }}
              </p>
            </div>
          </section>
        </aside>
      </div>
      <p v-else-if="busy">正在读取交接记录…</p>
      <footer>
        仅用虚构数据 · 验收库留痕 · 切换身份清空未提交输入 ·
        其他设备操作后请刷新记录
      </footer>
    </main>
  </n-config-provider>
</template>
<style scoped>
select {
  display: block;
  width: 100%;
  background: white;
  font: inherit;
  border: 1px solid #bac7d6;
  border-radius: 8px;
  color: inherit;
  padding: 6px 10px;
}
.summary {
  font-size: 14px;
  line-height: 1.9;
  color: #244266;
}

.admin {
  margin-bottom: 16px;
}
.wrap {
  width: min(1040px, calc(100% - 2 * var(--bc-page-inline)));
  margin: auto;
  color: var(--bc-text);
  line-height: 1.6;
  font-size: 15px;
  overflow-wrap: anywhere;
}
header {
  background: white;
  border-bottom: 1px solid var(--bc-border);
  padding: 16px 0;
}
.row,
.buttons,
.roles {
  display: flex;
  gap: 10px;
  align-items: center;
  flex-wrap: wrap;
}
.row {
  justify-content: space-between;
}
.chip {
  font-size: 13px;
  padding: 4px 8px;
  background: #fff6e3;
  color: #91541d;
  border-radius: 8px;
}
.title {
  margin: 26px 0 18px;
}
h1,
h2,
h3,
p {
  margin: 0;
}
h1 {
  font-size: 26px;
}
h2 {
  font-size: 18px;
}
h3 {
  font-size: 16px;
  margin-top: 8px;
}
p {
  color: #475569;
  margin: 5px 0;
}
.sub,
footer {
  font-size: 13px;
  color: #52647c;
}
.roles {
  gap: 4px;
  margin-bottom: 18px;
  width: min(100%, 420px);
  border: 1px solid var(--bc-border);
  background: white;
  padding: 4px;
  border-radius: 13px;
}
button[aria-pressed] {
  border: 0;
  background: transparent;
  color: #475569;
  font: inherit;
  font-weight: 600;
  flex: 1;
  padding: 9px 0;
  border-radius: 10px;
  cursor: pointer;
}
button[aria-pressed='true'] {
  color: white;
  background: var(--bc-primary);
}
button:focus-visible {
  outline: 3px solid #0a439b;
  outline-offset: 2px;
}
.grid {
  display: grid;
  grid-template-columns: minmax(0, 1.8fr) minmax(280px, 1fr);
  align-items: start;
  gap: 18px;
}
aside {
  display: grid;
  gap: 16px;
  min-width: 0;
}
section {
  background: white;
  padding: 22px;
  min-width: 0;
  border: 1px solid var(--bc-border);
  border-radius: 16px;
}
article,
.receipt {
  border-bottom: 1px solid var(--bc-border);
  padding: 14px 0;
}
article:last-child,
.receipt:last-child {
  border: none;
  padding-bottom: 0;
}
article b,
.phase {
  color: #2255b0;
  font-size: 14px;
}
.receipt {
  font-size: 14px;
}
.hint,
.ok,
.alert {
  font-size: 14px;
  padding: 12px 14px;
  margin: 12px 0;
  border-radius: 10px;
  background: #eff6ff;
  color: #1e40af;
}
.alert {
  background: #fff1ed;
  color: #ad3213;
}
.ok {
  color: #176448;
  background: #eafaf2;
}
.done {
  color: #176448;
}
form {
  padding: 14px;
  background: #f6f8fb;
  border-radius: 10px;
}
label {
  display: block;
  line-height: 2;
  font-size: 14px;
  margin-bottom: 8px;
}
.buttons {
  margin-top: 14px;
}
footer {
  padding: 18px 0 28px;
}
@media (max-width: 760px) {
  .grid {
    grid-template-columns: 100%;
  }
  section {
    padding: 16px;
  }
  .wrap {
    font-size: 14px;
  }
  .title {
    margin: 16px 0;
  }
  h2 {
    font-size: 17px;
  }
}
</style>
