/**
 * Home page: the dashboard shown after login.
 * Net profit and revenue for a chosen period (same rules as the Net Profit
 * report), a notifications bell (due cheques, low stock), a shortcut to
 * billing, and a searchable list of recent bills.
 */
class HomePage {
  constructor() {
    this.bills = [];
    this.products = [];
    this.expenses = [];
    this.bound = false;
    this.period = localStorage.getItem('home_period') || 'today';
    this.sort = 'latest';
    this.filter = 'all';
    this.query = '';
    this.limit = 30;
  }

  esc(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  /** "Rs.150,260<small>.50</small>" like the card design. */
  moneyHtml(value) {
    const n = Money.round(value);
    const sign = n < 0 ? '-' : '';
    const [whole, cents] = Math.abs(n).toFixed(2).split('.');
    return `${sign}Rs.${Number(whole).toLocaleString('en-US')}<small>.${cents}</small>`;
  }

  money(value) {
    return `Rs. ${Money.round(value).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
  }

  dateKey(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  getRange() {
    const now = new Date();
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    if (this.period === 'all') return { from: null, to: null, fromKey: null, toKey: null };
    if (this.period === 'week') start.setDate(start.getDate() - 6);
    if (this.period === 'month') start.setDate(1);
    return { from: start.getTime(), to: now.getTime(), fromKey: this.dateKey(start), toKey: this.dateKey(now) };
  }

  periodLabel() {
    return { today: 'Today', week: 'Last 7 Days', month: 'This Month', all: 'All Time' }[this.period] || 'Today';
  }

  getItemCost(item) {
    if (Object.prototype.hasOwnProperty.call(item || {}, 'costPrice')) {
      const explicit = Number(item.costPrice);
      if (Number.isFinite(explicit) && explicit >= 0) return explicit;
    }
    let product = null;
    if (item?.productId !== undefined && item?.productId !== null && item?.productId !== '') {
      product = this.productById.get(Number(item.productId)) || null;
    }
    if (!product) {
      const name = String(item?.name || '').trim().toLowerCase();
      product = name ? this.productByName.get(name) || null : null;
    }
    return Number(product?.invoicePrice) || 0;
  }

  getBalance(bill) {
    const total = Money.round(bill.total);
    if (Number.isFinite(Number(bill.balanceAmount))) return Money.clampZero(bill.balanceAmount);
    return Money.clampZero(Money.subtract(total, Money.round(bill.receivedAmount || 0)));
  }

  status(bill) {
    const s = bill.billStatus || 'active';
    if (s === 'cancelled') return { key: 'void', label: 'Cancelled', cls: 'is-failed' };
    if (s === 'returned') return { key: 'void', label: 'Returned', cls: 'is-muted' };
    if (Money.isPositive(this.getBalance(bill))) return { key: 'due', label: 'Due', cls: 'is-due' };
    return { key: 'paid', label: 'Paid', cls: 'is-success' };
  }

  methodLabel(bill) {
    const m = String(bill?.paymentMethod || (bill?.markAsCredit ? 'credit' : 'cash')).toLowerCase();
    return { cash: 'Cash', card: 'Card', pmt: 'Card', bank: 'Bank', cheque: 'Cheque', credit: 'Credit', multiple: 'Split', advance: 'Advance' }[m] || 'Payment';
  }

  /** Same calculation as Reports → Net Profit. */
  computeSummary() {
    const range = this.getRange();
    const inRange = (ts) => (range.from === null || ts >= range.from) && (range.to === null || ts <= range.to);
    let revenue = 0;
    let cogs = 0;
    this.bills
      .filter((b) => (b.billStatus || 'active') === 'active' && inRange(Number(b.timestamp) || 0))
      .forEach((bill) => {
        revenue = Money.add(revenue, Money.round(bill.total));
        (bill.items || []).forEach((item) => {
          const qty = Math.max(0, parseFloat(item.qty) || 0);
          cogs = Money.add(cogs, Money.multiply(this.getItemCost(item), qty));
        });
      });
    // Expenses only carry a date, so match whole days.
    const expenses = this.expenses
      .filter((e) => {
        const d = String(e.date || '').slice(0, 10);
        if (!d) return range.fromKey === null;
        return (range.fromKey === null || d >= range.fromKey) && (range.toKey === null || d <= range.toKey);
      })
      .reduce((sum, e) => Money.add(sum, Number(e.amount) || 0), 0);
    const net = Money.subtract(Money.subtract(revenue, cogs), expenses);
    return { revenue, cogs, expenses, net };
  }

  renderSummary() {
    const s = this.computeSummary();
    document.getElementById('home-net-profit').innerHTML = this.moneyHtml(s.net);
    document.getElementById('home-revenue').innerHTML = this.moneyHtml(s.revenue);
    document.getElementById('home-period-label').textContent = this.periodLabel();
    document.getElementById('home-net-profit').classList.toggle('is-loss', s.net < 0);
    document.querySelectorAll('#home-period-menu [data-period]').forEach((b) => {
      b.classList.toggle('active', b.dataset.period === this.period);
    });
    this.renderPie(s);
  }

  /** Donut of where the revenue went: cost, expenses and what is left as profit. */
  renderPie({ revenue, cogs, expenses, net }) {
    const svg = document.getElementById('home-pie');
    if (!svg) return;
    const cx = 60;
    const cy = 60;
    const r = 46;
    const parts = [
      { v: Math.max(0, net), cls: 'pie-profit' },
      { v: Math.max(0, cogs), cls: 'pie-cost' },
      { v: Math.max(0, expenses), cls: 'pie-exp' }
    ];
    const total = parts.reduce((a, p) => a + p.v, 0);
    let html = `<circle cx="${cx}" cy="${cy}" r="${r}" class="pie-track"/>`;
    if (total > 0) {
      let angle = -Math.PI / 2;
      parts.forEach((p) => {
        if (p.v <= 0) return;
        const frac = p.v / total;
        if (frac >= 0.9999) {
          html += `<circle cx="${cx}" cy="${cy}" r="${r}" class="${p.cls}"/>`;
          return;
        }
        const end = angle + frac * Math.PI * 2;
        const x1 = cx + r * Math.cos(angle);
        const y1 = cy + r * Math.sin(angle);
        const x2 = cx + r * Math.cos(end);
        const y2 = cy + r * Math.sin(end);
        const large = frac > 0.5 ? 1 : 0;
        html += `<path class="${p.cls}" d="M${cx},${cy} L${x1.toFixed(2)},${y1.toFixed(2)} A${r},${r} 0 ${large} 1 ${x2.toFixed(2)},${y2.toFixed(2)} Z"/>`;
        angle = end;
      });
    }
    html += `<circle cx="${cx}" cy="${cy}" r="22" class="pie-hole"/>`;
    const pct = revenue > 0 ? Math.round((net / revenue) * 100) : 0;
    html += `<text x="${cx}" y="${cy + 1}" class="pie-pct" text-anchor="middle" dominant-baseline="middle">${revenue > 0 ? `${pct}%` : '–'}</text>`;
    svg.innerHTML = html;
    svg.setAttribute('aria-label', revenue > 0 ? `Net margin ${pct}%` : 'No sales in this period');
  }

  getNotifications() {
    const items = [];
    const today = this.dateKey(new Date());
    const rv = window.reportsView;
    let dueCheques = 0;
    let dueAmount = 0;
    let overdue = 0;
    this.bills.forEach((bill) => {
      if ((bill.billStatus || 'active') !== 'active' || !rv?.getPaymentRows) return;
      rv.getPaymentRows(bill)
        .filter((p) => p.method === 'cheque' && p.chequeDate && (p.chequeStatus || 'pending') === 'pending')
        .forEach((p) => {
          const d = String(p.chequeDate).slice(0, 10);
          if (d > today) return;
          dueCheques += 1;
          dueAmount = Money.add(dueAmount, Number(p.chequeAmount || p.amount) || 0);
          if (d < today) overdue += 1;
        });
    });
    if (dueCheques) {
      items.push({
        icon: '🧾',
        title: `${dueCheques} cheque${dueCheques === 1 ? '' : 's'} to deposit`,
        text: `${this.money(dueAmount)}${overdue ? ` • ${overdue} past date` : ' • due today'}`,
        report: 'cheques'
      });
    }

    const low = this.products.filter((p) => (Number(p.stock) || 0) <= (Number(p.reorderLevel) || 5));
    const out = low.filter((p) => (Number(p.stock) || 0) <= 0).length;
    if (low.length) {
      items.push({
        icon: '📦',
        title: `${low.length} product${low.length === 1 ? '' : 's'} low on stock`,
        text: out ? `${out} out of stock` : 'At or below reorder level',
        report: 'lowstock'
      });
    }
    return items;
  }

  renderNotifications() {
    const items = this.getNotifications();
    const badge = document.getElementById('home-bell-badge');
    badge.textContent = items.length ? String(items.length) : '';
    badge.classList.toggle('hidden', !items.length);
    const panel = document.getElementById('home-notif-panel');
    panel.innerHTML = `
      <div class="home-pop-title">Notifications</div>
      ${items.length ? items.map((n) => `
        <button type="button" class="home-notif" data-report="${n.report}">
          <span class="home-notif-icon" aria-hidden="true">${n.icon}</span>
          <span class="home-notif-text"><strong>${this.esc(n.title)}</strong><small>${this.esc(n.text)}</small></span>
          <span class="home-notif-go" aria-hidden="true">›</span>
        </button>`).join('') : '<div class="home-pop-empty">You\'re all caught up.</div>'}
    `;
  }

  visibleBills() {
    const q = this.query;
    let list = this.bills.filter((bill) => {
      if (this.filter !== 'all' && this.status(bill).key !== this.filter) return false;
      if (!q) return true;
      return [bill.customerName || 'Walk-in Customer', bill.customerPhone, bill.id, bill.billNumber]
        .some((v) => String(v ?? '').toLowerCase().includes(q));
    });
    if (this.sort === 'amount') {
      list = list.sort((a, b) => (Number(b.total) || 0) - (Number(a.total) || 0));
    } else {
      const dir = this.sort === 'oldest' ? 1 : -1;
      list = list.sort((a, b) => dir * ((Number(a.timestamp) || 0) - (Number(b.timestamp) || 0)));
    }
    return list;
  }

  formatDate(ts) {
    const d = new Date(Number(ts) || 0);
    const date = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    return `${date} • ${time}`;
  }

  renderList() {
    const box = document.getElementById('home-transactions');
    const all = this.visibleBills();
    const list = all.slice(0, this.limit);
    document.getElementById('home-sort-label').textContent = { latest: 'Latest', oldest: 'Oldest', amount: 'Amount' }[this.sort];
    document.getElementById('home-filter-dot').classList.toggle('hidden', this.filter === 'all');
    document.querySelectorAll('#home-filter-menu [data-filter]').forEach((b) => {
      b.classList.toggle('active', b.dataset.filter === this.filter);
    });
    const more = document.getElementById('home-view-all');
    more.classList.toggle('hidden', !this.bills.length);
    more.textContent = all.length > list.length ? `View all ${all.length.toLocaleString()} bills` : 'View all bills';

    if (!this.bills.length) {
      box.innerHTML = '<div class="home-empty">No bills yet. Tap <strong>Go To Billing</strong> to create the first one.</div>';
      return;
    }
    if (!list.length) {
      box.innerHTML = '<div class="home-empty">No bills match your search.</div>';
      return;
    }
    box.innerHTML = list.map((bill) => {
      const st = this.status(bill);
      const name = bill.customerName || 'Walk-in Customer';
      const walkIn = !bill.customerName || /walk-?in/i.test(name);
      const initial = walkIn ? '' : this.esc(name.trim().charAt(0).toUpperCase());
      return `
        <button type="button" class="home-tx" data-bill-id="${this.esc(bill.id)}">
          <span class="home-tx-icon${walkIn ? ' is-walkin' : ''}" aria-hidden="true">${initial || '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="8.2" r="4"/><path d="M4.5 20c.8-3.7 3.8-6 7.5-6s6.7 2.3 7.5 6z"/></svg>'}</span>
          <span class="home-tx-main">
            <strong>${this.esc(name)}</strong>
            <small>${this.esc(this.formatDate(bill.timestamp))}</small>
          </span>
          <span class="home-tx-mid">
            <strong>${this.esc(this.money(bill.total))}</strong>
            <small>${this.esc(this.methodLabel(bill))}</small>
          </span>
          <span class="home-tx-status ${st.cls}">${st.label}</span>
        </button>`;
    }).join('');
  }

  shopName() {
    let profile = {};
    try { profile = JSON.parse(localStorage.getItem('denuwara_shop_profile') || '{}'); } catch (e) {}
    const raw = String(profile.businessName || window.share?.businessName || 'Denuwara Tire').trim();
    // "DENUWARA TYRE CARE" → "Denuwara Tyre Care"
    const name = raw === raw.toUpperCase()
      ? raw.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())
      : raw;
    return `${name} !`;
  }

  closePops(except) {
    document.querySelectorAll('#home-page .home-pop').forEach((p) => {
      if (p !== except) p.classList.add('hidden');
    });
  }

  togglePop(id) {
    const pop = document.getElementById(id);
    const open = pop.classList.contains('hidden');
    this.closePops(pop);
    pop.classList.toggle('hidden', !open);
  }

  openReport(type) {
    const select = document.getElementById('reports-type');
    const period = document.getElementById('reports-period');
    if (select) select.value = type;
    if (period && type === 'cheques') period.value = 'all';
    window.app.navigate('reports');
  }

  bind() {
    if (this.bound) return;
    this.bound = true;
    const $ = (id) => document.getElementById(id);

    $('home-bell').addEventListener('click', (e) => { e.stopPropagation(); this.togglePop('home-notif-panel'); });
    $('home-period-btn').addEventListener('click', (e) => { e.stopPropagation(); this.togglePop('home-period-menu'); });
    $('home-filter-btn').addEventListener('click', (e) => { e.stopPropagation(); this.togglePop('home-filter-menu'); });

    $('home-period-menu').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-period]');
      if (!btn) return;
      this.period = btn.dataset.period;
      localStorage.setItem('home_period', this.period);
      this.closePops();
      this.renderSummary();
    });
    $('home-filter-menu').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-filter]');
      if (!btn) return;
      this.filter = btn.dataset.filter;
      this.closePops();
      this.renderList();
    });
    $('home-notif-panel').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-report]');
      if (!btn) return;
      this.closePops();
      this.openReport(btn.dataset.report);
    });
    $('home-sort-btn').addEventListener('click', () => {
      const order = ['latest', 'oldest', 'amount'];
      this.sort = order[(order.indexOf(this.sort) + 1) % order.length];
      this.renderList();
    });
    let t = null;
    $('home-search').addEventListener('input', (e) => {
      clearTimeout(t);
      t = setTimeout(() => {
        this.query = String(e.target.value || '').trim().toLowerCase();
        this.renderList();
      }, 120);
    });
    const openProfit = () => this.openReport('profit');
    $('home-card-open').addEventListener('click', openProfit);
    $('home-card-open').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openProfit(); } });

    // Tap a bill: open it in Bill History, filtered to that customer.
    $('home-transactions').addEventListener('click', (e) => {
      const row = e.target.closest('.home-tx');
      if (!row) return;
      const bill = this.bills.find((b) => String(b.id) === row.dataset.billId);
      const search = document.getElementById('history-search');
      if (search) search.value = bill?.customerName || '';
      window.app.navigate('history');
    });

    document.addEventListener('click', (e) => {
      if (!e.target.closest('#home-page .home-pop-anchor')) this.closePops();
    });
  }

  async render() {
    this.bind();
    document.getElementById('home-shop-name').textContent = this.shopName();
    const [bills, products, expenses] = await Promise.all([
      window.db.getBills(),
      window.db.getProducts(),
      window.db.getExpenses ? window.db.getExpenses().catch(() => []) : []
    ]);
    this.bills = bills || [];
    this.products = products || [];
    this.expenses = expenses || [];
    this.productById = new Map(this.products.map((p) => [Number(p.id), p]));
    this.productByName = new Map(this.products.map((p) => [String(p.name || '').trim().toLowerCase(), p]));
    this.renderSummary();
    this.renderNotifications();
    this.renderList();
  }

  /** Round Home button at the start of every page header. */
  addHomeButtons() {
    document.querySelectorAll('.page:not(#login-page):not(#home-page) .top-header').forEach((header) => {
      if (header.querySelector('.home-nav-btn')) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'home-nav-btn';
      btn.title = 'Home';
      btn.setAttribute('aria-label', 'Home');
      btn.setAttribute('data-no-loading', '');
      btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 11 12 4l8.5 7"/><path d="M6 9.5V19a1 1 0 0 0 1 1h3.5v-5.5h3V20H17a1 1 0 0 0 1-1V9.5"/></svg>';
      btn.addEventListener('click', () => window.app.navigate('home'));
      const title = header.querySelector('h1');
      if (title) title.prepend(btn);
      else header.prepend(btn);
    });
  }

  init() {
    this.addHomeButtons();
  }
}

window.homePage = new HomePage();
