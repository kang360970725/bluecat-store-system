import assert from 'node:assert/strict';
import test from 'node:test';
import { groupPosts } from '../src/views/v2/post-groups.ts';

const stores = Array.from({ length: 16 }, (_, i) => ({
  id: String(i),
  name: '门店' + i
}));
const roles = [
  { id: 'a', name: '门店员工' },
  { id: 'b', name: '门店店长' }
];
function post(name, storeId, roleId = 'a', enabled = true) {
  return { id: name + storeId, name, storeId, roleId, enabled };
}

test('128 条门店岗位按名称展示为 8 组，各店岗位仍可独立编辑', () => {
  const names = [
    '吧员',
    '收银',
    '前台',
    '外场',
    '客服',
    '门店伙伴',
    '机动岗',
    '店长职能岗'
  ];
  const posts = names.flatMap((name) => stores.map((s) => post(name, s.id)));
  const groups = groupPosts({ posts, roles, stores });
  assert.equal(groups.length, 8);
  for (const g of groups) {
    assert.equal(g.activeStores.size, 16);
    assert.equal(g.commonRole, 'a');
    assert.equal(g.byStore.get('3').id, g.name + '3');
  }
});

test('同名不同角色不默认选角色，停用、失效及范围外门店不计入适用数量', () => {
  const posts = [
    post('VIP', '0'),
    post('vip', '1', 'b'),
    post('VIP', '2', 'a', false),
    post('VIP', '3', 'missing'),
    post('VIP', 'closed')
  ];
  const groups = groupPosts({ posts, roles, stores });
  assert.equal(groups.length, 1);
  const [g] = groups;
  assert.equal(g.commonRole, null);
  assert.equal(g.byStore.size, 4);
  assert.deepEqual([...g.activeStores], ['0', '1']);
  assert.equal(g.byStore.get('2').enabled, false);
  assert.equal(g.byStore.get('3').roleId, 'missing');
});

test('无可用门店时保留分组，角色失效时不得预选', () => {
  const [g] = groupPosts({
    posts: [post('前台', '0', 'removed')],
    roles,
    stores
  });
  assert.equal(g.activeStores.size, 0);
  assert.equal(g.byStore.size, 1);
  assert.equal(g.commonRole, null);
});
