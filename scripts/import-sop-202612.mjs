import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { starterBank } from '../prisma/learning/starter-question-bank.mjs';
import { sopBank } from '../prisma/learning/sop-202612.mjs';

const mode = process.argv[2] ?? '--check';
if (
  process.argv.length > 3 ||
  !['--check', '--preview', '--draft', '--publish'].includes(mode)
)
  throw new Error('请选择 --check、--preview、--draft 或 --publish');

const categories = [
  { code: 'staff', name: '岗位培训与协作', sortOrder: 60 },
  { code: 'service', name: '顾客接待与客诉', sortOrder: 70 },
  { code: 'member', name: '会员维护与社群', sortOrder: 80 },
  { code: 'equipment', name: '设备维护与安全', sortOrder: 90 }
];
const known = new Set([
  ...starterBank.map((x) => x.category.code),
  ...categories.map((x) => x.code)
]);
const normalize = (text) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/gu, '')
    .replace(/[?!.。！？]+$/u, '');
const hash = (stem) =>
  createHash('sha256').update(normalize(stem)).digest('hex');
const stems = new Set(
  starterBank.flatMap((g) => g.questions.map((q) => hash(q[2])))
);
const codes = new Set();
function unique(code) {
  if (!/^sop-202612-\d{2}(-[12])?$/.test(code) || codes.has(code))
    throw Error(code);
  codes.add(code);
}
const materials = [],
  questions = [];
const status = mode === '--publish' ? 'PUBLISHED' : 'DRAFT';
for (const group of sopBank) {
  const { categoryCode, material } = group;
  unique(material.code);
  if (
    !known.has(categoryCode) ||
    !material.title.trim() ||
    !material.sourceTitle.trim() ||
    !material.body.trim() ||
    group.questions.length !== 2
  )
    throw Error(material.code);
  materials.push({ ...material, categoryCode, status });
  for (const [
    code,
    sourceSection,
    stem,
    options,
    correctIndex,
    explanation
  ] of group.questions) {
    unique(code);
    const stemHash = hash(stem);
    if (
      !code.startsWith(material.code + '-') ||
      !sourceSection.trim() ||
      !normalize(stem) ||
      stems.has(stemHash) ||
      options.length !== 4 ||
      new Set(options.map(normalize)).size !== 4 ||
      options.some((x) => !normalize(x)) ||
      !Number.isInteger(correctIndex) ||
      correctIndex < 0 ||
      correctIndex > 3 ||
      !explanation.trim() ||
      !material.body.includes(explanation)
    )
      throw Error(code);
    stems.add(stemHash);
    questions.push({
      code,
      materialCode: material.code,
      sourceSection,
      stem,
      stemHash,
      options,
      correctIndex,
      explanation,
      status
    });
  }
}
if (
  materials.length !== 30 ||
  questions.length !== 60 ||
  new Set(materials.map((x) => x.sourceTitle)).size !== 30
)
  throw Error('来源数量不符');
console.log('校验通过，30 篇资料、60 道单选题。');

// Only insert missing records. Never overwrite editors' changes or republish archived content.
async function insertNew(table, rows) {
  const existing = await table.findMany({
    where: { code: { in: rows.map((x) => x.code) } }
  });
  const byCode = new Map(existing.map((x) => [x.code, x]));
  const missing = rows.filter((row) => {
    const prev = byCode.get(row.code);
    if (!prev) return true;
    if (Object.keys(row).some((k) => !isDeepStrictEqual(prev[k], row[k])))
      throw Error('已有内容或状态不一致，取消整批写入 ' + row.code);
    return false;
  });
  if (missing.length && mode !== '--preview')
    await table.createMany({ data: missing });
  return missing.length;
}
if (mode !== '--check') {
  if (!process.env.DATABASE_URL) throw Error('未指定数据库');
  const { PrismaClient } = await import('@prisma/client');
  const db = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
  try {
    const result = await db.$transaction(
      async (tx) => {
        const current = await tx.v2LearningQuestion.findMany({
          select: { code: true, stem: true, stemHash: true }
        });
        for (const q of questions) {
          if (
            current.some(
              (x) =>
                x.code !== q.code &&
                (x.stemHash === q.stemHash || hash(x.stem) === q.stemHash)
            )
          )
            throw Error('题干与库内重复 ' + q.code);
        }
        return {
          categories: await insertNew(tx.v2LearningCategory, categories),
          materials: await insertNew(tx.v2LearningMaterial, materials),
          questions: await insertNew(tx.v2LearningQuestion, questions)
        };
      },
      { timeout: 30000 }
    );
    console.log(mode, result);
  } finally {
    await db.$disconnect();
  }
}
