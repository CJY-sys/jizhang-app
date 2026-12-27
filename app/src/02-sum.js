  // ---------- 汇总 ----------
  function totalBudget() { return state.ledgers.reduce((s, l) => s + (Number(l.budget) || 0), 0); }
  function baseBalance() { return Number(state.settings.initialBalance) || 0; }
  // 期初余额是一次性起始资金：只计入最早有流水的那一期，之后各期只算当期流量。
  // 储蓄罐、账本、统计、AI 摘要全部走这里，避免同一笔底钱被重复计入。
  function cycleBase(cs) { return cs === firstCycle() ? baseBalance() : 0; }
  // 本期结余 = 首期期初余额 + 本期收入 − 本期全部支出；子账本额度只是使用上限，不进结余
  function cycleBalance(cs) {
    const r = cycleRecords(cs);
    return roundMoney(cycleBase(cs) + sum(r, 'income') - sum(r, 'expense'));
  }
  // 子账本已用金额的唯一口径：按 ledgerId 归集，账本卡、聊天预警、AI 摘要共用
  function ledgerSpent(ledger, cs) {
    if (!ledger) return 0;
    return roundMoney(cycleRecords(cs || currentCycle())
      .filter(r => r.type === 'expense' && r.ledgerId === ledger.id)
      .reduce((s, r) => s + (Number(r.amount) || 0), 0));
  }
