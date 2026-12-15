import { createHash } from 'node:crypto';
import { starterBank } from '../prisma/learning/starter-question-bank.mjs';

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== '--apply')) {
  throw new Error(
    '用法：node scripts/import-learning-question-bank.mjs [--apply]'
  );
}

const normalize = (text) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/gu, '')
    .replace(/[?!.。！？]+$/u, '');
const categories = [];
const materials = [];
const questions = [];
const categoriesSeen = new Set();
const materialsSeen = new Set();
const questionsSeen = new Set();
const stemsSeen = new Set();

function addUnique(seen, value, label) {
  if (!value || seen.has(value))
    throw new Error(`${label}为空或重复：${value}`);
  seen.add(value);
}

for (const group of starterBank) {
  const { category, material } = group;
  addUnique(categoriesSeen, category.code, '分类编码');
  addUnique(materialsSeen, material.code, '资料编码');
  if (
    !material.title.trim() ||
    !material.sourceTitle.trim() ||
    !material.body.trim()
  ) {
    throw new Error(`资料缺少标题、正文或来源：${material.code}`);
  }
  categories.push(category);
  materials.push({ ...material, categoryCode: category.code });

  for (const [
    code,
    sourceSection,
    stem,
    options,
    correctIndex,
    explanation
  ] of group.questions) {
    addUnique(questionsSeen, code, '题目编码');
    const normalizedStem = normalize(stem);
    addUnique(stemsSeen, normalizedStem, '题干');
    const normalizedOptions = options.map(normalize);
    if (
      !sourceSection.trim() ||
      !explanation.trim() ||
      options.length !== 4 ||
      normalizedOptions.some((option) => !option) ||
      new Set(normalizedOptions).size !== options.length ||
      !Number.isInteger(correctIndex) ||
      correctIndex < 0 ||
      correctIndex >= options.length
    ) {
      throw new Error(`单选题格式有误：${code}`);
    }
    questions.push({
      code,
      materialCode: material.code,
      sourceSection,
      stem,
      options,
      correctIndex,
      explanation,
      stemHash: createHash('sha256').update(normalizedStem).digest('hex')
    });
  }
}

console.log(
  `已校验 ${categories.length} 个分类、${materials.length} 篇资料、${questions.length} 道单选题。`
);

if (args[0] === '--apply') {
  if (!process.env.DATABASE_URL)
    throw new Error('请通过环境变量提供已迁移的目标 DATABASE_URL。');
  const { PrismaClient } = await import('@prisma/client');
  const db = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
  try {
    await db.$transaction(async (tx) => {
      // Existing material and question codes may have been reviewed or edited after import.
      for (const category of categories) {
        await tx.v2LearningCategory.upsert({
          where: { code: category.code },
          create: category,
          update: {}
        });
      }
      for (const material of materials) {
        await tx.v2LearningMaterial.upsert({
          where: { code: material.code },
          create: material,
          update: {}
        });
      }
      for (const question of questions) {
        await tx.v2LearningQuestion.upsert({
          where: { code: question.code },
          create: question,
          update: {}
        });
      }
    });
    console.log('已导入基础题库。新增资料和题目为草稿，已有记录保留。');
  } finally {
    await db.$disconnect();
  }
}
