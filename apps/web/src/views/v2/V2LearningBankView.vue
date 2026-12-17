<script setup lang="ts">
import LearningMediaEditor, { type Placement } from './LearningMediaEditor.vue';
import { NSelect } from '@/components/Select';
import { request } from '@/api/http';
import { NInputNumber, NRadio, NTabPane, NTabs } from 'naive-ui';
import { computed, onMounted, ref } from 'vue';

type Status = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
interface Category {
  code: string;
  name: string;
}
interface MaterialSummary {
  media?: Pick<Placement, 'kind'>[];
  code: string;
  categoryCode: string;
  title: string;
  sourceTitle: string;
  sourceVersion: string | null;
  status: Status;
}
interface Material extends MaterialSummary {
  media: Placement[];
  body: string;
}
interface QuestionDraft {
  materialCode: string;
  stem: string;
  sourceSection: string;
  options: string[];
  correctIndex: number | null;
  explanation: string;
  status: Status;
}
interface Question extends QuestionDraft {
  code: string;
  material: MaterialSummary;
}
interface Catalog {
  categories: Category[];
  materials: MaterialSummary[];
  dailyQuestionCount: number;
}
interface QuestionPage {
  rows: Question[];
  total: number;
  pageSize: number;
}

const base = '/v2/learning-bank';
const statuses: Record<Status, string> = {
  DRAFT: '草稿',
  PUBLISHED: '已发布',
  ARCHIVED: '已归档'
};
const answerLetters = ['A', 'B', 'C', 'D'];
const statusOptions = (Object.keys(statuses) as Status[]).map((value) => ({
  value,
  label: statuses[value]
}));
const catalog = ref<Catalog>();
const dailyCount = ref<number | null>(null);
const result = ref<QuestionPage>();
const page = ref(1);
const tab = ref<'questions' | 'materials'>('questions');
const filters = ref({
  keyword: '',
  categoryCode: null as string | null,
  status: null as Status | null
});
let appliedFilters = { ...filters.value };
const busy = ref(false);
const error = ref('');
const editorError = ref('');
const notice = ref('');

const blankQuestion = (): QuestionDraft => ({
  materialCode: '',
  stem: '',
  sourceSection: '',
  options: ['', '', '', ''],
  correctIndex: null,
  explanation: '',
  status: 'DRAFT'
});
const blankMaterial = (): Material => ({
  code: '',
  title: '',
  categoryCode: '',
  sourceTitle: '',
  sourceVersion: '',
  status: 'DRAFT',
  media: [],
  body: ''
});
const questionEditor = ref<{ code?: string; draft: QuestionDraft }>();
const uploading = ref(false);
const missingOnly = ref(false);
const shownMaterials = computed(() =>
  (catalog.value?.materials ?? []).filter(
    (m) => !missingOnly.value || !m.media?.some((x) => x.kind === 'image')
  )
);
const materialEditor = ref<Material>();
const categoryOptions = computed(
  () =>
    catalog.value?.categories.map(({ code, name }) => ({
      value: code,
      label: name
    })) ?? []
);
const materialOptions = computed(
  () =>
    catalog.value?.materials.map(({ code, title, status }) => ({
      value: code,
      label: status === 'ARCHIVED' ? title + '（已归档）' : title
    })) ?? []
);
const categoryName = (code: string) =>
  categoryOptions.value.find(({ value }) => value === code)?.label ?? code;

async function run(action: () => Promise<void>, editing = false) {
  if (busy.value) return;
  busy.value = true;
  error.value = editorError.value = notice.value = '';
  try {
    await action();
  } catch (cause) {
    if (editing && (questionEditor.value || materialEditor.value))
      editorError.value = (cause as Error).message;
    else error.value = (cause as Error).message;
  } finally {
    busy.value = false;
  }
}

async function loadQuestions(nextPage: number, selection = appliedFilters) {
  const query = new URLSearchParams({ page: String(nextPage) });
  if (selection.keyword.trim()) query.set('keyword', selection.keyword.trim());
  if (selection.categoryCode) query.set('categoryCode', selection.categoryCode);
  if (selection.status) query.set('status', selection.status);
  result.value = await request<QuestionPage>(
    base + '/questions?' + query.toString()
  );
  appliedFilters = selection;
  page.value = nextPage;
}

async function loadCatalog() {
  catalog.value = await request<Catalog>(base + '/catalog');
  dailyCount.value = catalog.value.dailyQuestionCount;
}

function openQuestion(question?: Question) {
  editorError.value = '';
  if (!question) {
    questionEditor.value = { draft: blankQuestion() };
    return;
  }
  const {
    code,
    materialCode,
    stem,
    sourceSection,
    options,
    correctIndex,
    explanation,
    status
  } = question;
  questionEditor.value = {
    code,
    draft: {
      materialCode,
      stem,
      sourceSection,
      options: [...options],
      correctIndex,
      explanation,
      status
    }
  };
}

function openMaterial(code?: string) {
  editorError.value = '';
  if (!code) materialEditor.value = blankMaterial();
  else
    void run(async () => {
      materialEditor.value = await request<Material>(
        base + '/materials/' + encodeURIComponent(code)
      );
    });
}

function saveQuestion() {
  const current = questionEditor.value;
  if (!current) return;
  if (current.draft.correctIndex === null) {
    editorError.value = '请选择一个正确答案';
    return;
  }
  void run(async () => {
    await request(
      base +
        '/questions' +
        (current.code ? '/' + encodeURIComponent(current.code) : ''),
      {
        method: current.code ? 'PATCH' : 'POST',
        body: JSON.stringify(current.draft)
      }
    );
    questionEditor.value = undefined;
    await loadQuestions(1);
    notice.value = '题目已保存';
  }, true);
}

function saveMaterial() {
  const current = materialEditor.value;
  if (!current) return;
  const {
    code,
    categoryCode,
    title,
    sourceTitle,
    sourceVersion,
    status,
    body,
    media
  } = current;
  if (uploading.value) return;
  void run(async () => {
    await request(
      base + '/materials' + (code ? '/' + encodeURIComponent(code) : ''),
      {
        method: code ? 'PATCH' : 'POST',
        body: JSON.stringify({
          categoryCode,
          title,
          sourceTitle,
          sourceVersion,
          status,
          body,
          media: media?.map(({ id, caption, afterParagraph }) => ({
            id,
            caption,
            afterParagraph
          }))
        })
      }
    );
    materialEditor.value = undefined;
    await Promise.all([loadCatalog(), loadQuestions(page.value)]);
    notice.value = '资料已保存';
  }, true);
}

function reload() {
  return run(async () => {
    await Promise.all([loadCatalog(), loadQuestions(page.value)]);
  });
}

function saveDailyCount() {
  if (!dailyCount.value) return;
  void run(async () => {
    await request(base + '/settings', {
      method: 'PATCH',
      body: JSON.stringify({ dailyQuestionCount: dailyCount.value })
    });
    await loadCatalog();
    notice.value = '每日题量已保存';
  });
}

onMounted(reload);
</script>

<template>
  <section class="space-y-4">
    <header class="bank-header">
      <div>
        <h1>业务学习题库</h1>
      </div>
      <n-space>
        <n-button :loading="busy" :disabled="busy" @click="reload"
          >刷新</n-button
        >
        <n-button
          type="primary"
          :disabled="
            busy ||
            !catalog ||
            (tab === 'questions' && !catalog.materials.length)
          "
          @click="tab === 'questions' ? openQuestion() : openMaterial()"
        >
          {{ tab === 'questions' ? '新增单选题' : '新增学习资料' }}
        </n-button>
      </n-space>
    </header>

    <n-alert v-if="error" type="error" role="alert">{{ error }}</n-alert>
    <n-alert v-if="notice" type="success" role="status">{{ notice }}</n-alert>

    <n-card v-if="catalog" size="small">
      <form class="bank-header" @submit.prevent="saveDailyCount">
        <n-space align="center">
          <label for="daily-question-count">每日题量</label>
          <n-input-number
            v-model:value="dailyCount"
            :min="1"
            :precision="0"
            :max="2147483647"
            :disabled="busy"
            :input-props="{ id: 'daily-question-count' }"
            style="width: 110px"
          />
          <n-button
            attr-type="submit"
            size="small"
            :disabled="
              busy || !dailyCount || dailyCount === catalog.dailyQuestionCount
            "
            >保存题量</n-button
          >
        </n-space>
        <span>先发布学习资料，再发布关联题目，员工即可学习与答题。</span>
      </form>
    </n-card>
    <n-tabs v-model:value="tab" type="line">
      <n-tab-pane name="questions" tab="题目">
        <n-card>
          <form
            class="bank-filters"
            @submit.prevent="run(() => loadQuestions(1, { ...filters }))"
          >
            <n-input
              v-model:value="filters.keyword"
              maxlength="120"
              placeholder="搜索题干或资料来源"
              aria-label="搜索题干或资料来源"
              :disabled="busy"
            />
            <n-select
              v-model:value="filters.categoryCode"
              :options="categoryOptions"
              clearable
              placeholder="全部分类"
              aria-label="分类"
              :disabled="busy"
            />
            <n-select
              v-model:value="filters.status"
              :options="statusOptions"
              clearable
              placeholder="全部状态"
              aria-label="状态"
              :disabled="busy"
            />
            <n-button attr-type="submit" type="primary" :disabled="busy"
              >查询</n-button
            >
          </form>
          <n-empty
            v-if="result && !result.rows.length"
            class="my-6"
            description="没有符合条件的题目"
          />
          <ul v-else-if="result?.rows.length" class="bank-list">
            <li v-for="question in result.rows" :key="question.code">
              <div class="bank-row-copy">
                <strong>{{ question.stem }}</strong>
                <small
                  >{{ categoryName(question.material.categoryCode) }} ·
                  {{ question.material.title }}</small
                >
              </div>
              <n-tag size="small" :bordered="false">{{
                statuses[question.status]
              }}</n-tag>
              <n-button
                size="small"
                :disabled="busy"
                @click="openQuestion(question)"
              >
                预览与编辑
              </n-button>
            </li>
          </ul>
          <footer v-if="result?.total" class="bank-footer">
            <span>共 {{ result.total }} 道题</span>
            <n-pagination
              :page="page"
              :page-size="result.pageSize"
              :item-count="result.total"
              :page-slot="5"
              :disabled="busy"
              @update:page="(next: number) => run(() => loadQuestions(next))"
            />
          </footer>
        </n-card>
      </n-tab-pane>
      <n-tab-pane name="materials" tab="学习资料">
        <n-card>
          <n-space align="center" style="margin-bottom: 14px">
            <n-button
              size="small"
              :type="!missingOnly ? 'primary' : 'default'"
              @click="missingOnly = false"
              >全部资料</n-button
            >
            <n-button
              size="small"
              :type="missingOnly ? 'primary' : 'default'"
              @click="missingOnly = true"
              >待补图</n-button
            >
            <span>共 {{ shownMaterials.length }} 篇</span></n-space
          >
          <n-empty
            v-if="catalog && !shownMaterials.length"
            :description="missingOnly ? '当前没有待补图资料' : '暂无学习资料'"
          />
          <ul v-else class="bank-list">
            <li v-for="material in shownMaterials" :key="material.code">
              <div class="bank-row-copy">
                <strong>{{ material.title }}</strong>
                <n-tag size="small" :bordered="false"
                  >{{
                    material.media?.filter((x) => x.kind === 'image').length ||
                    0
                  }}
                  图 ·
                  {{
                    material.media?.filter((x) => x.kind === 'video').length ||
                    0
                  }}
                  视频</n-tag
                >
                <small
                  >{{ categoryName(material.categoryCode) }} ·
                  {{ material.sourceTitle }}</small
                >
              </div>
              <n-tag size="small" :bordered="false">{{
                statuses[material.status]
              }}</n-tag>
              <n-button
                size="small"
                :disabled="busy"
                @click="openMaterial(material.code)"
              >
                预览与编辑
              </n-button>
            </li>
          </ul>
        </n-card>
      </n-tab-pane>
    </n-tabs>

    <n-modal
      :show="Boolean(questionEditor)"
      preset="card"
      title="单选题"
      class="bank-modal"
      :mask-closable="false"
      :closable="!busy"
      :close-on-esc="!busy"
      @update:show="questionEditor = undefined"
    >
      <form
        v-if="questionEditor"
        class="bank-editor"
        @submit.prevent="saveQuestion"
      >
        <n-alert v-if="editorError" type="error" role="alert">{{
          editorError
        }}</n-alert>
        <n-form-item label="所属学习资料">
          <n-select
            v-model:value="questionEditor.draft.materialCode"
            :options="materialOptions"
            filterable
            :disabled="busy"
          />
        </n-form-item>
        <n-form-item label="原文位置">
          <n-input
            v-model:value="questionEditor.draft.sourceSection"
            maxlength="180"
            placeholder="例如一 · 工装工牌规范第 2 条"
            :readonly="busy"
          />
        </n-form-item>
        <n-form-item label="题干">
          <n-input
            v-model:value="questionEditor.draft.stem"
            type="textarea"
            maxlength="500"
            :readonly="busy"
          />
        </n-form-item>
        <div role="group" aria-label="选项与正确答案">
          <p class="mb-2 font-semibold">填入四个选项，勾选正确答案</p>
          <n-radio-group
            v-model:value="questionEditor.draft.correctIndex"
            class="bank-options"
            :disabled="busy"
          >
            <div
              v-for="(letter, index) in answerLetters"
              :key="letter"
              class="bank-option"
            >
              <n-radio
                :value="index"
                :aria-label="'将 ' + letter + ' 设为正确答案'"
                >{{ letter }}</n-radio
              >
              <n-input
                v-model:value="questionEditor.draft.options[index]"
                maxlength="500"
                :aria-label="'选项 ' + letter"
                :readonly="busy"
              />
            </div>
          </n-radio-group>
        </div>
        <n-form-item label="答案解析">
          <n-input
            v-model:value="questionEditor.draft.explanation"
            type="textarea"
            maxlength="3000"
            :readonly="busy"
          />
        </n-form-item>
        <n-form-item label="状态">
          <n-select
            v-model:value="questionEditor.draft.status"
            :options="statusOptions"
            :disabled="busy"
          />
        </n-form-item>
        <n-space justify="end">
          <n-button :disabled="busy" @click="questionEditor = undefined"
            >关闭</n-button
          >
          <n-button
            attr-type="submit"
            type="primary"
            :loading="busy"
            :disabled="busy"
            >保存题目</n-button
          >
        </n-space>
      </form>
    </n-modal>

    <n-modal
      :show="Boolean(materialEditor)"
      preset="card"
      title="学习资料"
      class="bank-modal"
      :mask-closable="false"
      :closable="!busy && !uploading"
      :close-on-esc="!busy && !uploading"
      @update:show="materialEditor = undefined"
    >
      <form
        v-if="materialEditor"
        class="bank-editor"
        @submit.prevent="saveMaterial"
      >
        <n-alert v-if="editorError" type="error" role="alert">{{
          editorError
        }}</n-alert>
        <n-form-item label="分类">
          <n-select
            v-model:value="materialEditor.categoryCode"
            :options="categoryOptions"
            :disabled="busy || uploading"
          />
        </n-form-item>
        <n-form-item label="资料标题">
          <n-input
            v-model:value="materialEditor.title"
            maxlength="160"
            :readonly="busy"
          />
        </n-form-item>
        <n-form-item label="原文标题">
          <n-input
            v-model:value="materialEditor.sourceTitle"
            maxlength="180"
            :readonly="busy"
          />
        </n-form-item>
        <n-form-item label="版本（选填）">
          <n-input
            :value="materialEditor.sourceVersion ?? ''"
            maxlength="48"
            :readonly="busy"
            @update:value="
              (value: string) => {
                if (materialEditor) materialEditor.sourceVersion = value;
              }
            "
          />
        </n-form-item>
        <n-form-item label="资料正文">
          <n-input
            v-model:value="materialEditor.body"
            type="textarea"
            :autosize="{ minRows: 6, maxRows: 14 }"
            maxlength="12000"
            :readonly="busy"
          />
        </n-form-item>
        <LearningMediaEditor
          v-if="materialEditor.media"
          v-model="materialEditor.media"
          :body="materialEditor.body"
          :disabled="busy || uploading"
          @uploading="uploading = $event"
        />
        <n-form-item label="状态">
          <n-select
            v-model:value="materialEditor.status"
            :options="statusOptions"
            :disabled="busy || uploading"
          />
        </n-form-item>
        <n-space justify="end" class="save-bar">
          <n-button
            :disabled="busy || uploading"
            @click="materialEditor = undefined"
            >关闭</n-button
          >
          <n-button
            attr-type="submit"
            type="primary"
            :loading="busy"
            :disabled="busy || uploading"
            >保存资料</n-button
          >
        </n-space>
      </form>
    </n-modal>
  </section>
</template>

<style scoped>
.save-bar {
  position: sticky;
  bottom: 0;
  z-index: 2;
  padding: 12px 0;
  background: var(--bc-surface, #fff);
  border-top: 1px solid var(--bc-border);
}
.bank-header,
.bank-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.bank-header h1 {
  font-size: 24px;
  font-weight: 700;
}
.bank-header p,
.bank-row-copy small,
.bank-footer {
  color: #58677d;
}
.bank-filters {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr) auto;
  gap: 10px;
  margin-bottom: 14px;
}
.bank-list li {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 12px;
  border-bottom: 1px solid #e4eaf3;
  padding: 12px 0;
}
.bank-row-copy {
  min-width: 0;
  overflow-wrap: anywhere;
}
.bank-row-copy small {
  display: block;
  margin-top: 4px;
}
.bank-footer {
  margin-top: 14px;
}
.bank-modal {
  width: min(680px, calc(100vw - 28px));
}
.bank-editor {
  max-height: min(68vh, 720px);
  overflow-y: auto;
  padding-inline: 3px;
}
.bank-options {
  display: grid;
  gap: 8px;
  margin-bottom: 16px;
}
.bank-option {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 8px;
}
@media (max-width: 650px) {
  .bank-filters {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .bank-filters > :first-child {
    grid-column: 1 / -1;
  }
  .bank-list li {
    grid-template-columns: auto minmax(0, 1fr);
    gap: 8px;
  }
  .bank-row-copy {
    grid-column: 1 / -1;
  }
  .bank-list .n-button {
    justify-self: end;
  }
}
</style>
