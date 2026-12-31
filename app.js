(() => {
  const STORAGE_KEY = 'duo_balance_pwa_v1';
  const THEME_KEY = 'duo_balance_theme_v1';

  const todayISO = () => {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };

  const addDaysISO = (days) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };

  const createDemoState = () => ({
    isDemo: true,
    filter: 'upcoming',
    banks: [
      { id: 'b1', name: 'HSBC 滙豐儲蓄', balance: 28500, type: 'bank', note: '出糧／主要戶口' },
      { id: 'b2', name: '中銀香港 BOCHK', balance: 12400, type: 'bank', note: '備用儲蓄' },
      { id: 'b3', name: '八達通 / PayMe', balance: 860, type: 'digital', note: '日常交通與小額消費' }
    ],
    expenses: [
      { id: 'inc1', kind: 'income', title: '月底出糧（薪金）', amount: 26000, dueDate: addDaysISO(2), category: '出糧／薪金', bankId: 'b1', recurring: true, paid: false, source: 'manual' },
      { id: 'e1', kind: 'expense', title: '下月房租', amount: 13500, dueDate: addDaysISO(3), category: '固定帳單', bankId: 'b1', recurring: true, paid: false, source: 'manual' },
      { id: 'e2', kind: 'expense', title: 'HSBC 信用卡月結單', amount: 4820, dueDate: addDaysISO(7), category: '信用卡數', bankId: 'b1', recurring: true, paid: false, source: 'manual' },
      { id: 'e3', kind: 'expense', title: '週末朋友聚餐', amount: 650, dueDate: addDaysISO(5), category: '餐飲聚會', bankId: 'b3', recurring: false, paid: false, source: 'manual' },
      { id: 'e4', kind: 'expense', title: 'iCloud+ & 串流訂閱', amount: 168, dueDate: addDaysISO(10), category: '訂閱服務', bankId: 'b1', recurring: true, paid: false, source: 'manual' }
    ]
  });

  const EXPENSE_CATEGORIES = [
    { value: '固定帳單', label: '固定帳單（租／水電／電話）' },
    { value: '信用卡數', label: '信用卡月結單' },
    { value: '餐飲聚會', label: '餐飲聚會' },
    { value: '交通出行', label: '交通出行' },
    { value: '購物消費', label: '購物消費' },
    { value: '訂閱服務', label: '訂閱服務' },
    { value: '其他', label: '其他' }
  ];

  const INCOME_CATEGORIES = [
    { value: '出糧／薪金', label: '出糧／薪金' },
    { value: '獎金／佣金', label: '獎金／佣金' },
    { value: '收款／轉帳', label: '收款／轉帳（FPS／PayMe）' },
    { value: '投資股息', label: '投資股息／利息' },
    { value: '退稅／退款', label: '退稅／退款' },
    { value: '其他收入', label: '其他收入' }
  ];

  const isIncomeItem = (item) => item && item.kind === 'income';
  const isTransferItem = (item) => item && item.kind === 'transfer';
  const isExpenseItem = (item) => item && !isIncomeItem(item) && !isTransferItem(item);

  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const EXCLUDE_NAME_RE = /樓按|按揭|供樓|貸款|借貸|loan|mortgage/i;

  // Accounts such as 樓按 / mortgage are tracked, but their money is NOT counted as spendable (可用額).
  // Explicit user setting wins; otherwise auto-detect by account type or name.
  function isExcludedBank(bank) {
    if (!bank) return false;
    if (bank.excludeFromAvailable === true) return true;
    if (bank.excludeFromAvailable === false) return false;
    return bank.type === 'loan' || EXCLUDE_NAME_RE.test(bank.name || '');
  }

  function isExcludedBankId(id) {
    if (!id) return false;
    return isExcludedBank(state.banks.find((b) => b.id === id));
  }

  function resolveItemBankId(item) {
    if (item.bankId && state.banks.some((b) => b.id === item.bankId)) return item.bankId;
    return state.banks[0]?.id;
  }

  // Effect of an executed transfer on 可用額: included -> excluded deducts, excluded -> included adds.
  function transferAvailEffect(tr) {
    if (tr._insufficientFunds) return 0;
    const fromEx = isExcludedBankId(tr.fromBankId);
    const toEx = isExcludedBankId(tr.toBankId);
    const amt = Number(tr.amount) || 0;
    if (!fromEx && toEx) return -amt;
    if (fromEx && !toEx) return amt;
    return 0;
  }

  // Executes transfers against pre-expense funds (start + income), multi-pass so chained A -> B -> C resolves in any order.
  function resolveTransfers(transfers, preExp, transferIn, transferOut) {
    const resolved = new Array(transfers.length).fill(false);
    let progressed = true;
    while (progressed) {
      progressed = false;
      transfers.forEach((tr, idx) => {
        if (resolved[idx]) return;
        const amt = Number(tr.amount) || 0;
        const fromId = tr.fromBankId;
        const toId = tr.toBankId;
        const valid = Boolean(fromId && toId && fromId !== toId && preExp[fromId] !== undefined && preExp[toId] !== undefined);
        if (valid && preExp[fromId] >= amt) {
          resolved[idx] = true;
          progressed = true;
          preExp[fromId] = r2(preExp[fromId] - amt);
          preExp[toId] = r2(preExp[toId] + amt);
          transferOut[fromId] = r2(transferOut[fromId] + amt);
          transferIn[toId] = r2(transferIn[toId] + amt);
        }
      });
    }
    let insufficient = 0;
    transfers.forEach((tr, idx) => {
      if (resolved[idx]) {
        tr._insufficientFunds = false;
        return;
      }
      const amt = Number(tr.amount) || 0;
      const avail = tr.fromBankId && preExp[tr.fromBankId] !== undefined ? preExp[tr.fromBankId] : 0;
      tr._insufficientFunds = true;
      tr._availableAmount = Math.max(0, avail);
      tr._shortfall = r2(amt - Math.max(0, avail));
      insufficient += 1;
    });
    return insufficient;
  }

  let state = loadState();
  let undoSnapshot = null;
  let toastTimer = null;
  let lastForecasts = [];
  const openBreakdownMonths = new Set();
  let breakdownInitialized = false;

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDemoState();
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.banks) || !Array.isArray(parsed.expenses)) {
        return createDemoState();
      }
      return parsed;
    } catch {
      return createDemoState();
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota issues
    }
  }

  const fmtHKD = (val) => {
    const num = Number(val) || 0;
    const abs = Math.abs(num);
    const formatted = abs.toLocaleString('zh-HK', {
      minimumFractionDigits: abs % 1 === 0 ? 0 : 1,
      maximumFractionDigits: 2
    });
    return num < 0 ? `-HK$${formatted}` : `HK$${formatted}`;
  };

  const uid = (prefix) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

  const parseAmount = (raw) => {
    const cleaned = String(raw || '').replace(/[^\d.-]/g, '');
    if (!cleaned) return NaN;
    const n = Number(cleaned);
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
  };

  const typeLabelMap = {
    bank: '銀行戶口',
    digital: '電子錢包',
    cash: '現金',
    savings: '儲蓄／定期',
    loan: '樓按／貸款'
  };

  const chartColors = [
    'var(--chart-1)',
    'var(--chart-2)',
    'var(--chart-3)',
    'var(--chart-4)'
  ];

  function inferCategory(merchant) {
    const m = String(merchant || '').toLowerCase();
    if (/starbucks|pacific|mcdonald|kfc|cafe|coffee|茶|飯|餐廳|麵|壽司|sushi|deliveroo|foodpanda|keeta|eat/.test(m)) {
      return '餐飲聚會';
    }
    if (/uber|mtr|港鐵|kmb|九巴|citybus|taxi|的士|octopus|八達通|shell|esso|parking|泊車/.test(m)) {
      return '交通出行';
    }
    if (/parknshop|百佳|wellcome|惠康|7-eleven|circle k|ok便利|hktvmall|donki|aeon|uniqlo|apple store|amazon|taobao|shopping/.test(m)) {
      return '購物消費';
    }
    if (/icloud|netflix|spotify|youtube|disney|chatgpt|claude|subscription|月費/.test(m)) {
      return '訂閱服務';
    }
    if (/rent|租|clp|中電|hke|towngas|煤氣|水務|hkbn|pccw|csl|smartone/.test(m)) {
      return '固定帳單';
    }
    return '其他';
  }

  function matchBankByCard(cardName) {
    if (!state.banks.length) return null;
    const needle = String(cardName || '').trim().toLowerCase();
    if (needle) {
      const exact = state.banks.find((b) =>
        b.name.toLowerCase().includes(needle) ||
        needle.includes(b.name.toLowerCase()) ||
        (b.note && b.note.toLowerCase().includes(needle))
      );
      if (exact) return exact;
    }
    return state.banks[0];
  }

  function daysRemainingInMonth() {
    const now = new Date();
    const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    return Math.max(1, lastDay - now.getDate() + 1);
  }

  function getYearMonthParts(offset = 0) {
    const now = new Date();
    const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    const year = d.getFullYear();
    const month = d.getMonth() + 1;
    const ym = `${year}-${String(month).padStart(2, '0')}`;
    const daysInMonth = new Date(year, month, 0).getDate();
    return { year, month, ym, daysInMonth, offset };
  }

  function monthsBetween(ymA, ymB) {
    const [y1, m1] = ymA.split('-').map(Number);
    const [y2, m2] = ymB.split('-').map(Number);
    return (y2 - y1) * 12 + (m2 - m1);
  }

  function formatMonthPillTag(m, currentYear) {
    if (m.offset === 0) return `現在・${m.month}月`;
    const ymLabel = m.year === currentYear ? `${m.month}月` : `${m.year}/${m.month}月`;
    if (m.offset === 1) return `下月・${ymLabel}`;
    return `將來・${ymLabel}`;
  }

  function formatMonthHeading(m) {
    if (m.offset === 0) return `預計總額・現在（${m.year}年${m.month}月）`;
    if (m.offset === 1) return `預計總額・下月（${m.year}年${m.month}月）`;
    return `預計總額・將來（${m.year}年${m.month}月）`;
  }

  function projectDateToMonth(iso, targetYear, targetMonth) {
    const daysInTarget = new Date(targetYear, targetMonth, 0).getDate();
    let day = 1;
    if (iso && iso.length >= 10) {
      const parsedDay = Number(iso.slice(8, 10));
      if (Number.isFinite(parsedDay) && parsedDay >= 1) {
        day = Math.min(parsedDay, daysInTarget);
      }
    }
    return `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  function autoRolloverRecurringItems() {
    const current = getYearMonthParts(0);
    const archivedCopies = [];
    let rolledCount = 0;

    state.expenses.forEach((e) => {
      if (!e.recurring || !e.paid) return;
      const itemYM = (e.dueDate && e.dueDate.length >= 7) ? e.dueDate.slice(0, 7) : current.ym;
      if (itemYM < current.ym) {
        archivedCopies.push({
          ...JSON.parse(JSON.stringify(e)),
          id: uid('hist'),
          recurring: false,
          paid: true
        });
        e.dueDate = projectDateToMonth(e.dueDate, current.year, current.month);
        e.paid = false;
        rolledCount += 1;
      }
    });

    if (rolledCount > 0) {
      state.expenses.push(...archivedCopies);
      saveState();
      showToast(`已進入 ${current.year}年${current.month}月：${rolledCount} 筆每月固定項目已自動跳轉為本月待處理`, false);
    }
  }

  function buildMonthlyForecast(totalBank) {
    const current = getYearMonthParts(0);
    let maxOffset = 5; // Now + next 5 months by default
    state.expenses.forEach((e) => {
      if (!e.paid && e.dueDate && e.dueDate.length >= 7) {
        const diff = monthsBetween(current.ym, e.dueDate.slice(0, 7));
        if (diff > maxOffset && diff <= 11) {
          maxOffset = diff;
        }
      }
    });

    const forecasts = [];
    let runningStart = Math.round(totalBank * 100) / 100;
    const bankRunning = {};
    state.banks.forEach((b) => {
      bankRunning[b.id] = Math.round((Number(b.balance) || 0) * 100) / 100;
    });

    for (let offset = 0; offset <= maxOffset; offset += 1) {
      const m = getYearMonthParts(offset);
      const incomes = [];
      const expenses = [];
      const excludedFlows = [];
      const transfers = [];
      const bankIncomeIn = {};
      const bankExpenseOut = {};
      const bankTransferIn = {};
      const bankTransferOut = {};
      state.banks.forEach((b) => {
        bankIncomeIn[b.id] = 0;
        bankExpenseOut[b.id] = 0;
        bankTransferIn[b.id] = 0;
        bankTransferOut[b.id] = 0;
      });

      state.expenses.forEach((e) => {
        const itemYM = (e.dueDate && e.dueDate.length >= 7) ? e.dueDate.slice(0, 7) : current.ym;
        let include = false;

        if (!e.recurring) {
          if (!e.paid) {
            if (offset === 0) include = itemYM <= current.ym;
            else include = itemYM === m.ym;
          }
        } else if (offset === 0) {
          include = !e.paid && itemYM <= current.ym;
        } else {
          // Monthly recurring items (income, expense & internal transfers) roll into every future month
          include = !(m.ym === itemYM && e.paid);
        }

        if (!include) return;

        const amt = Number(e.amount) || 0;
        const projected = (offset > 0 && e.recurring)
          ? { ...e, dueDate: projectDateToMonth(e.dueDate, m.year, m.month), paid: false, _isProjectedFuture: true }
          : e;

        if (isTransferItem(e)) {
          transfers.push({ ...projected });
          return;
        }

        const targetId = resolveItemBankId(e);
        const excluded = isExcludedBankId(targetId);
        if (isIncomeItem(e)) {
          (excluded ? excludedFlows : incomes).push(projected);
          if (targetId && bankIncomeIn[targetId] !== undefined) {
            bankIncomeIn[targetId] = r2(bankIncomeIn[targetId] + amt);
          }
        } else {
          (excluded ? excludedFlows : expenses).push(projected);
          if (targetId && bankExpenseOut[targetId] !== undefined) {
            bankExpenseOut[targetId] = r2(bankExpenseOut[targetId] + amt);
          }
        }
      });

      // Evaluate transfers against pre-expense available balance (start + income), with multi-pass support for chained transfers (e.g. A -> B -> C)
      const bankPreExpense = {};
      state.banks.forEach((b) => {
        bankPreExpense[b.id] = r2(bankRunning[b.id] + bankIncomeIn[b.id]);
      });
      const insufficientTransferCount = resolveTransfers(transfers, bankPreExpense, bankTransferIn, bankTransferOut);

      // Transfers into 樓按-type accounts leave the spendable pool -> treated as expenses (deduct 可用額)
      const availOutTransfers = [];
      const availInTransfers = [];
      transfers.forEach((tr) => {
        const eff = transferAvailEffect(tr);
        tr._availEffect = eff;
        if (eff < 0) availOutTransfers.push(tr);
        else if (eff > 0) availInTransfers.push(tr);
      });

      const sumAmt = (list) => r2(list.reduce((s, e) => s + (Number(e.amount) || 0), 0));
      const incomeItemsSum = sumAmt(incomes);
      const expenseItemsSum = sumAmt(expenses);
      const transferAvailIn = sumAmt(availInTransfers);
      const transferAvailOut = sumAmt(availOutTransfers);
      const incomeSum = r2(incomeItemsSum + transferAvailIn);
      const expenseSum = r2(expenseItemsSum + transferAvailOut);
      const endBalance = r2(runningStart + incomeSum - expenseSum);

      const bankSnapshots = {};
      state.banks.forEach((b) => {
        const start = bankRunning[b.id];
        const incIn = bankIncomeIn[b.id];
        const trIn = bankTransferIn[b.id];
        const expOut = bankExpenseOut[b.id];
        const trOut = bankTransferOut[b.id];
        const dIn = r2(incIn + trIn);
        const dOut = r2(expOut + trOut);
        const end = r2(start + dIn - dOut);
        bankSnapshots[b.id] = {
          start,
          incomeIn: incIn,
          transferIn: trIn,
          expenseOut: expOut,
          transferOut: trOut,
          deltaIn: dIn,
          deltaOut: dOut,
          end,
          excluded: isExcludedBank(b)
        };
        bankRunning[b.id] = end;
      });

      forecasts.push({
        key: m.ym,
        ...m,
        startBalance: runningStart,
        incomeSum,
        expenseSum,
        incomeItemsSum,
        expenseItemsSum,
        transferAvailIn,
        transferAvailOut,
        incomes,
        expenses,
        excludedFlows,
        transfers,
        availOutTransfers,
        availInTransfers,
        insufficientTransferCount,
        allItems: [...incomes, ...expenses, ...excludedFlows, ...transfers],
        bankSnapshots,
        endBalance
      });

      runningStart = endBalance;
    }

    return { current, forecasts };
  }

  // "全部待處理" view: all unpaid items at once, with the same 可用額 rules as the monthly forecast.
  function computeAllPendingView() {
    const snapshots = {};
    const preExp = {};
    const trIn = {};
    const trOut = {};
    state.banks.forEach((b) => {
      const start = r2(b.balance);
      snapshots[b.id] = { start, incomeIn: 0, transferIn: 0, expenseOut: 0, transferOut: 0, end: start, excluded: isExcludedBank(b) };
      trIn[b.id] = 0;
      trOut[b.id] = 0;
    });

    const incomes = [];
    const expenses = [];
    const excludedFlows = [];
    const transfers = [];
    state.expenses.forEach((e) => {
      if (e.paid) return;
      if (isTransferItem(e)) {
        transfers.push({ ...e });
        return;
      }
      const amt = Number(e.amount) || 0;
      const bid = resolveItemBankId(e);
      const excluded = isExcludedBankId(bid);
      if (isIncomeItem(e)) {
        (excluded ? excludedFlows : incomes).push(e);
        if (bid && snapshots[bid]) snapshots[bid].incomeIn = r2(snapshots[bid].incomeIn + amt);
      } else {
        (excluded ? excludedFlows : expenses).push(e);
        if (bid && snapshots[bid]) snapshots[bid].expenseOut = r2(snapshots[bid].expenseOut + amt);
      }
    });

    state.banks.forEach((b) => {
      preExp[b.id] = r2(snapshots[b.id].start + snapshots[b.id].incomeIn);
    });
    resolveTransfers(transfers, preExp, trIn, trOut);

    const availOutTransfers = [];
    const availInTransfers = [];
    transfers.forEach((tr) => {
      const eff = transferAvailEffect(tr);
      tr._availEffect = eff;
      if (eff < 0) availOutTransfers.push(tr);
      else if (eff > 0) availInTransfers.push(tr);
    });

    state.banks.forEach((b) => {
      const s = snapshots[b.id];
      s.transferIn = trIn[b.id];
      s.transferOut = trOut[b.id];
      s.end = r2(s.start + s.incomeIn + s.transferIn - s.expenseOut - s.transferOut);
    });

    const sumAmt = (list) => r2(list.reduce((s, e) => s + (Number(e.amount) || 0), 0));
    return {
      snapshots,
      incomes,
      expenses,
      excludedFlows,
      transfers,
      availOutTransfers,
      availInTransfers,
      incomeSum: r2(sumAmt(incomes) + sumAmt(availInTransfers)),
      expenseSum: r2(sumAmt(expenses) + sumAmt(availOutTransfers))
    };
  }

  // Treat executed transfers into 樓按-type accounts as expense lines (for category bars / previews)
  function transferAsFlowItem(tr) {
    const toName = state.banks.find((b) => b.id === tr.toBankId)?.name || '不計入帳戶';
    const fromName = state.banks.find((b) => b.id === tr.fromBankId)?.name || '不計入帳戶';
    return {
      ...tr,
      category: tr._availEffect < 0 ? `轉往${toName}` : `由${fromName}轉入`
    };
  }

  function formatShortDate(iso) {
    if (!iso) return '未設日期';
    const parts = iso.split('-');
    if (parts.length !== 3) return iso;
    const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const diffDays = Math.round((d - today) / 86400000);
    const md = `${Number(parts[1])}/${Number(parts[2])}`;
    if (diffDays === 0) return `今天 (${md})`;
    if (diffDays === 1) return `明天 (${md})`;
    if (diffDays > 1 && diffDays <= 7) return `${diffDays} 天後 (${md})`;
    if (diffDays < 0) return `已過期 (${md})`;
    return md;
  }

  function showToast(message, allowUndo = false) {
    const toast = document.getElementById('statusToast');
    const textEl = document.getElementById('statusToastText');
    const undoBtn = document.getElementById('statusUndoBtn');
    textEl.textContent = message;
    undoBtn.classList.toggle('hidden', !allowUndo);
    toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.classList.add('hidden');
    }, 4500);
  }

  function snapshotForUndo() {
    undoSnapshot = JSON.parse(JSON.stringify(state));
  }

  function logApplePayTransaction({ merchant, amount, category, cardName }) {
    const amt = parseAmount(amount);
    if (Number.isNaN(amt) || amt <= 0) return false;
    const cleanMerchant = String(merchant || 'Apple Pay 消費').trim().slice(0, 60) || 'Apple Pay 消費';
    const resolvedCategory = category || inferCategory(cleanMerchant);
    const targetBank = matchBankByCard(cardName);

    snapshotForUndo();
    state.isDemo = false;
    if (targetBank) {
      targetBank.balance = Math.round(((Number(targetBank.balance) || 0) - amt) * 100) / 100;
    }
    state.expenses.unshift({
      id: uid('ap'),
      kind: 'expense',
      title: cleanMerchant,
      amount: amt,
      dueDate: todayISO(),
      category: resolvedCategory,
      bankId: targetBank ? targetBank.id : '',
      recurring: false,
      paid: true,
      source: 'apple-pay'
    });
    saveState();
    render();
    const bankSuffix = targetBank ? `（已扣「${targetBank.name}」）` : '';
    showToast(`Apple Pay 自動入帳：${cleanMerchant} -${fmtHKD(amt)}${bankSuffix}`, true);
    return true;
  }

  function processIncomingShortcutURL() {
    const params = new URLSearchParams(window.location.search);
    if (params.get('ap') !== '1' && !params.has('amount')) return;
    const amount = params.get('amount');
    const merchant = params.get('merchant') || params.get('title') || 'Apple Pay 消費';
    const cardName = params.get('card') || '';
    const category = params.get('category') || '';

    const ok = logApplePayTransaction({ merchant, amount, category, cardName });
    if (ok) {
      const cleanUrl = `${window.location.origin}${window.location.pathname}`;
      window.history.replaceState({}, document.title, cleanUrl);
    }
  }

  function render() {
    const availableBanks = state.banks.filter((b) => !isExcludedBank(b));
    const excludedBanks = state.banks.filter((b) => isExcludedBank(b));
    const totalBank = r2(availableBanks.reduce((sum, b) => sum + (Number(b.balance) || 0), 0));
    const excludedTotal = r2(excludedBanks.reduce((sum, b) => sum + (Number(b.balance) || 0), 0));
    const pendingItems = state.expenses.filter((e) => !e.paid);
    const completedItems = state.expenses.filter((e) => e.paid);

    const allView = computeAllPendingView();
    const allUpcomingExpenses = allView.expenses;
    const allUpcomingIncomes = allView.incomes;
    const allExpenseSum = allView.expenseSum;
    const allIncomeSum = allView.incomeSum;
    const allNetBalance = r2(totalBank + allIncomeSum - allExpenseSum);

    const { current, forecasts } = buildMonthlyForecast(totalBank);
    const validKeys = new Set(forecasts.map((f) => f.key));
    validKeys.add('all');
    if (!state.selectedMonth || !validKeys.has(state.selectedMonth)) {
      state.selectedMonth = current.ym;
    }

    // Render Month Forecast Strip
    const strip = document.getElementById('monthForecastStrip');
    strip.innerHTML = '';

    forecasts.forEach((f) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.role = 'tab';
      btn.className = 'month-pill';
      btn.setAttribute('aria-selected', String(state.selectedMonth === f.key));

      const tag = document.createElement('span');
      tag.className = 'month-pill-tag';
      tag.textContent = formatMonthPillTag(f, current.year);

      const val = document.createElement('span');
      val.className = `month-pill-val tabular-nums${f.endBalance < 0 ? ' is-negative' : ''}`;
      val.textContent = fmtHKD(f.endBalance);

      const monthNet = Math.round((f.incomeSum - f.expenseSum) * 100) / 100;
      const delta = document.createElement('span');
      delta.className = 'month-pill-delta tabular-nums';
      if (monthNet > 0) {
        delta.textContent = `淨 +${fmtHKD(monthNet)}`;
        delta.style.color = 'var(--success)';
      } else if (monthNet < 0) {
        delta.textContent = `淨 ${fmtHKD(monthNet)}`;
        delta.style.color = 'var(--warning)';
      } else {
        delta.textContent = '無待扣變動';
      }

      btn.append(tag, val, delta);
      btn.addEventListener('click', () => {
        state.selectedMonth = f.key;
        state.filter = 'month';
        saveState();
        render();
      });
      strip.appendChild(btn);
    });

    // Append "全部待處理" pill at the end
    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.role = 'tab';
    allBtn.className = 'month-pill';
    allBtn.setAttribute('aria-selected', String(state.selectedMonth === 'all'));

    const allTag = document.createElement('span');
    allTag.className = 'month-pill-tag';
    allTag.textContent = '全部待處理';

    const allVal = document.createElement('span');
    allVal.className = `month-pill-val tabular-nums${allNetBalance < 0 ? ' is-negative' : ''}`;
    allVal.textContent = fmtHKD(allNetBalance);

    const allDelta = document.createElement('span');
    allDelta.className = 'month-pill-delta tabular-nums';
    const allDiff = Math.round((allIncomeSum - allExpenseSum) * 100) / 100;
    allDelta.textContent = allDiff === 0 ? '無待處理' : `淨 ${allDiff > 0 ? '+' : ''}${fmtHKD(allDiff)}`;

    allBtn.append(allTag, allVal, allDelta);
    allBtn.addEventListener('click', () => {
      state.selectedMonth = 'all';
      if (state.filter === 'month') state.filter = 'upcoming';
      saveState();
      render();
    });
    strip.appendChild(allBtn);

    const lastForecast = forecasts[forecasts.length - 1];
    const futureMonths = forecasts.slice(1);
    const minFuture = futureMonths.reduce((min, item) => (!min || item.endBalance < min.endBalance ? item : min), null);
    const rangeHintEl = document.getElementById('monthRangeHint');
    if (minFuture && minFuture.endBalance < forecasts[0].endBalance) {
      const mLabel = minFuture.year === current.year ? `${minFuture.month}月` : `${minFuture.year}/${minFuture.month}月`;
      rangeHintEl.textContent = `未來最低：${mLabel} ${fmtHKD(minFuture.endBalance)}`;
      rangeHintEl.style.color = minFuture.endBalance < 0 ? 'var(--error)' : 'var(--warning)';
      rangeHintEl.style.fontWeight = '600';
    } else {
      rangeHintEl.textContent = `${current.month}月 → ${lastForecast.year === current.year ? `${lastForecast.month}月` : `${lastForecast.year}/${lastForecast.month}月`}`;
      rangeHintEl.style.color = 'var(--muted)';
      rangeHintEl.style.fontWeight = '400';
    }

    // Populate Hero Card from selected month (or 'all')
    const isAllView = state.selectedMonth === 'all';
    const activeForecast = isAllView ? null : forecasts.find((f) => f.key === state.selectedMonth);

    const displayStart = isAllView ? totalBank : activeForecast.startBalance;
    const displayIncome = isAllView ? allIncomeSum : activeForecast.incomeSum;
    const displayExpense = isAllView ? allExpenseSum : activeForecast.expenseSum;
    const displayIncomeCount = isAllView
      ? (allUpcomingIncomes.length + allView.availInTransfers.length)
      : (activeForecast.incomes.length + activeForecast.availInTransfers.length);
    const displayExpenseCount = isAllView
      ? (allUpcomingExpenses.length + allView.availOutTransfers.length)
      : (activeForecast.expenses.length + activeForecast.availOutTransfers.length);
    const netBalance = isAllView ? allNetBalance : activeForecast.endBalance;
    const totalFunds = displayStart + displayIncome;

    const daysBasis = (isAllView || activeForecast.offset === 0)
      ? daysRemainingInMonth()
      : activeForecast.daysInMonth;
    const dailySafe = netBalance > 0 ? netBalance / daysBasis : 0;

    document.getElementById('summary-heading').textContent = isAllView
      ? '預計總額・全部待處理'
      : formatMonthHeading(activeForecast);

    document.getElementById('actualTotalHeroDisplay').textContent = fmtHKD(totalBank);
    const excludedSub = excludedBanks.length > 0
      ? `（不含 ${excludedBanks.map((b) => b.name).join('、')} ${fmtHKD(excludedTotal)}）`
      : '';
    document.getElementById('actualAccountsHeroSub').textContent = `${availableBanks.length} 個可用帳戶${excludedSub}`;

    const deltaVsActual = Math.round((netBalance - totalBank) * 100) / 100;
    const deltaEl = document.getElementById('projectedDeltaDisplay');
    if (deltaVsActual > 0) {
      deltaEl.textContent = `較實際多 +${fmtHKD(deltaVsActual)}`;
      deltaEl.style.color = 'var(--success)';
    } else if (deltaVsActual < 0) {
      deltaEl.textContent = `較實際少 ${fmtHKD(deltaVsActual)}`;
      deltaEl.style.color = netBalance < 0 ? 'var(--error)' : 'var(--warning)';
    } else {
      deltaEl.textContent = '與目前實際總額相同';
      deltaEl.style.color = 'var(--muted)';
    }

    const noteEl = document.getElementById('selectedMonthNote');
    const calloutEl = document.getElementById('futureItemsCallout');
    const calloutTextEl = document.getElementById('futureItemsCalloutText');
    const jumpBtn = document.getElementById('jumpNextMonthBtn');
    calloutEl.classList.add('hidden');

    const formatPreviewItem = (x) => {
      const sign = (isIncomeItem(x) || (x._availEffect || 0) > 0) ? '+' : '-';
      return `${x.title}(${sign}${fmtHKD(x.amount)})`;
    };

    if (isAllView) {
      noteEl.textContent = '以目前可用帳戶實際總額，一次加減全部未完成收支（含轉往樓按等不計入帳戶）計算。';
    } else if (activeForecast.offset === 0) {
      const combinedNow = [
        ...activeForecast.incomes,
        ...activeForecast.availInTransfers,
        ...activeForecast.expenses,
        ...activeForecast.availOutTransfers
      ];
      if (combinedNow.length > 0) {
        const previewNames = combinedNow.slice(0, 3).map(formatPreviewItem).join('、');
        const extra = combinedNow.length > 3 ? ` 等共 ${combinedNow.length} 筆` : '';
        noteEl.textContent = `本月計入：${previewNames}${extra}`;
      } else {
        noteEl.textContent = '本月目前沒有排在這個月的待處理收支。';
        const nextMonth = forecasts[1];
        const nextCount = nextMonth
          ? (nextMonth.incomes.length + nextMonth.availInTransfers.length + nextMonth.expenses.length + nextMonth.availOutTransfers.length)
          : 0;
        if (nextMonth && nextCount > 0) {
          calloutTextEl.textContent = `你有 ${nextCount} 筆每月固定／排定收支在下月（${nextMonth.year}年${nextMonth.month}月）扣款或入帳，下月底預計為 ${fmtHKD(nextMonth.endBalance)}。`;
          jumpBtn.textContent = `查看 ${nextMonth.month}月結餘`;
          jumpBtn.dataset.targetMonth = nextMonth.key;
          calloutEl.classList.remove('hidden');
        }
      }
    } else {
      const combined = [
        ...activeForecast.incomes,
        ...activeForecast.availInTransfers,
        ...activeForecast.expenses,
        ...activeForecast.availOutTransfers
      ];
      if (combined.length > 0) {
        const previewNames = combined.slice(0, 3).map(formatPreviewItem).join('、');
        const extra = combined.length > 3 ? ` 等共 ${combined.length} 筆` : '';
        noteEl.textContent = `由上月結轉 ${fmtHKD(activeForecast.startBalance)}，計入：${previewNames}${extra}`;
      } else {
        noteEl.textContent = `由上月結轉 ${fmtHKD(activeForecast.startBalance)}，該月暫無排定或每月固定收支。`;
      }
    }

    const netEl = document.getElementById('netBalanceDisplay');
    netEl.textContent = fmtHKD(netBalance);
    netEl.style.color = netBalance < 0 ? 'var(--error)' : 'var(--fg)';

    document.getElementById('metricStartTitle').textContent = (isAllView || activeForecast.offset === 0)
      ? '可用帳戶總額'
      : '上月底結轉餘額';
    document.getElementById('totalBankDisplay').textContent = fmtHKD(displayStart);
    document.getElementById('bankCountLabel').textContent = (isAllView || activeForecast.offset === 0)
      ? `${availableBanks.length} 個可用帳戶`
      : '接續上月預計結餘';

    document.getElementById('metricIncomeTitle').textContent = isAllView
      ? '全部待入收入'
      : (activeForecast.offset === 0 ? '本月待入收入' : `${activeForecast.month}月預計收入`);
    document.getElementById('totalIncomeDisplay').textContent = `+${fmtHKD(displayIncome)}`;
    document.getElementById('incomeCountLabel').textContent = `${displayIncomeCount} 筆${(!isAllView && activeForecast.offset > 0) ? '（含每月固定）' : '待入帳'}`;

    document.getElementById('metricExpenseTitle').textContent = isAllView
      ? '全部待付消費'
      : (activeForecast.offset === 0 ? '本月待付消費' : `${activeForecast.month}月預計消費`);
    document.getElementById('totalUpcomingDisplay').textContent = `-${fmtHKD(displayExpense)}`;
    document.getElementById('upcomingCountLabel').textContent = `${displayExpenseCount} 筆${(!isAllView && activeForecast.offset > 0) ? '（含每月固定）' : '待付'}`;

    document.getElementById('metricDailyTitle').textContent = (isAllView || activeForecast.offset === 0)
      ? '本月每日安全可用'
      : `${activeForecast.month}月每日平均可用`;
    document.getElementById('dailySafeDisplay').textContent = fmtHKD(dailySafe);
    document.getElementById('daysLeftLabel').textContent = (isAllView || activeForecast.offset === 0)
      ? `本月尚餘 ${daysBasis} 天`
      : `依該月 ${daysBasis} 天計算`;

    document.getElementById('usageRatioTitle').textContent = isAllView
      ? '全部待付消費佔總資金比例'
      : (activeForecast.offset === 0 ? '本月待付消費佔總資金比例' : `${activeForecast.month}月預計消費佔該月總資金比例`);

    const ratio = totalFunds > 0 ? Math.round((displayExpense / totalFunds) * 100) : (displayExpense > 0 ? 100 : 0);
    const clampedRatio = Math.min(100, Math.max(0, ratio));
    const badge = document.getElementById('healthBadge');
    const fill = document.getElementById('usageBarFill');
    const progress = document.getElementById('usageProgressBar');

    document.getElementById('usageRatioLabel').textContent = totalFunds <= 0 && displayExpense > 0 ? '超過 100%' : `${ratio}%`;
    fill.style.width = `${clampedRatio}%`;
    progress.setAttribute('aria-valuenow', String(clampedRatio));

    badge.className = 'pill';
    if (netBalance < 0) {
      badge.classList.add('pill-error');
      badge.textContent = '⚠ 餘額不足（超支）';
      fill.style.background = 'var(--error)';
    } else if (ratio >= 80) {
      badge.classList.add('pill-warning');
      badge.textContent = '● 支出佔比較高';
      fill.style.background = 'var(--warning)';
    } else {
      badge.classList.add('pill-success');
      badge.textContent = '✓ 餘額充裕';
      fill.style.background = 'var(--primary)';
    }

    document.getElementById('clearDemoBtn').classList.toggle('hidden', !state.isDemo);
    document.getElementById('demoBanner').classList.toggle('hidden', !state.isDemo);

    renderMonthlySummary();
    renderBanks(activeForecast, isAllView, allView.snapshots);
    const expenseItemsForCat = isAllView
      ? [...allUpcomingExpenses, ...allView.availOutTransfers.map(transferAsFlowItem)]
      : [...activeForecast.expenses, ...activeForecast.availOutTransfers.map(transferAsFlowItem)];
    renderCategoryBreakdown(expenseItemsForCat, displayExpense);

    const recurringCount = state.expenses.filter((e) => Boolean(e.recurring)).length;
    const monthTabBtn = document.querySelector('.filter-tab[data-filter="month"]');
    if (isAllView) {
      monthTabBtn.classList.add('hidden');
      if (state.filter === 'month') state.filter = 'upcoming';
    } else {
      monthTabBtn.classList.remove('hidden');
      document.getElementById('monthTabLabel').textContent = activeForecast.offset === 0
        ? `本月(${activeForecast.month}月)`
        : `${activeForecast.year === current.year ? '' : `${activeForecast.year}/`}${activeForecast.month}月`;
      document.getElementById('countMonthTab').textContent = String(activeForecast.allItems.length);
    }

    document.getElementById('countUpcomingTab').textContent = String(pendingItems.length);
    document.getElementById('countRecurringTab').textContent = String(recurringCount);
    document.getElementById('countPaidTab').textContent = String(completedItems.length);

    document.querySelectorAll('.filter-tab').forEach((btn) => {
      btn.setAttribute('aria-selected', String(btn.dataset.filter === state.filter));
    });

    lastForecasts = forecasts;
    renderExpenses(activeForecast, isAllView, allView);
    renderMonthlyBreakdown(forecasts, current);
  }

  function renderMonthlyBreakdown(forecasts, current) {
    const container = document.getElementById('monthlyBreakdownList');
    container.innerHTML = '';

    if (!breakdownInitialized && forecasts.length > 0) {
      openBreakdownMonths.add(state.selectedMonth === 'all' ? forecasts[0].key : state.selectedMonth);
      breakdownInitialized = true;
    }

    const bankNameById = (id) => {
      const b = state.banks.find((x) => x.id === id);
      return b ? b.name : '未指定帳戶';
    };

    const makeBreakdownItemRow = (item, kindLabel, sign, colorVar) => {
      const li = document.createElement('li');
      li.className = 'breakdown-row';

      const left = document.createElement('div');
      left.className = 'breakdown-row-left';

      const name = document.createElement('span');
      name.textContent = item.title;
      left.appendChild(name);

      if (item.recurring) {
        const pill = document.createElement('span');
        pill.className = 'pill pill-primary';
        pill.textContent = '每月';
        left.appendChild(pill);
      }

      if (item._insufficientFunds) {
        const warnPill = document.createElement('span');
        warnPill.className = 'pill pill-error';
        warnPill.textContent = '⚠ 餘額不足未轉出';
        left.appendChild(warnPill);
      } else if (kindLabel === 'transfer' && (item._availEffect || 0) < 0) {
        const dedPill = document.createElement('span');
        dedPill.className = 'pill pill-warning';
        dedPill.textContent = '轉帳扣減可用額';
        left.appendChild(dedPill);
      } else if (kindLabel === 'transfer' && (item._availEffect || 0) > 0) {
        const addPill = document.createElement('span');
        addPill.className = 'pill pill-success';
        addPill.textContent = '轉帳增加可用額';
        left.appendChild(addPill);
      }

      const meta = document.createElement('span');
      meta.className = 'breakdown-row-meta';
      if (kindLabel === 'transfer') {
        const fromName = bankNameById(item.fromBankId);
        const toName = bankNameById(item.toBankId);
        const dateSuffix = item.dueDate ? ` · ${item.dueDate}` : '';
        if (item._insufficientFunds) {
          meta.textContent = `${fromName} → ${toName}（${fromName} 期初＋收入僅 ${fmtHKD(item._availableAmount)}，短缺 ${fmtHKD(item._shortfall)}）${dateSuffix}`;
          meta.style.color = 'var(--error)';
        } else {
          meta.textContent = `${fromName}（轉出 -${fmtHKD(item.amount)}）→ ${toName}（轉入 +${fmtHKD(item.amount)}）${dateSuffix}`;
        }
      } else {
        const acct = item.bankId ? bankNameById(item.bankId) : (state.banks[0]?.name || '主帳戶');
        meta.textContent = `${item.category || ''} · ${acct} · ${item.dueDate || ''}`;
      }
      left.appendChild(meta);

      const amt = document.createElement('strong');
      amt.className = 'tabular-nums';
      amt.style.color = item._insufficientFunds ? 'var(--error)' : colorVar;
      amt.style.whiteSpace = 'nowrap';
      amt.textContent = `${sign}${fmtHKD(item.amount)}`;

      li.append(left, amt);
      return li;
    };

    forecasts.forEach((f) => {
      const details = document.createElement('details');
      details.className = `breakdown-month${state.selectedMonth === f.key ? ' is-selected' : ''}`;
      details.dataset.monthKey = f.key;
      if (openBreakdownMonths.has(f.key)) {
        details.open = true;
      }

      details.addEventListener('toggle', () => {
        if (details.open) openBreakdownMonths.add(f.key);
        else openBreakdownMonths.delete(f.key);
        updateToggleAllBreakdownLabel();
      });

      const summary = document.createElement('summary');
      summary.className = 'breakdown-summary';

      const titleWrap = document.createElement('div');
      titleWrap.className = 'breakdown-title-wrap';

      const chev = document.createElement('span');
      chev.className = 'breakdown-chevron';
      chev.setAttribute('aria-hidden', 'true');
      chev.textContent = '▶';

      const titleSpan = document.createElement('strong');
      titleSpan.textContent = `${f.year}年${f.month}月`;

      const tagPill = document.createElement('span');
      tagPill.className = `pill ${f.offset === 0 ? 'pill-primary' : 'pill-muted'}`;
      tagPill.textContent = f.offset === 0 ? '現在' : (f.offset === 1 ? '下月' : '將來');

      titleWrap.append(chev, titleSpan, tagPill);

      if (f.insufficientTransferCount > 0) {
        const warnMonth = document.createElement('span');
        warnMonth.className = 'pill pill-error';
        warnMonth.textContent = '⚠ 轉帳餘額不足';
        titleWrap.appendChild(warnMonth);
      }

      const nums = document.createElement('div');
      nums.className = 'breakdown-nums tabular-nums';

      const makeCell = (label, value, color = '') => {
        const cell = document.createElement('div');
        cell.className = 'breakdown-num-cell';
        const l = document.createElement('span');
        l.className = 'breakdown-num-label';
        l.textContent = label;
        const v = document.createElement('strong');
        v.textContent = value;
        if (color) v.style.color = color;
        cell.append(l, v);
        return cell;
      };

      nums.append(
        makeCell('期初', fmtHKD(f.startBalance)),
        makeCell('收入', `+${fmtHKD(f.incomeSum)}`, 'var(--success)'),
        makeCell('支出', `-${fmtHKD(f.expenseSum)}`, 'var(--warning)'),
        makeCell('期末結餘', fmtHKD(f.endBalance), f.endBalance < 0 ? 'var(--error)' : 'var(--fg)')
      );

      summary.append(titleWrap, nums);
      details.appendChild(summary);

      // Expandable Audit Body
      const body = document.createElement('div');
      body.className = 'breakdown-body';

      // 1. Exact Formula Check
      const incFormulaExtra = f.transferAvailIn > 0 ? `（含轉入 ${fmtHKD(f.transferAvailIn)}）` : '';
      const expFormulaExtra = f.transferAvailOut > 0 ? `（含轉往不計入帳戶 ${fmtHKD(f.transferAvailOut)}）` : '';
      const formula = document.createElement('div');
      formula.className = 'breakdown-formula tabular-nums';
      formula.innerHTML = `
        <span><strong>對帳算式：</strong></span>
        <span>期初 ${fmtHKD(f.startBalance)}</span>
        <span style="color: var(--success);">＋ 收入 ${fmtHKD(f.incomeSum)}${incFormulaExtra}</span>
        <span style="color: var(--warning);">− 支出 ${fmtHKD(f.expenseSum)}${expFormulaExtra}</span>
        <span>＝ <strong style="color: ${f.endBalance < 0 ? 'var(--error)' : 'var(--fg)'};">${fmtHKD(f.endBalance)}</strong></span>
      `;
      body.appendChild(formula);

      // 2. Income Breakdown (available accounts + transfers in from excluded accounts)
      const incGroup = document.createElement('div');
      incGroup.className = 'breakdown-group';
      const incCount = f.incomes.length + (f.availInTransfers ? f.availInTransfers.length : 0);
      const incHead = document.createElement('div');
      incHead.className = 'breakdown-group-head';
      incHead.innerHTML = `<span>收入明細（${incCount} 筆）</span><span class="tabular-nums" style="color: var(--success);">+${fmtHKD(f.incomeSum)}</span>`;
      incGroup.appendChild(incHead);
      if (incCount > 0) {
        const ul = document.createElement('ul');
        ul.className = 'breakdown-rows';
        f.incomes.forEach((item) => ul.appendChild(makeBreakdownItemRow(item, 'income', '+', 'var(--success)')));
        (f.availInTransfers || []).forEach((item) => ul.appendChild(makeBreakdownItemRow(item, 'transfer', '+', 'var(--success)')));
        incGroup.appendChild(ul);
      } else {
        const p = document.createElement('p');
        p.className = 'breakdown-row-meta';
        p.textContent = '本月無排定或固定收入';
        incGroup.appendChild(p);
      }
      body.appendChild(incGroup);

      // 3. Expense Breakdown (available accounts + transfers out to excluded accounts such as 樓按)
      const expGroup = document.createElement('div');
      expGroup.className = 'breakdown-group';
      const expCount = f.expenses.length + (f.availOutTransfers ? f.availOutTransfers.length : 0);
      const expHead = document.createElement('div');
      expHead.className = 'breakdown-group-head';
      expHead.innerHTML = `<span>支出明細（${expCount} 筆）</span><span class="tabular-nums" style="color: var(--warning);">-${fmtHKD(f.expenseSum)}</span>`;
      expGroup.appendChild(expHead);
      if (expCount > 0) {
        const ul = document.createElement('ul');
        ul.className = 'breakdown-rows';
        f.expenses.forEach((item) => ul.appendChild(makeBreakdownItemRow(item, 'expense', '-', 'var(--fg)')));
        (f.availOutTransfers || []).forEach((item) => ul.appendChild(makeBreakdownItemRow(item, 'transfer', '-', 'var(--warning)')));
        expGroup.appendChild(ul);
      } else {
        const p = document.createElement('p');
        p.className = 'breakdown-row-meta';
        p.textContent = '本月無排定或固定支出';
        expGroup.appendChild(p);
      }
      body.appendChild(expGroup);

      // 4. Neutral or Unfunded Internal Transfers (do not change available balance)
      const neutralTransfers = (f.transfers || []).filter((t) => (t._availEffect || 0) === 0);
      if (neutralTransfers.length > 0) {
        const trGroup = document.createElement('div');
        trGroup.className = 'breakdown-group';
        const trSum = r2(neutralTransfers.reduce((s, x) => s + (Number(x.amount) || 0), 0));
        const trHead = document.createElement('div');
        trHead.className = 'breakdown-group-head';
        trHead.innerHTML = `<span>內部轉帳明細（${neutralTransfers.length} 筆・可用帳戶之間／不影響可用額）</span><span class="tabular-nums" style="color: var(--primary);">⇄ ${fmtHKD(trSum)}</span>`;
        trGroup.appendChild(trHead);
        const ul = document.createElement('ul');
        ul.className = 'breakdown-rows';
        neutralTransfers.forEach((item) => ul.appendChild(makeBreakdownItemRow(item, 'transfer', '⇄ ', 'var(--primary)')));
        trGroup.appendChild(ul);
        body.appendChild(trGroup);
      }

      // 5. Excluded Accounts' Own Flows (tracked on that account without double-deducting 可用額)
      const excludedFlows = f.excludedFlows || [];
      if (excludedFlows.length > 0) {
        const exGroup = document.createElement('div');
        exGroup.className = 'breakdown-group';
        const exHead = document.createElement('div');
        exHead.className = 'breakdown-group-head';
        exHead.innerHTML = `<span>不計入可用額帳戶自身收支（${excludedFlows.length} 筆・不重複扣減可用額）</span><span class="tabular-nums" style="color: var(--muted);">僅計入該帳戶</span>`;
        exGroup.appendChild(exHead);
        const ul = document.createElement('ul');
        ul.className = 'breakdown-rows';
        excludedFlows.forEach((item) => {
          const isInc = isIncomeItem(item);
          ul.appendChild(makeBreakdownItemRow(item, isInc ? 'income' : 'expense', isInc ? '+' : '-', 'var(--muted)'));
        });
        exGroup.appendChild(ul);
        body.appendChild(exGroup);
      }

      // 6. Per-Bank Ending Reconciliation
      if (state.banks.length > 0) {
        const bankGroup = document.createElement('div');
        bankGroup.className = 'breakdown-group';
        const availableBankSum = r2(
          state.banks
            .filter((b) => !isExcludedBank(b))
            .reduce((s, b) => s + (f.bankSnapshots[b.id]?.end || 0), 0)
        );
        const hasExcluded = state.banks.some((b) => isExcludedBank(b));
        const bankHead = document.createElement('div');
        bankHead.className = 'breakdown-group-head';
        bankHead.innerHTML = `<span>各銀行／錢包月底結餘對帳</span><span class="tabular-nums">${hasExcluded ? '可用帳戶加總' : '加總'} ${fmtHKD(availableBankSum)}</span>`;
        bankGroup.appendChild(bankHead);

        const grid = document.createElement('div');
        grid.className = 'breakdown-bank-grid';
        state.banks.forEach((b) => {
          const snap = f.bankSnapshots[b.id] || {
            start: b.balance,
            incomeIn: 0,
            transferIn: 0,
            expenseOut: 0,
            transferOut: 0,
            deltaIn: 0,
            deltaOut: 0,
            end: b.balance,
            excluded: isExcludedBank(b)
          };
          const card = document.createElement('div');
          card.className = 'breakdown-bank-card tabular-nums';

          const top = document.createElement('div');
          top.className = 'breakdown-bank-top';
          const bnWrap = document.createElement('span');
          bnWrap.style.display = 'inline-flex';
          bnWrap.style.alignItems = 'center';
          bnWrap.style.gap = '6px';
          bnWrap.style.flexWrap = 'wrap';
          const bn = document.createElement('span');
          bn.textContent = b.name;
          bnWrap.appendChild(bn);
          if (snap.excluded) {
            const exPill = document.createElement('span');
            exPill.className = 'pill pill-muted';
            exPill.textContent = '不計入可用額';
            bnWrap.appendChild(exPill);
          }
          const be = document.createElement('span');
          be.textContent = fmtHKD(snap.end);
          if (snap.end < 0) be.style.color = 'var(--error)';
          top.append(bnWrap, be);

          const sub = document.createElement('span');
          sub.className = 'breakdown-row-meta';
          const flowParts = [`期初 ${fmtHKD(snap.start)}`];
          if (snap.incomeIn > 0) flowParts.push(`收入 +${fmtHKD(snap.incomeIn)}`);
          if (snap.transferIn > 0) flowParts.push(`轉入 +${fmtHKD(snap.transferIn)}`);
          if (snap.transferOut > 0) flowParts.push(`轉出 -${fmtHKD(snap.transferOut)}`);
          if (snap.expenseOut > 0) flowParts.push(`支出 -${fmtHKD(snap.expenseOut)}`);
          if (flowParts.length === 1) flowParts.push('本月無變動');
          sub.textContent = flowParts.join(' · ');

          card.append(top, sub);
          grid.appendChild(card);
        });
        bankGroup.appendChild(grid);
        body.appendChild(bankGroup);
      }

      details.appendChild(body);
      container.appendChild(details);
    });

    updateToggleAllBreakdownLabel();
  }

  function updateToggleAllBreakdownLabel() {
    const btn = document.getElementById('toggleAllBreakdownBtn');
    const allDetails = document.querySelectorAll('#monthlyBreakdownList details');
    const allOpen = allDetails.length > 0 && [...allDetails].every((d) => d.open);
    btn.textContent = allOpen ? '全部收合' : '全部展開';
  }

  function renderMonthlySummary() {
    const recurringNonTransfer = state.expenses.filter((e) => Boolean(e.recurring) && !isTransferItem(e));
    const recurringIncomes = recurringNonTransfer.filter((e) => isIncomeItem(e) && !isExcludedBankId(resolveItemBankId(e)));
    const recurringExpenses = recurringNonTransfer.filter((e) => isExpenseItem(e) && !isExcludedBankId(resolveItemBankId(e)));
    const excludedRecurring = recurringNonTransfer.filter((e) => isExcludedBankId(resolveItemBankId(e)));

    const recurringTransfers = state.expenses.filter((e) => Boolean(e.recurring) && isTransferItem(e));
    const recurringDeductTransfers = recurringTransfers.filter((tr) => !isExcludedBankId(tr.fromBankId) && isExcludedBankId(tr.toBankId));
    const recurringAddTransfers = recurringTransfers.filter((tr) => isExcludedBankId(tr.fromBankId) && !isExcludedBankId(tr.toBankId));
    const recurringNeutralTransfers = recurringTransfers.filter((tr) => isExcludedBankId(tr.fromBankId) === isExcludedBankId(tr.toBankId));

    const sumAmt = (list) => r2(list.reduce((sum, e) => sum + (Number(e.amount) || 0), 0));
    const monthlyIncome = r2(sumAmt(recurringIncomes) + sumAmt(recurringAddTransfers));
    const monthlyExpense = r2(sumAmt(recurringExpenses) + sumAmt(recurringDeductTransfers));
    const monthlyAvailable = r2(monthlyIncome - monthlyExpense);
    const dailyAvg = monthlyAvailable > 0 ? monthlyAvailable / 30 : 0;

    const totalIncCount = recurringIncomes.length + recurringAddTransfers.length;
    const totalExpCount = recurringExpenses.length + recurringDeductTransfers.length;

    document.getElementById('monthlyIncomeDisplay').textContent = `+${fmtHKD(monthlyIncome)}`;
    document.getElementById('monthlyIncomeCountLabel').textContent = `${totalIncCount} 筆固定收入${recurringAddTransfers.length ? '（含轉入）' : ''}`;
    document.getElementById('monthlyExpenseDisplay').textContent = `-${fmtHKD(monthlyExpense)}`;
    document.getElementById('monthlyExpenseCountLabel').textContent = `${totalExpCount} 筆固定支出${recurringDeductTransfers.length ? '（含轉往不計入帳戶）' : ''}`;

    const availEl = document.getElementById('monthlyAvailableDisplay');
    availEl.textContent = fmtHKD(monthlyAvailable);
    if (monthlyAvailable < 0) {
      availEl.style.color = 'var(--error)';
    } else if (monthlyAvailable > 0) {
      availEl.style.color = 'var(--success)';
    } else {
      availEl.style.color = 'var(--fg)';
    }

    const dailyEl = document.getElementById('monthlyDailyLabel');
    if (monthlyAvailable < 0) {
      dailyEl.textContent = `每月透支 ${fmtHKD(Math.abs(monthlyAvailable))}`;
      dailyEl.style.color = 'var(--error)';
    } else {
      dailyEl.textContent = `平均每日可用 ${fmtHKD(dailyAvg)}（以 30 天計）`;
      dailyEl.style.color = 'var(--muted)';
    }

    const trSummaryEl = document.getElementById('monthlyTransferSummary');
    const summaryNotes = [];
    if (recurringDeductTransfers.length > 0) {
      summaryNotes.push(`每月轉往不計入可用額帳戶（如樓按）：${recurringDeductTransfers.length} 筆，共 ${fmtHKD(sumAmt(recurringDeductTransfers))}（已計入固定支出，扣減可用額）`);
    }
    if (recurringNeutralTransfers.length > 0) {
      summaryNotes.push(`可用帳戶之間固定轉帳：${recurringNeutralTransfers.length} 筆，共 ${fmtHKD(sumAmt(recurringNeutralTransfers))}（不影響可用額）`);
    }
    if (excludedRecurring.length > 0) {
      summaryNotes.push(`不計入帳戶自身固定收支：${excludedRecurring.length} 筆，共 ${fmtHKD(sumAmt(excludedRecurring))}（不重複扣減可用額）`);
    }
    if (summaryNotes.length > 0) {
      trSummaryEl.textContent = summaryNotes.join(' ｜ ');
      trSummaryEl.classList.remove('hidden');
    } else {
      trSummaryEl.classList.add('hidden');
    }

    const badge = document.getElementById('monthlyBadge');
    const hint = document.getElementById('monthlyHint');
    badge.className = 'pill';

    const hasMonthlyFlow = totalIncCount > 0 || totalExpCount > 0;
    const hasAnyRecurring = hasMonthlyFlow || recurringNeutralTransfers.length > 0 || excludedRecurring.length > 0;

    if (!hasMonthlyFlow) {
      badge.classList.add('pill-muted');
      badge.textContent = hasAnyRecurring ? '已設每月轉帳' : '未設定每月項目';
      hint.classList.toggle('hidden', hasAnyRecurring);
    } else {
      hint.classList.add('hidden');
      if (monthlyAvailable < 0) {
        badge.classList.add('pill-error');
        badge.textContent = '⚠ 每月入不敷出';
      } else if (monthlyIncome > 0) {
        const keepPct = Math.round((monthlyAvailable / monthlyIncome) * 100);
        badge.classList.add(keepPct >= 20 ? 'pill-success' : 'pill-warning');
        badge.textContent = `每月可留 ${keepPct}%`;
      } else {
        badge.classList.add('pill-warning');
        badge.textContent = '尚未設定每月收入';
      }
    }
  }

  function renderBanks(activeForecast = null, isAllView = true, allSnapshots = null) {
    const list = document.getElementById('bankList');
    const empty = document.getElementById('bankEmptyState');
    const banksDescEl = document.getElementById('banksDesc');
    list.innerHTML = '';

    if (!isAllView && activeForecast) {
      banksDescEl.textContent = activeForecast.offset === 0
        ? `點一下金額更新・下方顯示本月（${activeForecast.month}月）預計結餘`
        : `點一下金額更新・下方顯示 ${activeForecast.year}年${activeForecast.month}月 預計（含每月固定收支與轉帳）`;
    } else {
      banksDescEl.textContent = '點一下金額快速更新餘額（下方為全部待處理後預估）';
    }

    if (state.banks.length === 0) {
      empty.classList.remove('hidden');
      return;
    }
    empty.classList.add('hidden');

    const fallbackSnaps = allSnapshots || {};

    state.banks.forEach((bank) => {
      const snap = (!isAllView && activeForecast && activeForecast.bankSnapshots && activeForecast.bankSnapshots[bank.id])
        ? activeForecast.bankSnapshots[bank.id]
        : (fallbackSnaps[bank.id] || {
          start: Number(bank.balance) || 0,
          incomeIn: 0,
          transferIn: 0,
          expenseOut: 0,
          transferOut: 0,
          end: Number(bank.balance) || 0
        });
      const afterBank = snap.end;
      const hasFlow = snap.incomeIn > 0 || snap.transferIn > 0 || snap.transferOut > 0 || snap.expenseOut > 0;

      const li = document.createElement('li');
      li.className = 'bank-row';

      const left = document.createElement('div');
      left.className = 'bank-info';

      const titleRow = document.createElement('div');
      titleRow.className = 'row-title-line';

      const nameSpan = document.createElement('span');
      nameSpan.className = 'row-title';
      nameSpan.textContent = bank.name;

      const typePill = document.createElement('span');
      typePill.className = 'pill pill-muted';
      typePill.textContent = typeLabelMap[bank.type] || '帳戶';

      titleRow.append(nameSpan, typePill);
      if (isExcludedBank(bank)) {
        const exPill = document.createElement('span');
        exPill.className = 'pill pill-warning';
        exPill.textContent = '不計入可用額';
        titleRow.appendChild(exPill);
      }
      left.appendChild(titleRow);

      const sub = document.createElement('p');
      sub.className = 'row-meta';
      const monthPrefix = (!isAllView && activeForecast) ? `${activeForecast.month}月預計` : '預計';
      if (hasFlow || (!isAllView && activeForecast && activeForecast.offset > 0)) {
        const parts = [];
        if (snap.incomeIn > 0) parts.push(`收入 +${fmtHKD(snap.incomeIn)}`);
        if (snap.transferIn > 0) parts.push(`轉入 +${fmtHKD(snap.transferIn)}`);
        if (snap.transferOut > 0) parts.push(`轉出 -${fmtHKD(snap.transferOut)}`);
        if (snap.expenseOut > 0) parts.push(`支出 -${fmtHKD(snap.expenseOut)}`);
        const deltaText = parts.length ? `（${parts.join(' / ')}）` : '（該月無變動）';
        sub.textContent = `${monthPrefix} ${fmtHKD(afterBank)} ${deltaText}`;
        if (afterBank < 0) sub.style.color = 'var(--error)';
      } else if (bank.note) {
        sub.textContent = bank.note;
      } else {
        sub.textContent = '無待處理收支';
      }
      left.appendChild(sub);

      const balBtn = document.createElement('button');
      balBtn.type = 'button';
      balBtn.className = 'bank-balance-btn';
      balBtn.setAttribute('aria-label', `編輯 ${bank.name} 餘額 ${fmtHKD(bank.balance)}`);

      const valSpan = document.createElement('span');
      valSpan.className = 'bank-balance-val tabular-nums';
      valSpan.textContent = fmtHKD(bank.balance);

      const editSpan = document.createElement('span');
      editSpan.className = 'bank-balance-edit';
      editSpan.textContent = '修改';

      balBtn.append(valSpan, editSpan);
      balBtn.addEventListener('click', () => openBankModal(bank));

      li.append(left, balBtn);
      list.appendChild(li);
    });
  }

  function renderCategoryBreakdown(upcomingExpenses, totalUpcoming) {
    const box = document.getElementById('categorySummaryBox');
    const bars = document.getElementById('categoryBars');
    const topLabel = document.getElementById('categoryTopLabel');
    bars.innerHTML = '';

    if (upcomingExpenses.length === 0 || totalUpcoming <= 0) {
      box.classList.add('hidden');
      return;
    }
    box.classList.remove('hidden');

    const totals = new Map();
    upcomingExpenses.forEach((e) => {
      const cat = e.category || '其他';
      totals.set(cat, (totals.get(cat) || 0) + (Number(e.amount) || 0));
    });

    const sorted = [...totals.entries()].sort((a, b) => b[1] - a[1]);
    topLabel.textContent = `最高：${sorted[0][0]}`;

    sorted.slice(0, 4).forEach(([cat, amt], idx) => {
      const pct = Math.round((amt / totalUpcoming) * 100);
      const row = document.createElement('div');
      row.className = 'cat-row';

      const labelRow = document.createElement('div');
      labelRow.className = 'cat-label-line';

      const catName = document.createElement('span');
      catName.textContent = cat;

      const catAmt = document.createElement('span');
      catAmt.className = 'tabular-nums';
      catAmt.style.color = 'var(--muted)';
      catAmt.textContent = `${fmtHKD(amt)} (${pct}%)`;

      labelRow.append(catName, catAmt);

      const track = document.createElement('div');
      track.className = 'cat-bar-track';

      const bar = document.createElement('div');
      bar.className = 'cat-bar-fill';
      bar.style.width = `${Math.max(4, pct)}%`;
      bar.style.background = chartColors[idx % chartColors.length];

      track.appendChild(bar);
      row.append(labelRow, track);
      bars.appendChild(row);
    });
  }

  function renderExpenses(activeForecast = null, isAllView = true, allView = null) {
    const list = document.getElementById('expenseList');
    const empty = document.getElementById('expenseEmptyState');
    const descElHeader = document.getElementById('expensesDesc');
    list.innerHTML = '';

    const isMonthMode = state.filter === 'month' && !isAllView && Boolean(activeForecast);
    if (isMonthMode && activeForecast.offset > 0) {
      descElHeader.textContent = `正在預覽 ${activeForecast.year}年${activeForecast.month}月 收支（含每月固定自動跳轉）`;
    } else if (isMonthMode) {
      descElHeader.textContent = `本月（${activeForecast.month}月）待處理項目・勾選即自動扣款或入帳`;
    } else {
      descElHeader.textContent = '勾選後會自動從對應銀行扣款或入帳';
    }

    const pendingTransferMeta = new Map();
    if (allView && Array.isArray(allView.transfers)) {
      allView.transfers.forEach((t) => pendingTransferMeta.set(t.id, t));
    }

    let items = [];
    if (isMonthMode) {
      items = [...activeForecast.allItems];
    } else {
      items = state.expenses.map((e) => {
        if (isTransferItem(e) && !e.paid && pendingTransferMeta.has(e.id)) {
          return pendingTransferMeta.get(e.id);
        }
        return e;
      });
      if (state.filter === 'upcoming') items = items.filter((e) => !e.paid);
      else if (state.filter === 'paid') items = items.filter((e) => e.paid);
      else if (state.filter === 'recurring') items = items.filter((e) => Boolean(e.recurring));
    }

    items.sort((a, b) => {
      if (a.paid !== b.paid) return a.paid ? 1 : -1;
      return (a.dueDate || '9999-12-31').localeCompare(b.dueDate || '9999-12-31');
    });

    if (items.length === 0) {
      empty.classList.remove('hidden');
      const titleEl = document.getElementById('expenseEmptyTitle');
      const descEl = document.getElementById('expenseEmptyDesc');
      if (isMonthMode) {
        titleEl.textContent = `${activeForecast.year}年${activeForecast.month}月 暫無排定項目`;
        descEl.textContent = '點上方「＋ 消費／＋ 收入」或勾選「每月固定」，就會自動出現在每個月的預估清單。';
      } else if (state.filter === 'paid') {
        titleEl.textContent = '還沒有已完成紀錄';
        descEl.textContent = '勾選「已付款／已入帳」或透過 Apple Wallet 捷徑入帳後，會顯示在這裡。';
      } else if (state.filter === 'recurring') {
        titleEl.textContent = '還沒有每月固定項目';
        descEl.textContent = '點上方「＋ 每月收入／＋ 每月支出／⇄ 每月轉帳」加入固定項目，系統會自動跟隨月份跳轉。';
      } else {
        titleEl.textContent = '目前沒有待處理收支';
        descEl.textContent = '把接下來的出糧、收款、房租、卡數或聚餐預算加進來，馬上知道還剩多少可用餘額。';
      }
      return;
    }
    empty.classList.add('hidden');

    items.forEach((exp) => {
      const income = isIncomeItem(exp);
      const transfer = isTransferItem(exp);
      const isFutureProj = Boolean(exp._isProjectedFuture);
      const sourceItem = isFutureProj ? (state.expenses.find((x) => x.id === exp.id) || exp) : exp;
      const bank = state.banks.find((b) => b.id === exp.bankId);
      const fromBank = transfer ? state.banks.find((b) => b.id === exp.fromBankId) : null;
      const toBank = transfer ? state.banks.find((b) => b.id === exp.toBankId) : null;
      const fromEx = transfer ? isExcludedBank(fromBank) : false;
      const toEx = transfer ? isExcludedBank(toBank) : false;
      const transferDeductsAvail = transfer && !exp._insufficientFunds && !fromEx && toEx;
      const transferAddsAvail = transfer && !exp._insufficientFunds && fromEx && !toEx;
      const itemOnExcludedBank = !transfer && isExcludedBankId(resolveItemBankId(exp));
      const li = document.createElement('li');
      li.className = `expense-row${exp.paid ? ' is-paid' : ''}`;

      const cbLabel = document.createElement('label');
      cbLabel.className = 'checkbox-wrap';
      if (isFutureProj) {
        cbLabel.setAttribute('aria-label', `未來月份循環預估：${exp.title}`);
      } else if (transfer) {
        cbLabel.setAttribute('aria-label', exp.paid ? `撤回內部轉帳「${exp.title}」` : `執行內部轉帳「${exp.title}」`);
      } else if (income) {
        cbLabel.setAttribute('aria-label', exp.paid ? `將收入「${exp.title}」改回待入帳` : `將收入「${exp.title}」標記為已入帳並加入銀行餘額`);
      } else {
        cbLabel.setAttribute('aria-label', exp.paid ? `將「${exp.title}」標記為待付款` : `將「${exp.title}」標記為已付款並從銀行扣款`);
      }

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = Boolean(exp.paid);
      cb.className = 'checkbox-input';
      if (isFutureProj) {
        cb.style.opacity = '0.45';
        cb.addEventListener('change', (ev) => {
          ev.preventDefault();
          cb.checked = false;
          showToast(`這是 ${activeForecast.month}月 的每月循環預估；進入該月時會自動轉為待處理可勾選`, false);
        });
      } else {
        cb.addEventListener('change', () => toggleExpensePaid(exp.id));
      }
      cbLabel.appendChild(cb);

      const infoBtn = document.createElement('button');
      infoBtn.type = 'button';
      infoBtn.className = 'expense-main-btn';
      infoBtn.addEventListener('click', () => (transfer ? openTransferModal(sourceItem) : openExpenseModal(sourceItem)));

      const topRow = document.createElement('div');
      topRow.className = 'row-title-line';

      const titleEl = document.createElement('span');
      titleEl.className = 'row-title';
      titleEl.textContent = exp.title;
      topRow.appendChild(titleEl);

      if (transfer) {
        const trPill = document.createElement('span');
        trPill.className = 'pill pill-primary';
        trPill.textContent = '內部轉帳';
        topRow.appendChild(trPill);
      } else if (income) {
        const incPill = document.createElement('span');
        incPill.className = 'pill pill-success';
        incPill.textContent = '收入';
        topRow.appendChild(incPill);
      }

      if (exp.recurring) {
        const rec = document.createElement('span');
        rec.className = 'pill pill-primary';
        rec.textContent = '每月';
        topRow.appendChild(rec);
      }

      if (transfer && exp._insufficientFunds) {
        const warnPill = document.createElement('span');
        warnPill.className = 'pill pill-error';
        warnPill.textContent = '⚠ 餘額不足未轉出';
        topRow.appendChild(warnPill);
      } else if (transferDeductsAvail) {
        const dedPill = document.createElement('span');
        dedPill.className = 'pill pill-warning';
        dedPill.textContent = '扣減可用額';
        topRow.appendChild(dedPill);
      } else if (transferAddsAvail) {
        const addPill = document.createElement('span');
        addPill.className = 'pill pill-success';
        addPill.textContent = '增加可用額';
        topRow.appendChild(addPill);
      } else if (itemOnExcludedBank) {
        const exPill = document.createElement('span');
        exPill.className = 'pill pill-muted';
        exPill.textContent = '不計入可用額';
        topRow.appendChild(exPill);
      }

      if (exp.source === 'apple-pay') {
        const ap = document.createElement('span');
        ap.className = 'pill pill-success';
        ap.textContent = 'Apple Pay';
        topRow.appendChild(ap);
      }

      const metaRow = document.createElement('span');
      metaRow.className = 'row-meta';
      if (transfer) {
        const fromName = fromBank ? fromBank.name : '原帳戶';
        const toName = toBank ? toBank.name : '目標帳戶';
        if (exp._insufficientFunds) {
          metaRow.textContent = `${fromName} → ${toName}（${fromName} 期初＋收入僅 ${fmtHKD(exp._availableAmount)}，短缺 ${fmtHKD(exp._shortfall)}） · ${formatShortDate(exp.dueDate)}`;
          metaRow.style.color = 'var(--error)';
        } else {
          metaRow.textContent = `${fromName}（轉出 -${fmtHKD(exp.amount)}）→ ${toName}（轉入 +${fmtHKD(exp.amount)}） · ${formatShortDate(exp.dueDate)}`;
        }
      } else {
        const parts = [exp.category || (income ? '其他收入' : '其他'), formatShortDate(exp.dueDate)];
        if (bank) parts.push(bank.name);
        metaRow.textContent = parts.join(' · ');
      }

      infoBtn.append(topRow, metaRow);

      const amtWrap = document.createElement('div');
      amtWrap.className = 'expense-amt-wrap';

      const amtSpan = document.createElement('span');
      amtSpan.className = 'expense-amt tabular-nums';
      if (transfer) {
        if (exp._insufficientFunds) {
          amtSpan.style.color = 'var(--error)';
          amtSpan.textContent = `⇄ ${fmtHKD(exp.amount)}`;
        } else if (transferDeductsAvail) {
          amtSpan.style.color = exp.paid ? 'var(--muted)' : 'var(--warning)';
          amtSpan.textContent = `-${fmtHKD(exp.amount)}`;
        } else if (transferAddsAvail) {
          amtSpan.style.color = exp.paid ? 'var(--muted)' : 'var(--success)';
          amtSpan.textContent = `+${fmtHKD(exp.amount)}`;
        } else {
          amtSpan.style.color = exp.paid ? 'var(--muted)' : 'var(--primary)';
          amtSpan.textContent = `⇄ ${fmtHKD(exp.amount)}`;
        }
      } else if (income) {
        amtSpan.style.color = exp.paid ? 'var(--muted)' : (itemOnExcludedBank ? 'var(--muted)' : 'var(--success)');
        amtSpan.textContent = `+${fmtHKD(exp.amount)}`;
      } else {
        amtSpan.style.color = exp.paid ? 'var(--muted)' : (itemOnExcludedBank ? 'var(--muted)' : 'var(--fg)');
        amtSpan.textContent = `-${fmtHKD(exp.amount)}`;
      }

      const statusTag = document.createElement('span');
      statusTag.className = 'expense-status';
      if (transfer) {
        statusTag.textContent = exp._insufficientFunds ? '未轉出' : (exp.paid ? '已轉帳' : '待轉帳');
      } else if (income) {
        statusTag.textContent = exp.paid ? '已入帳' : '待入帳';
      } else {
        statusTag.textContent = exp.paid ? '已扣款' : '待付款';
      }

      amtWrap.append(amtSpan, statusTag);
      li.append(cbLabel, infoBtn, amtWrap);
      list.appendChild(li);
    });
  }

  function toggleExpensePaid(expenseId) {
    snapshotForUndo();
    const exp = state.expenses.find((e) => e.id === expenseId);
    if (!exp) return;

    const transfer = isTransferItem(exp);
    const income = isIncomeItem(exp);
    exp.paid = !exp.paid;
    state.isDemo = false;

    if (transfer) {
      const fromBank = state.banks.find((b) => b.id === exp.fromBankId);
      const toBank = state.banks.find((b) => b.id === exp.toBankId);
      if (exp.paid) {
        const fromBal = fromBank ? (Number(fromBank.balance) || 0) : 0;
        if (!fromBank || fromBal < exp.amount) {
          exp.paid = false;
          render();
          showToast(`無法轉帳：「${fromBank ? fromBank.name : '轉出帳戶'}」目前餘額只有 ${fmtHKD(fromBal)}，不足以轉出 ${fmtHKD(exp.amount)}`, false);
          return;
        }
        fromBank.balance = Math.round((fromBal - exp.amount) * 100) / 100;
        if (toBank) toBank.balance = Math.round(((Number(toBank.balance) || 0) + exp.amount) * 100) / 100;
        showToast(`已完成轉帳：${fromBank.name} → ${toBank ? toBank.name : '轉入'} ${fmtHKD(exp.amount)}`, true);
      } else {
        if (fromBank) fromBank.balance = Math.round(((Number(fromBank.balance) || 0) + exp.amount) * 100) / 100;
        if (toBank) toBank.balance = Math.round(((Number(toBank.balance) || 0) - exp.amount) * 100) / 100;
        showToast(`已撤回轉帳：${fromBank ? fromBank.name : '原帳戶'} 退回 ${fmtHKD(exp.amount)}`, true);
      }
      saveState();
      render();
      return;
    }

    const targetBank = state.banks.find((b) => b.id === exp.bankId) || state.banks[0];

    if (targetBank) {
      if (income) {
        if (exp.paid) {
          targetBank.balance = Math.round(((Number(targetBank.balance) || 0) + exp.amount) * 100) / 100;
          showToast(`已入帳「${exp.title}」，並加入「${targetBank.name}」+${fmtHKD(exp.amount)}`, true);
        } else {
          targetBank.balance = Math.round(((Number(targetBank.balance) || 0) - exp.amount) * 100) / 100;
          showToast(`已取消「${exp.title}」入帳，從「${targetBank.name}」減回 ${fmtHKD(exp.amount)}`, true);
        }
      } else if (exp.paid) {
        targetBank.balance = Math.round(((Number(targetBank.balance) || 0) - exp.amount) * 100) / 100;
        showToast(`已付款「${exp.title}」，並從「${targetBank.name}」扣除 ${fmtHKD(exp.amount)}`, true);
      } else {
        targetBank.balance = Math.round(((Number(targetBank.balance) || 0) + exp.amount) * 100) / 100;
        showToast(`已取消「${exp.title}」付款，退回 ${fmtHKD(exp.amount)} 至「${targetBank.name}」`, true);
      }
    } else if (income) {
      showToast(exp.paid ? `已標記收入「${exp.title}」為已入帳` : `已恢復收入「${exp.title}」為待入帳`, true);
    } else {
      showToast(exp.paid ? `已標記「${exp.title}」為已付款` : `已恢復「${exp.title}」為待付款`, true);
    }

    saveState();
    render();
  }

  // Dialogs + Progressive light-dismiss fallback (Modern Web Guidance)
  const bankDialog = document.getElementById('bankDialog');
  const expenseDialog = document.getElementById('expenseDialog');
  const applePayDialog = document.getElementById('applePayDialog');
  const backupDialog = document.getElementById('backupDialog');
  const clearConfirmDialog = document.getElementById('clearConfirmDialog');
  const transferDialog = document.getElementById('transferDialog');

  function setupDialogs() {
    const dialogs = [bankDialog, expenseDialog, applePayDialog, backupDialog, clearConfirmDialog, transferDialog];

    dialogs.forEach((dlg) => {
      dlg.addEventListener('close', () => {
        dlg.returnValue = '';
      });
    });

    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const isOutside = (e, dlg) => {
        const r = dlg.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      dialogs.forEach((dlg) => {
        let pressedOutside = false;
        dlg.addEventListener('pointerdown', (e) => { pressedOutside = isOutside(e, dlg); });
        dlg.addEventListener('pointerup', (e) => {
          if (pressedOutside && isOutside(e, dlg)) dlg.close();
        });
      });
    }

    document.querySelectorAll('[data-close-dialog]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById(btn.dataset.closeDialog)?.close();
      });
    });
  }

  function setFieldError(inputId, errId, msg) {
    const input = document.getElementById(inputId);
    const err = document.getElementById(errId);
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-describedby', errId);
    err.textContent = msg;
    err.classList.remove('hidden');
  }

  function clearFieldError(inputId, errId) {
    const input = document.getElementById(inputId);
    const err = document.getElementById(errId);
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
    err.textContent = '';
    err.classList.add('hidden');
  }

  function openBankModal(bank = null) {
    const titleEl = document.getElementById('bankDialogTitle');
    const idEl = document.getElementById('bankId');
    const nameEl = document.getElementById('bankName');
    const balEl = document.getElementById('bankBalance');
    const typeEl = document.getElementById('bankType');
    const excludeEl = document.getElementById('bankExcludeAvail');
    const noteEl = document.getElementById('bankNote');
    const delBtn = document.getElementById('deleteBankBtn');

    clearFieldError('bankName', 'bankNameErr');
    clearFieldError('bankBalance', 'bankBalanceErr');

    if (bank) {
      titleEl.textContent = '修改銀行／錢包餘額';
      idEl.value = bank.id;
      nameEl.value = bank.name;
      balEl.value = String(bank.balance);
      typeEl.value = bank.type || 'bank';
      excludeEl.checked = isExcludedBank(bank);
      noteEl.value = bank.note || '';
      delBtn.classList.remove('hidden');
    } else {
      titleEl.textContent = '新增銀行／錢包';
      idEl.value = '';
      nameEl.value = '';
      balEl.value = '';
      typeEl.value = 'bank';
      excludeEl.checked = false;
      noteEl.value = '';
      delBtn.classList.add('hidden');
    }

    bankDialog.showModal();
    (bank ? balEl : nameEl).focus();
    if (bank) balEl.select();
  }

  function populateBankSelect(selectedId) {
    const sel = document.getElementById('expenseBankId');
    sel.innerHTML = '';
    if (state.banks.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '未指定帳戶';
      sel.appendChild(opt);
      return;
    }
    state.banks.forEach((b) => {
      const opt = document.createElement('option');
      opt.value = b.id;
      opt.textContent = `${b.name} (${fmtHKD(b.balance)})`;
      if (b.id === selectedId) opt.selected = true;
      sel.appendChild(opt);
    });
  }

  function syncTransactionModalKind(kind, selectedCategory = '') {
    const isInc = kind === 'income';
    const isEdit = Boolean(document.getElementById('expenseId').value);
    const titleEl = document.getElementById('expenseDialogTitle');
    const titleLabel = document.getElementById('expenseTitleLabel');
    const nameInput = document.getElementById('expenseTitle');
    const bankLabel = document.getElementById('expenseBankLabel');
    const recLabel = document.getElementById('expenseRecurringLabel');
    const submitBtn = document.getElementById('expenseSubmitBtn');
    const catEl = document.getElementById('expenseCategory');

    document.getElementById('kindIncome').checked = isInc;
    document.getElementById('kindExpense').checked = !isInc;

    titleEl.textContent = isEdit
      ? (isInc ? '編輯收入項目' : '編輯消費項目')
      : (isInc ? '新增即將收入' : '新增即將消費');
    titleLabel.innerHTML = isInc
      ? '收入項目 <span aria-hidden="true">*</span>'
      : '消費項目 <span aria-hidden="true">*</span>';
    nameInput.placeholder = isInc
      ? '例如：月底出糧、獎金、收租、朋友轉數快'
      : '例如：交租、信用卡月結單、日本機票、Netflix';
    bankLabel.textContent = isInc ? '預計入帳銀行' : '預計扣款銀行';
    recLabel.textContent = isInc
      ? '這是每月固定收入（例如每月出糧）'
      : '這是每月固定支出（標示為定期項目）';
    submitBtn.textContent = isInc ? '儲存收入' : '儲存消費';

    const list = isInc ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
    catEl.innerHTML = '';
    list.forEach((item) => {
      const opt = document.createElement('option');
      opt.value = item.value;
      opt.textContent = item.label;
      if (item.value === selectedCategory) opt.selected = true;
      catEl.appendChild(opt);
    });
  }

  function openExpenseModal(exp = null, defaultKind = 'expense', defaultRecurring = false) {
    const idEl = document.getElementById('expenseId');
    const nameEl = document.getElementById('expenseTitle');
    const amtEl = document.getElementById('expenseAmount');
    const dateEl = document.getElementById('expenseDueDate');
    const recEl = document.getElementById('expenseRecurring');
    const delBtn = document.getElementById('deleteExpenseBtn');

    clearFieldError('expenseTitle', 'expenseTitleErr');
    clearFieldError('expenseAmount', 'expenseAmountErr');
    populateBankSelect(exp ? exp.bankId : (state.banks[0]?.id || ''));

    if (exp) {
      const kind = isIncomeItem(exp) ? 'income' : 'expense';
      idEl.value = exp.id;
      nameEl.value = exp.title;
      amtEl.value = String(exp.amount);
      dateEl.value = exp.dueDate || todayISO();
      recEl.checked = Boolean(exp.recurring);
      delBtn.classList.remove('hidden');
      syncTransactionModalKind(kind, exp.category || '');
    } else {
      idEl.value = '';
      nameEl.value = '';
      amtEl.value = '';
      const currentYM = getYearMonthParts(0).ym;
      const isFutureSelected = !defaultRecurring && state.selectedMonth && state.selectedMonth !== 'all' && state.selectedMonth > currentYM;
      dateEl.value = isFutureSelected ? `${state.selectedMonth}-01` : todayISO();
      recEl.checked = Boolean(defaultRecurring);
      delBtn.classList.add('hidden');
      syncTransactionModalKind(defaultKind);
    }

    expenseDialog.showModal();
    nameEl.focus();
  }

  // Theme management
  function applyTheme(mode) {
    const root = document.documentElement;
    if (mode === 'light' || mode === 'dark') {
      root.dataset.theme = mode;
    } else {
      delete root.dataset.theme;
    }
    try {
      localStorage.setItem(THEME_KEY, mode);
    } catch {}
    const btn = document.getElementById('themeToggleBtn');
    const isDark = mode === 'dark' || (mode === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    btn.setAttribute('aria-label', isDark ? '切換至淺色模式' : '切換至深色模式');
    btn.textContent = isDark ? '☀' : '☾';
  }

  function initTheme() {
    let saved = 'auto';
    try {
      saved = localStorage.getItem(THEME_KEY) || 'auto';
    } catch {}
    applyTheme(saved);
    document.getElementById('themeToggleBtn').addEventListener('click', () => {
      const current = document.documentElement.dataset.theme;
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const currentlyDark = current === 'dark' || (!current && prefersDark);
      applyTheme(currentlyDark ? 'light' : 'dark');
    });
  }

  // Form listeners
  document.getElementById('bankName').addEventListener('input', () => clearFieldError('bankName', 'bankNameErr'));
  document.getElementById('bankBalance').addEventListener('input', () => clearFieldError('bankBalance', 'bankBalanceErr'));
  document.getElementById('bankType').addEventListener('change', (e) => {
    if (e.target.value === 'loan') {
      document.getElementById('bankExcludeAvail').checked = true;
    }
  });
  document.getElementById('expenseTitle').addEventListener('input', () => clearFieldError('expenseTitle', 'expenseTitleErr'));
  document.getElementById('expenseAmount').addEventListener('input', () => clearFieldError('expenseAmount', 'expenseAmountErr'));

  document.getElementById('bankForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const id = document.getElementById('bankId').value.trim();
    const name = document.getElementById('bankName').value.trim();
    const balance = parseAmount(document.getElementById('bankBalance').value);
    const type = document.getElementById('bankType').value;
    const excludeFromAvailable = document.getElementById('bankExcludeAvail').checked;
    const note = document.getElementById('bankNote').value.trim();

    let firstInvalid = null;
    if (!name) {
      setFieldError('bankName', 'bankNameErr', '請輸入銀行或錢包名稱');
      firstInvalid = firstInvalid || document.getElementById('bankName');
    }
    if (Number.isNaN(balance)) {
      setFieldError('bankBalance', 'bankBalanceErr', '請輸入有效的數字金額');
      firstInvalid = firstInvalid || document.getElementById('bankBalance');
    }
    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }

    snapshotForUndo();
    state.isDemo = false;

    if (id) {
      const existing = state.banks.find((b) => b.id === id);
      if (existing) {
        existing.name = name;
        existing.balance = balance;
        existing.type = type;
        existing.excludeFromAvailable = excludeFromAvailable;
        existing.note = note;
      }
      showToast(`已更新「${name}」餘額為 ${fmtHKD(balance)}`, true);
    } else {
      state.banks.push({ id: uid('b'), name, balance, type, excludeFromAvailable, note });
      showToast(`已新增帳戶「${name}」`, true);
    }

    saveState();
    bankDialog.close();
    render();
  });

  document.getElementById('deleteBankBtn').addEventListener('click', () => {
    const id = document.getElementById('bankId').value;
    const bank = state.banks.find((b) => b.id === id);
    if (!bank) return;
    snapshotForUndo();
    state.banks = state.banks.filter((b) => b.id !== id);
    state.isDemo = false;
    saveState();
    bankDialog.close();
    render();
    showToast(`已刪除帳戶「${bank.name}」`, true);
  });

  document.getElementById('kindExpense').addEventListener('change', () => syncTransactionModalKind('expense'));
  document.getElementById('kindIncome').addEventListener('change', () => syncTransactionModalKind('income'));

  document.getElementById('expenseForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const id = document.getElementById('expenseId').value.trim();
    const kind = document.getElementById('kindIncome').checked ? 'income' : 'expense';
    const isInc = kind === 'income';
    const title = document.getElementById('expenseTitle').value.trim();
    const amount = parseAmount(document.getElementById('expenseAmount').value);
    const dueDate = document.getElementById('expenseDueDate').value || todayISO();
    const category = document.getElementById('expenseCategory').value;
    const bankId = document.getElementById('expenseBankId').value;
    const recurring = document.getElementById('expenseRecurring').checked;

    let firstInvalid = null;
    if (!title) {
      setFieldError('expenseTitle', 'expenseTitleErr', isInc ? '請輸入收入項目名稱' : '請輸入消費項目名稱');
      firstInvalid = firstInvalid || document.getElementById('expenseTitle');
    }
    if (Number.isNaN(amount) || amount <= 0) {
      setFieldError('expenseAmount', 'expenseAmountErr', '請輸入大於 0 的金額');
      firstInvalid = firstInvalid || document.getElementById('expenseAmount');
    }
    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }

    snapshotForUndo();
    state.isDemo = false;

    if (id) {
      const existing = state.expenses.find((x) => x.id === id);
      if (existing) {
        existing.kind = kind;
        existing.title = title;
        existing.amount = amount;
        existing.dueDate = dueDate;
        existing.category = category;
        existing.bankId = bankId;
        existing.recurring = recurring;
      }
      showToast(`已更新「${title}」`, true);
    } else {
      state.expenses.unshift({
        id: uid(isInc ? 'inc' : 'e'),
        kind,
        title,
        amount,
        dueDate,
        category,
        bankId,
        recurring,
        paid: false,
        source: 'manual'
      });
      state.filter = 'upcoming';
      showToast(
        isInc
          ? `已加入即將收入「${title}」(+${fmtHKD(amount)})`
          : `已加入即將消費「${title}」(-${fmtHKD(amount)})`,
        true
      );
    }

    saveState();
    expenseDialog.close();
    render();
  });

  document.getElementById('deleteExpenseBtn').addEventListener('click', () => {
    const id = document.getElementById('expenseId').value;
    const exp = state.expenses.find((x) => x.id === id);
    if (!exp) return;
    snapshotForUndo();
    state.expenses = state.expenses.filter((x) => x.id !== id);
    state.isDemo = false;
    saveState();
    expenseDialog.close();
    render();
    showToast(`已刪除「${exp.title}」`, true);
  });

  document.getElementById('statusUndoBtn').addEventListener('click', () => {
    if (!undoSnapshot) return;
    state = undoSnapshot;
    undoSnapshot = null;
    saveState();
    render();
    showToast('已復原上一步操作', false);
  });

  // Apple Pay Shortcut URL & Simulator
  const baseAppUrl = `${window.location.origin}${window.location.pathname}`;
  const shortcutTemplate = `${baseAppUrl}?ap=1&amount=AMOUNT&merchant=MERCHANT&card=CARD`;
  document.getElementById('shortcutUrlDisplay').textContent = shortcutTemplate;

  document.getElementById('copyShortcutUrlBtn').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(shortcutTemplate);
      showToast('已複製捷徑網址範本', false);
    } catch {
      showToast('請手動長按上方網址複製', false);
    }
  });

  document.querySelectorAll('.sim-pay-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      logApplePayTransaction({
        merchant: btn.dataset.simMerchant,
        amount: btn.dataset.simAmount,
        category: btn.dataset.simCat,
        cardName: ''
      });
      state.filter = 'all';
      saveState();
      applePayDialog.close();
      render();
    });
  });

  // Filter tabs
  document.querySelectorAll('.filter-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      state.filter = tab.dataset.filter;
      saveState();
      render();
    });
  });

  // Backup / Import / Reset
  document.getElementById('exportJsonBtn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `duo-balance-backup-${todayISO()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('已匯出 JSON 備份檔', false);
  });

  document.getElementById('importJsonInput').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result));
        if (!Array.isArray(data.banks) || !Array.isArray(data.expenses)) {
          throw new Error('格式不符');
        }
        snapshotForUndo();
        state = {
          isDemo: false,
          filter: data.filter || 'upcoming',
          banks: data.banks,
          expenses: data.expenses
        };
        saveState();
        backupDialog.close();
        render();
        showToast('已成功匯入備份資料', true);
      } catch {
        showToast('匯入失敗：檔案格式不正確', false);
      }
      e.target.value = '';
    };
    reader.readAsText(file);
  });

  document.getElementById('resetBlankBtn').addEventListener('click', () => {
    snapshotForUndo();
    state = { isDemo: false, filter: 'upcoming', banks: [], expenses: [] };
    saveState();
    backupDialog.close();
    render();
    showToast('已清空資料，現在可以輸入你自己的銀行與消費', true);
  });

  document.getElementById('restoreDemoBtn').addEventListener('click', () => {
    snapshotForUndo();
    state = createDemoState();
    saveState();
    backupDialog.close();
    render();
    showToast('已恢復示範範例資料', true);
  });

  function clearAllData(msg) {
    snapshotForUndo();
    state = { isDemo: false, filter: 'upcoming', banks: [], expenses: [] };
    saveState();
    render();
    showToast(msg, true);
  }

  document.getElementById('clearDemoBtn').addEventListener('click', () => {
    clearAllData('已清除範例資料，點「＋ 新增帳戶」開始記錄');
  });

  document.getElementById('bannerClearDemoBtn').addEventListener('click', () => {
    clearAllData('已清除範例資料，點「＋ 新增銀行」開始記錄');
  });

  document.getElementById('confirmClearAllBtn').addEventListener('click', () => {
    clearConfirmDialog.close();
    clearAllData('已清空所有資料，點「＋ 新增銀行」從零開始');
  });

  // Trigger buttons
  document.getElementById('addBankBtn').addEventListener('click', () => openBankModal(null));
  document.getElementById('quickAddBankBtn').addEventListener('click', () => openBankModal(null));
  document.getElementById('emptyAddBankBtn').addEventListener('click', () => openBankModal(null));

  document.getElementById('addExpenseBtn').addEventListener('click', () => openExpenseModal(null, 'expense'));
  document.getElementById('quickAddExpenseBtn').addEventListener('click', () => openExpenseModal(null, 'expense'));
  document.getElementById('emptyAddExpenseBtn').addEventListener('click', () => openExpenseModal(null, 'expense'));

  document.getElementById('addIncomeBtn').addEventListener('click', () => openExpenseModal(null, 'income', false));
  document.getElementById('quickAddIncomeBtn').addEventListener('click', () => openExpenseModal(null, 'income', false));
  document.getElementById('emptyAddIncomeBtn').addEventListener('click', () => openExpenseModal(null, 'income', false));

  document.getElementById('addMonthlyIncomeBtn').addEventListener('click', () => openExpenseModal(null, 'income', true));
  document.getElementById('addMonthlyExpenseBtn').addEventListener('click', () => openExpenseModal(null, 'expense', true));

  function populateTransferSelects(fromId, toId) {
    const fromSel = document.getElementById('transferFromBank');
    const toSel = document.getElementById('transferToBank');
    fromSel.innerHTML = '';
    toSel.innerHTML = '';
    state.banks.forEach((b) => {
      const label = `${b.name} (${fmtHKD(b.balance)})`;
      const o1 = document.createElement('option');
      o1.value = b.id;
      o1.textContent = label;
      if (b.id === fromId) o1.selected = true;
      fromSel.appendChild(o1);

      const o2 = document.createElement('option');
      o2.value = b.id;
      o2.textContent = label;
      if (b.id === toId) o2.selected = true;
      toSel.appendChild(o2);
    });
  }

  function updateTransferBalancePreview() {
    const previewEl = document.getElementById('transferBalancePreview');
    const fromId = document.getElementById('transferFromBank').value;
    const toId = document.getElementById('transferToBank').value;
    const amount = parseAmount(document.getElementById('transferAmount').value);
    const immediate = document.getElementById('transferImmediate').checked;
    const isEdit = Boolean(document.getElementById('transferId').value.trim());

    const fromBank = state.banks.find((b) => b.id === fromId);
    const toBank = state.banks.find((b) => b.id === toId);
    if (!fromBank || !toBank) {
      previewEl.classList.add('hidden');
      return;
    }

    const fromBal = Number(fromBank.balance) || 0;
    const toBal = Number(toBank.balance) || 0;
    const fromEx = isExcludedBank(fromBank);
    const toEx = isExcludedBank(toBank);
    const availHint = (!fromEx && toEx)
      ? '（轉往不計入可用額帳戶，將扣減可用額）'
      : ((fromEx && !toEx) ? '（由不計入帳戶轉回，將增加可用額）' : '');
    previewEl.classList.remove('hidden');

    if (Number.isNaN(amount) || amount <= 0) {
      previewEl.textContent = `轉出帳戶「${fromBank.name}」目前餘額：${fmtHKD(fromBal)}${availHint}`;
      previewEl.style.color = fromBal <= 0 ? 'var(--error)' : 'var(--muted)';
      return;
    }

    if (fromBal < amount) {
      const short = Math.round((amount - Math.max(0, fromBal)) * 100) / 100;
      previewEl.textContent = (!isEdit && immediate)
        ? `⚠ 餘額不足：「${fromBank.name}」只有 ${fmtHKD(fromBal)}（短缺 ${fmtHKD(short)}），無法立即轉出`
        : `⚠ 注意：「${fromBank.name}」目前只有 ${fmtHKD(fromBal)}（排程將於有錢後才可轉出）${availHint}`;
      previewEl.style.color = 'var(--error)';
    } else {
      const afterFrom = Math.round((fromBal - amount) * 100) / 100;
      const afterTo = Math.round((toBal + amount) * 100) / 100;
      previewEl.textContent = `預覽：${fromBank.name} ${fmtHKD(fromBal)} → ${fmtHKD(afterFrom)} ｜ ${toBank.name} ${fmtHKD(toBal)} → ${fmtHKD(afterTo)}${availHint}`;
      previewEl.style.color = (!fromEx && toEx) ? 'var(--warning)' : 'var(--success)';
    }
  }

  function openTransferModal(tr = null, defaultRecurring = false) {
    if (state.banks.length < 2) {
      showToast('請先建立至少 2 個銀行或錢包帳戶再進行內部轉帳', false);
      return;
    }

    const titleEl = document.getElementById('transferDialogTitle');
    const idEl = document.getElementById('transferId');
    const amtEl = document.getElementById('transferAmount');
    const dateEl = document.getElementById('transferDate');
    const noteEl = document.getElementById('transferNote');
    const recEl = document.getElementById('transferRecurring');
    const immRow = document.getElementById('transferImmediateRow');
    const immEl = document.getElementById('transferImmediate');
    const delBtn = document.getElementById('deleteTransferBtn');
    const subBtn = document.getElementById('transferSubmitBtn');

    clearFieldError('transferToBank', 'transferBankErr');
    clearFieldError('transferAmount', 'transferAmountErr');

    if (tr) {
      titleEl.textContent = '編輯內部轉帳';
      idEl.value = tr.id;
      populateTransferSelects(tr.fromBankId || state.banks[0].id, tr.toBankId || state.banks[1].id);
      amtEl.value = String(tr.amount);
      dateEl.value = tr.dueDate || todayISO();
      noteEl.value = tr.title || '';
      recEl.checked = Boolean(tr.recurring);
      immRow.classList.add('hidden');
      delBtn.classList.remove('hidden');
      subBtn.textContent = '儲存修改';
    } else {
      titleEl.textContent = defaultRecurring ? '新增每月固定轉帳' : '內部轉帳';
      idEl.value = '';
      // Prefer picking a funded account as default source
      const fundedFrom = state.banks.find((b) => (Number(b.balance) || 0) > 0) || state.banks[0];
      const defaultTo = state.banks.find((b) => b.id !== fundedFrom.id) || state.banks[1];
      populateTransferSelects(fundedFrom.id, defaultTo.id);
      amtEl.value = '';
      dateEl.value = todayISO();
      noteEl.value = '';
      recEl.checked = Boolean(defaultRecurring);
      immRow.classList.remove('hidden');
      immEl.checked = !defaultRecurring;
      delBtn.classList.add('hidden');
      subBtn.textContent = defaultRecurring ? '儲存每月轉帳' : '確認轉帳';
    }

    updateTransferBalancePreview();
    transferDialog.showModal();
    amtEl.focus();
  }

  document.getElementById('transferToBank').addEventListener('change', () => {
    clearFieldError('transferToBank', 'transferBankErr');
    updateTransferBalancePreview();
  });
  document.getElementById('transferFromBank').addEventListener('change', () => {
    clearFieldError('transferToBank', 'transferBankErr');
    clearFieldError('transferAmount', 'transferAmountErr');
    updateTransferBalancePreview();
  });
  document.getElementById('transferAmount').addEventListener('input', () => {
    clearFieldError('transferAmount', 'transferAmountErr');
    updateTransferBalancePreview();
  });
  document.getElementById('transferImmediate').addEventListener('change', () => {
    clearFieldError('transferAmount', 'transferAmountErr');
    updateTransferBalancePreview();
  });

  document.getElementById('swapTransferBanksBtn').addEventListener('click', () => {
    const fromSel = document.getElementById('transferFromBank');
    const toSel = document.getElementById('transferToBank');
    const prevFrom = fromSel.value;
    fromSel.value = toSel.value;
    toSel.value = prevFrom;
    clearFieldError('transferToBank', 'transferBankErr');
    clearFieldError('transferAmount', 'transferAmountErr');
    updateTransferBalancePreview();
  });

  document.querySelectorAll('.quick-amt-chip[data-quick-amt]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const amtInput = document.getElementById('transferAmount');
      amtInput.value = chip.dataset.quickAmt;
      clearFieldError('transferAmount', 'transferAmountErr');
      updateTransferBalancePreview();
      amtInput.focus();
    });
  });

  document.getElementById('transferAllChip').addEventListener('click', () => {
    const fromId = document.getElementById('transferFromBank').value;
    const fromBank = state.banks.find((b) => b.id === fromId);
    const bal = fromBank ? (Number(fromBank.balance) || 0) : 0;
    if (bal <= 0) {
      showToast(`「${fromBank ? fromBank.name : '此帳戶'}」目前沒有可用餘額可轉出`, false);
      return;
    }
    const amtInput = document.getElementById('transferAmount');
    amtInput.value = String(bal);
    clearFieldError('transferAmount', 'transferAmountErr');
    updateTransferBalancePreview();
    amtInput.focus();
  });

  document.getElementById('transferForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const id = document.getElementById('transferId').value.trim();
    const fromBankId = document.getElementById('transferFromBank').value;
    const toBankId = document.getElementById('transferToBank').value;
    const amount = parseAmount(document.getElementById('transferAmount').value);
    const dueDate = document.getElementById('transferDate').value || todayISO();
    const rawNote = document.getElementById('transferNote').value.trim();
    const recurring = document.getElementById('transferRecurring').checked;
    const immediate = document.getElementById('transferImmediate').checked;

    const fromBank = state.banks.find((b) => b.id === fromBankId);
    const toBank = state.banks.find((b) => b.id === toBankId);

    let firstInvalid = null;
    if (!fromBankId || !toBankId || fromBankId === toBankId) {
      setFieldError('transferToBank', 'transferBankErr', '轉出與轉入帳戶不能相同');
      firstInvalid = firstInvalid || document.getElementById('transferToBank');
    }
    if (Number.isNaN(amount) || amount <= 0) {
      setFieldError('transferAmount', 'transferAmountErr', '請輸入大於 0 的轉帳金額');
      firstInvalid = firstInvalid || document.getElementById('transferAmount');
    } else if (!id && immediate) {
      const fromBal = fromBank ? (Number(fromBank.balance) || 0) : 0;
      if (fromBal < amount) {
        setFieldError(
          'transferAmount',
          'transferAmountErr',
          `「${fromBank ? fromBank.name : '轉出帳戶'}」目前餘額只有 ${fmtHKD(fromBal)}，不足以立即轉出 ${fmtHKD(amount)}（若待有錢再轉，請取消勾選「立即轉帳」）。`
        );
        firstInvalid = firstInvalid || document.getElementById('transferAmount');
      }
    }
    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }

    const title = rawNote || `${fromBank ? fromBank.name : '銀行'} → ${toBank ? toBank.name : '錢包'}`;

    snapshotForUndo();
    state.isDemo = false;

    if (id) {
      const existing = state.expenses.find((x) => x.id === id);
      if (existing) {
        existing.title = title;
        existing.fromBankId = fromBankId;
        existing.toBankId = toBankId;
        existing.bankId = fromBankId;
        existing.amount = amount;
        existing.dueDate = dueDate;
        existing.recurring = recurring;
      }
      showToast(`已更新轉帳紀錄「${title}」`, true);
    } else {
      if (immediate) {
        if (fromBank) fromBank.balance = Math.round(((Number(fromBank.balance) || 0) - amount) * 100) / 100;
        if (toBank) toBank.balance = Math.round(((Number(toBank.balance) || 0) + amount) * 100) / 100;
      }
      state.expenses.unshift({
        id: uid('tr'),
        kind: 'transfer',
        title,
        amount,
        dueDate,
        category: '內部轉帳',
        fromBankId,
        toBankId,
        bankId: fromBankId,
        recurring,
        paid: Boolean(immediate),
        source: 'manual'
      });
      showToast(
        immediate
          ? `已轉帳 ${fmtHKD(amount)}：${fromBank ? fromBank.name : ''} → ${toBank ? toBank.name : ''}`
          : `已加入${recurring ? '每月固定' : '待'}轉帳 ${fmtHKD(amount)}：${fromBank ? fromBank.name : ''} → ${toBank ? toBank.name : ''}`,
        true
      );
    }

    saveState();
    transferDialog.close();
    render();
  });

  document.getElementById('deleteTransferBtn').addEventListener('click', () => {
    const id = document.getElementById('transferId').value;
    const tr = state.expenses.find((x) => x.id === id);
    if (!tr) return;
    snapshotForUndo();
    state.expenses = state.expenses.filter((x) => x.id !== id);
    state.isDemo = false;
    saveState();
    transferDialog.close();
    render();
    showToast(`已刪除轉帳紀錄「${tr.title}」（帳戶餘額不變）`, true);
  });

  document.getElementById('openApplePayBtn').addEventListener('click', () => applePayDialog.showModal());
  document.getElementById('openBackupBtn').addEventListener('click', () => backupDialog.showModal());
  document.getElementById('openClearBtn').addEventListener('click', () => clearConfirmDialog.showModal());
  document.getElementById('quickTransferBtn').addEventListener('click', () => openTransferModal(null, false));
  document.getElementById('bankTransferBtn').addEventListener('click', () => openTransferModal(null, false));
  document.getElementById('addMonthlyTransferBtn').addEventListener('click', () => openTransferModal(null, true));

  document.getElementById('jumpNextMonthBtn').addEventListener('click', (e) => {
    const target = e.currentTarget.dataset.targetMonth;
    if (target) {
      state.selectedMonth = target;
      state.filter = 'month';
      openBreakdownMonths.add(target);
      saveState();
      render();
    }
  });

  document.getElementById('jumpBreakdownBtn').addEventListener('click', () => {
    const sec = document.getElementById('monthlyBreakdownSection');
    if (state.selectedMonth && state.selectedMonth !== 'all') {
      openBreakdownMonths.add(state.selectedMonth);
      render();
    }
    sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  document.getElementById('toggleAllBreakdownBtn').addEventListener('click', () => {
    const allDetails = [...document.querySelectorAll('#monthlyBreakdownList details')];
    const shouldOpen = !allDetails.every((d) => d.open);
    allDetails.forEach((d) => {
      d.open = shouldOpen;
      if (shouldOpen) openBreakdownMonths.add(d.dataset.monthKey);
      else openBreakdownMonths.delete(d.dataset.monthKey);
    });
    updateToggleAllBreakdownLabel();
  });

  document.getElementById('exportBreakdownCsvBtn').addEventListener('click', () => {
    if (!lastForecasts.length) return;
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const bankName = (id) => state.banks.find((b) => b.id === id)?.name || '';
    const rows = [
      ['月份', '類型', '項目', '日期', '帳戶／流向', '是否每月固定', '金額 (HKD)', '期初結轉', '期末結餘']
    ];

    lastForecasts.forEach((f) => {
      const mLabel = `${f.year}-${String(f.month).padStart(2, '0')}`;
      rows.push([mLabel, '月度總結', `${f.year}年${f.month}月小計`, '', '', '', f.incomeSum - f.expenseSum, f.startBalance, f.endBalance]);
      f.incomes.forEach((x) => {
        rows.push([mLabel, '收入', x.title, x.dueDate || '', bankName(x.bankId), x.recurring ? '是' : '否', x.amount, '', '']);
      });
      f.expenses.forEach((x) => {
        rows.push([mLabel, '支出', x.title, x.dueDate || '', bankName(x.bankId), x.recurring ? '是' : '否', -x.amount, '', '']);
      });
      (f.transfers || []).forEach((x) => {
        const fromN = bankName(x.fromBankId);
        const toN = bankName(x.toBankId);
        const eff = x._availEffect || 0;
        let typeText = '內部轉帳';
        let csvAmt = 0;
        if (x._insufficientFunds) {
          typeText = '內部轉帳（餘額不足未轉出）';
          csvAmt = 0;
        } else if (eff < 0) {
          typeText = '內部轉帳（扣減可用額）';
          csvAmt = -x.amount;
        } else if (eff > 0) {
          typeText = '內部轉帳（增加可用額）';
          csvAmt = x.amount;
        } else {
          csvAmt = x.amount;
        }
        const routeText = x._insufficientFunds
          ? `${fromN} -> ${toN}（可用 ${x._availableAmount}，短缺 ${x._shortfall}）`
          : `${fromN}（轉出 -${x.amount}）-> ${toN}（轉入 +${x.amount}）`;
        rows.push([mLabel, typeText, x.title, x.dueDate || '', routeText, x.recurring ? '是' : '否', csvAmt, '', '']);
      });
      (f.excludedFlows || []).forEach((x) => {
        const isInc = isIncomeItem(x);
        rows.push([mLabel, isInc ? '不計入帳戶收入' : '不計入帳戶支出', x.title, x.dueDate || '', bankName(x.bankId), x.recurring ? '是' : '否', isInc ? x.amount : -x.amount, '', '']);
      });
      state.banks.forEach((b) => {
        const snap = f.bankSnapshots[b.id];
        if (!snap) return;
        rows.push([
          mLabel,
          snap.excluded ? '帳戶對帳（不計入可用額）' : '帳戶對帳',
          b.name,
          '',
          `收入 +${snap.incomeIn} / 轉入 +${snap.transferIn} / 轉出 -${snap.transferOut} / 支出 -${snap.expenseOut}`,
          '',
          Math.round((snap.end - snap.start) * 100) / 100,
          snap.start,
          snap.end
        ]);
      });
    });

    const csvContent = '\uFEFF' + rows.map((r) => r.map(esc).join(',')).join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `duo-balance-breakdown-${todayISO()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('已匯出每月明細對帳表（CSV）', false);
  });

  document.getElementById('forceRefreshBtn').addEventListener('click', async () => {
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.update().catch(() => {})));
      }
    } catch {}
    window.location.reload();
  });

  // Register Service Worker with immediate update checks on open/resume
  if ('serviceWorker' in navigator) {
    let swRefreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (swRefreshing) return;
      swRefreshing = true;
      window.location.reload();
    });

    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => {
        reg.update().catch(() => {});
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            reg.update().catch(() => {});
            autoRolloverRecurringItems();
            render();
          }
        });
      }).catch(() => {});
    });
  }

  initTheme();
  setupDialogs();
  autoRolloverRecurringItems();
  render();
  processIncomingShortcutURL();
})();
