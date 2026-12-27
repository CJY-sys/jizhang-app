const test = require('node:test');
const assert = require('node:assert/strict');
const { loadParser } = require('./helpers');
const P = loadParser();
const plain = x => JSON.parse(JSON.stringify(x));

function one(text) {
  const r = P.parseText(text, { learned: {}, userWords: {} });
  assert.equal(r.kind, 'records', `${text} 应解析为记账`);
  assert.equal(r.items.length, 1, `${text} 应只产生一笔，实际 ${r.items.length}`);
  return r.items[0];
}

test('品名/型号/数量里的数字不再误拆成多笔', () => {
  let r = one('A4纸 20');
  assert.equal(r.amount, 20); assert.equal(r.categoryId, 'telecom');
  r = one('A4纸20');
  assert.equal(r.amount, 20); assert.equal(r.categoryId, 'telecom');
  r = one('T3出行 20');
  assert.equal(r.amount, 20); assert.equal(r.categoryId, 'transport');
  r = one('买了3个苹果 15');
  assert.equal(r.amount, 15); assert.equal(r.categoryId, 'fruit');
  assert.equal(r.note, '苹果');
  r = one('买了3个苹果15');
  assert.equal(r.amount, 15); assert.equal(r.categoryId, 'fruit');
});

test('千分位金额先合并再解析', () => {
  let r = one('午饭 1,200元');
  assert.equal(r.amount, 1200); assert.equal(r.categoryId, 'dining');
  r = one('午饭 1,234,567元');
  assert.equal(r.amount, 1234567);
  // 普通逗号分多笔仍然有效
  const multi = P.parseText('午饭15，打车20', { learned: {}, userWords: {} });
  assert.equal(multi.items.length, 2);
  assert.deepEqual(plain(multi.items.map(i => i.amount)), [15, 20]);
});

test('正常无分隔/带空格/带单位/日期前缀的多笔与单笔不回归', () => {
  const cases = [
    ['午饭15 打车18', [[15, 'dining'], [18, 'transport']]],
    ['午饭 15 打车 18', [[15, 'dining'], [18, 'transport']]],
    ['饭60骑车50', [[60, 'dining'], [50, 'transport']]],
    ['午饭15元 打车20元', [[15, 'dining'], [20, 'transport']]],
    ['午饭十五 打车二十', [[15, 'dining'], [20, 'transport']]]
  ];
  for (const [text, expected] of cases) {
    const r = P.parseText(text, { learned: {}, userWords: {} });
    assert.equal(r.kind, 'records', text);
    assert.deepEqual(plain(r.items.map(i => [i.amount, i.categoryId])), expected, text);
  }
  const dated = P.parseText('今天午饭15，昨天打车18', { learned: {}, userWords: {} });
  assert.equal(dated.items[0].date, P.fmtDate(new Date()));
  const y = new Date(); y.setDate(y.getDate() - 1);
  assert.equal(dated.items[1].date, P.fmtDate(y));
});

test('英文大小写不敏感', () => {
  for (const text of ['wps会员25', 'WPS会员25']) {
    const r = one(text);
    assert.equal(r.categoryId, 'telecom', text);
  }
  assert.equal(one('airpods 1200').categoryId, 'shopping');
  assert.equal(one('AirPods 1200').categoryId, 'shopping');
});

test('12 个家电词唯一归到日用，不再并列追问', () => {
  for (const word of ['电饭煲', '微波炉', '烤箱', '电磁炉', '燃气灶', '油烟机', '冰箱', '洗衣机', '空调', '空气净化器', '吸尘器', '扫地机器人']) {
    const r = one(`${word} 300`);
    assert.equal(r.categoryId, 'housing', word);
    assert.deepEqual(plain(r.candidates), ['housing'], word);
  }
});

test('日期校验真实合法，周几当天不跳上周', () => {
  assert.equal(P.isValidDate('2024-02-29'), true);
  assert.equal(P.isValidDate('2026-02-29'), false);
  assert.equal(P.isValidDate('2026-02-30'), false);
  assert.equal(P.isValidDate('2026-99-99'), false);
  const today = P.fmtDate(new Date());
  assert.equal(P.parseDate('2026-02-30 午饭'), today);
  const cn = ['日', '一', '二', '三', '四', '五', '六'];
  const name = cn[new Date().getDay()];
  assert.equal(P.parseDate(`周${name}午饭`), today);
  const last = new Date(); last.setDate(last.getDate() - 7);
  assert.equal(P.parseDate(`上周${name}午饭`), P.fmtDate(last));
});

test('小数超过两位不会悄悄变成整数金额，区间不误拆两笔', () => {
  assert.ok(Number.isNaN(P.parseAmount('15.555')));
  const r = P.parseText('午饭 3-5', { learned: {}, userWords: {} });
  assert.notEqual(r.kind, 'records');
});
