  // ---------- 储蓄罐：每期结束自动结转净结余（正存负扣） ----------
  // 首期 = 最早有记录的周期（无记录时为当前期）；期初余额只计入首期，避免重复累计
  function firstCycle() {
    const dates = state.records.map(r => r.date).sort();
    return dates.length ? cycleStartFor(dates[0]) : currentCycle();
  }
  function cycleNet(cs) {
    const recs = cycleRecords(cs);
    let net = sum(recs, 'income') - sum(recs, 'expense');
    if (cs === firstCycle()) net += baseBalance();
    return roundMoney(net);
  }
  // 自动结转是“由流水推导出来的结果”，不是只增不减的历史：
  // 每次对账都按当前周期规则重算所有已结束周期，撤销旧规则/消失周期留下的结转。
  // 手动存取（in/external/out）是用户事实，原样保留；settle 日志每次重建，每个周期最多一条。
  function settlePiggy() {
    if (!state.piggy || typeof state.piggy !== 'object') state.piggy = { total: 0, settled: {}, logs: [] };
    const pg = state.piggy;
    if (!Array.isArray(pg.logs)) pg.logs = [];
    if (!pg.settled || typeof pg.settled !== 'object' || Array.isArray(pg.settled)) pg.settled = {};

    const closed = cycleList().slice(1); // [本期, 上一期, ...] → 去掉本期，其余都已结束
    const desired = {};
    const oldAt = {};
    for (const x of pg.logs) {
      if (x && x.type === 'settle' && x.cycle && oldAt[x.cycle] === undefined && Number.isFinite(Number(x.at))) oldAt[x.cycle] = Number(x.at);
    }
    for (const cs of closed) desired[cs] = cycleNet(cs);

    const manual = pg.logs.filter(x => x && x.type !== 'settle' && ['in', 'external', 'out'].includes(x.type) && Number.isFinite(Number(x.amount)));
    const auto = [];
    for (const cs of closed) {
      const net = desired[cs];
      if (!net) continue;
      const at = oldAt[cs] !== undefined ? oldAt[cs] : new Date(nextResetAfter(cs) + 'T00:00:00').getTime();
      auto.push({ cycle: cs, amount: net, at, type: 'settle' });
    }
    const logs = manual.concat(auto).sort((a, b) => (Number(a.at) || 0) - (Number(b.at) || 0));
    const total = roundMoney(logs.reduce((s, x) => s + (Number(x.amount) || 0), 0));
    const settled = {};
    for (const cs of closed) if (desired[cs]) settled[cs] = desired[cs];

    const changed = JSON.stringify({ total: pg.total, settled: pg.settled, logs: pg.logs }) !== JSON.stringify({ total, settled, logs });
    if (changed) { pg.total = total; pg.settled = settled; pg.logs = logs; save(); }
    return changed;
  }
  // 储蓄罐手动存取会生成一笔“转账”流水（存入=支出、取出=收入），统计页可选择排除
  // 新流水带 transfer 标记；旧流水按备注识别。转账流水只能通过储蓄罐操作生成/撤销，流水页禁止直接改删。
  function isTransfer(r) { return r.transfer === true || r.note === '储蓄罐存入' || r.note === '储蓄罐取出'; }
  function piggyIn(amount, fromBalance) {
    amount = roundMoney(amount);
    if (!(amount > 0)) return;
    const pg = state.piggy;
    pg.logs.push({ amount, at: Date.now(), type: fromBalance ? 'in' : 'external' });
    if (fromBalance) addRecords([{ type: 'expense', amount, categoryId: null, note: '储蓄罐存入', date: todayStr(), transfer: true }]);
    settlePiggy();
    save();
  }
  function piggyOut(amount) {
    amount = roundMoney(amount);
    if (!(amount > 0)) return;
    const pg = state.piggy;
    pg.logs.push({ amount: -amount, at: Date.now(), type: 'out' });
    addRecords([{ type: 'income', amount, incomeCat: '其他', note: '储蓄罐取出', date: todayStr(), transfer: true }]);
    settlePiggy();
    save();
  }
