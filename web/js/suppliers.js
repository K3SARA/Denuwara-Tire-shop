class SuppliersPage {
  constructor() {
    this.suppliers = [];
    this.purchases = [];
    this.payments = [];
    this.filter = 'all';
    this.sortBy = 'due_desc';
    this.searchQuery = '';
    this.currentProfileSupplierId = null;
    this.currentProfilePurchases = [];
    this.currentProfilePayments = [];
    this.purchaseRowCounter = 0;
    this.productsCache = [];
  }

  escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  formatAmount(val) {
    return (Number(val) || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }

  init() {
    const searchInput = document.getElementById('suppliers-search');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        this.searchQuery = (e.target.value || '').trim().toLowerCase();
        this.renderList(this.getFilteredSuppliers());
      });
    }

    const filterPills = document.getElementById('supplier-filter-pills');
    if (filterPills) {
      filterPills.addEventListener('click', (e) => {
        const btn = e.target.closest('.cust-filter-pill');
        if (!btn) return;
        filterPills.querySelectorAll('.cust-filter-pill').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.filter = btn.getAttribute('data-supp-filter') || 'all';
        this.renderList(this.getFilteredSuppliers());
      });
    }

    const sortSelect = document.getElementById('suppliers-sort-select');
    if (sortSelect) {
      const updateSortTitle = () => {
        const text = sortSelect.options[sortSelect.selectedIndex]?.text || '';
        const wrap = sortSelect.closest('.supp-sort-btn-wrap');
        if (wrap) wrap.title = `Sort: ${text}`;
      };
      sortSelect.addEventListener('change', (e) => {
        this.sortBy = e.target.value || 'due_desc';
        updateSortTitle();
        this.renderList(this.getFilteredSuppliers());
      });
      updateSortTitle();
    }
  }

  async render() {
    if (!window.db) return;
    try {
      const [suppliers, purchases, payments, products] = await Promise.all([
        window.db.getSuppliers(),
        window.db.getPurchases(),
        window.db.getSupplierPayments(),
        window.db.getProducts(true)
      ]);
      this.suppliers = suppliers || [];
      this.purchases = purchases || [];
      this.payments = payments || [];
      this.productsCache = products || [];

      // Once per session: repair stored supplier balances that drifted from the records.
      if (!this.balancesChecked) {
        this.balancesChecked = true;
        const drifted = this.suppliers.some((s) => s.currentBalance === undefined
          || Money.round(s.currentBalance) !== this.computeSupplierBalance(s).balance);
        if (drifted && window.db.recalculateSupplierBalances) {
          window.db.recalculateSupplierBalances().catch((err) => console.warn('Supplier balance repair failed:', err));
        }
      }

      this.updateMetrics();
      this.updateFilterBadges();
      this.renderList(this.getFilteredSuppliers());
    } catch (err) {
      console.error('Failed to render suppliers:', err);
    }
  }

  computeSupplierBalance(supplier) {
    const opening = Money.round(supplier.openingBalance || 0);
    const suppPurchases = this.purchases.filter((p) => Number(p.supplierId) === Number(supplier.id));
    const suppPayments = this.payments.filter((p) => Number(p.supplierId) === Number(supplier.id));

    // Total inward stock value
    const totalPurchased = suppPurchases.reduce((sum, p) => Money.add(sum, p.totalAmount || 0), 0);
    // Initial payments recorded on purchase bills
    const purchasePaid = suppPurchases.reduce((sum, p) => Money.add(sum, p.paidAmount || 0), 0);
    // Additional payments recorded separately
    const standalonePaid = suppPayments.reduce((sum, p) => Money.add(sum, p.amount || 0), 0);

    const totalPaid = Money.add(purchasePaid, standalonePaid);
    const totalPayable = Money.add(opening, totalPurchased);
    const balance = Money.subtract(totalPayable, totalPaid);

    return {
      opening,
      totalPurchased,
      totalPaid,
      balance,
      purchasesCount: suppPurchases.length,
      paymentsCount: suppPayments.length,
      billPaidCount: suppPurchases.filter((p) => Money.isPositive(p.paidAmount)).length
    };
  }

  /**
   * Work out how much is still due on each bill. Separate payments (and any
   * extra paid on a bill beyond its total) are applied oldest debt first:
   * opening due, then bills from oldest to newest. Display only: saved
   * records are not changed.
   * Returns { opening: remainingOpening, bills: Map(purchaseId -> { remaining, coveredLater }) }.
   */
  allocateSupplierDues(supplier, purchases, payments) {
    const id = Number(supplier && supplier.id);
    const bills = (purchases || [])
      .filter((p) => Number(p.supplierId) === id)
      .slice()
      .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || (a.timestamp || 0) - (b.timestamp || 0) || (a.id || 0) - (b.id || 0));

    let credit = (payments || [])
      .filter((pay) => Number(pay.supplierId) === id)
      .reduce((sum, pay) => Money.add(sum, pay.amount || 0), 0);
    bills.forEach((p) => {
      const extra = Money.subtract(p.paidAmount || 0, p.totalAmount || 0);
      if (Money.isPositive(extra)) credit = Money.add(credit, extra);
    });

    const take = (due) => {
      const used = Money.isGreaterThan(credit, due) ? due : credit;
      credit = Money.subtract(credit, used);
      return used;
    };

    const openingDue = Money.clampZero((supplier && supplier.openingBalance) || 0);
    const openingRemaining = Money.subtract(openingDue, take(openingDue));

    const result = new Map();
    bills.forEach((p) => {
      const billDue = Money.clampZero(Money.subtract(p.totalAmount || 0, p.paidAmount || 0));
      const coveredLater = take(billDue);
      result.set(p.id, { remaining: Money.subtract(billDue, coveredLater), coveredLater });
    });
    return { opening: openingRemaining, bills: result };
  }

  updateMetrics() {
    const totalCountEl = document.getElementById('supp-metric-count');
    const totalDueEl = document.getElementById('supp-metric-due');
    const totalPurchasesEl = document.getElementById('supp-metric-purchases');

    let totalDueSum = 0;
    let dueCount = 0;

    this.suppliers.forEach((s) => {
      const info = this.computeSupplierBalance(s);
      if (Money.isPositive(info.balance)) {
        totalDueSum = Money.add(totalDueSum, info.balance);
        dueCount += 1;
      }
    });

    const allPurchasesTotal = this.purchases.reduce((sum, p) => Money.add(sum, p.totalAmount || 0), 0);

    if (totalCountEl) totalCountEl.textContent = this.suppliers.length;
    if (totalDueEl) totalDueEl.textContent = `LKR ${this.formatAmount(totalDueSum)}`;
    if (totalPurchasesEl) totalPurchasesEl.textContent = `LKR ${this.formatAmount(allPurchasesTotal)}`;
  }

  updateFilterBadges() {
    let dueCount = 0;
    let paidCount = 0;

    this.suppliers.forEach((s) => {
      const info = this.computeSupplierBalance(s);
      if (Money.isPositive(info.balance)) {
        dueCount += 1;
      } else {
        paidCount += 1;
      }
    });

    const allBadge = document.getElementById('supp-pill-all');
    const dueBadge = document.getElementById('supp-pill-due');
    const paidBadge = document.getElementById('supp-pill-paid');

    if (allBadge) allBadge.textContent = this.suppliers.length;
    if (dueBadge) dueBadge.textContent = dueCount;
    if (paidBadge) paidBadge.textContent = paidCount;
  }

  getFilteredSuppliers() {
    let list = [...this.suppliers];

    if (this.searchQuery) {
      const q = this.searchQuery;
      list = list.filter((s) => {
        const name = (s.name || '').toLowerCase();
        const phone = (s.phone || '').toLowerCase();
        const contact = (s.contactPerson || '').toLowerCase();
        const address = (s.address || '').toLowerCase();
        return name.includes(q) || phone.includes(q) || contact.includes(q) || address.includes(q);
      });
    }

    if (this.filter === 'due') {
      list = list.filter((s) => {
        const info = this.computeSupplierBalance(s);
        return Money.isPositive(info.balance);
      });
    } else if (this.filter === 'paid') {
      list = list.filter((s) => {
        const info = this.computeSupplierBalance(s);
        return !Money.isPositive(info.balance);
      });
    }

    list.sort((a, b) => {
      if (this.sortBy === 'due_desc') {
        const balA = this.computeSupplierBalance(a).balance;
        const balB = this.computeSupplierBalance(b).balance;
        return balB - balA;
      }
      if (this.sortBy === 'name_asc') {
        return (a.name || '').localeCompare(b.name || '');
      }
      return (b.created_at || 0) - (a.created_at || 0);
    });

    return list;
  }

  renderList(suppliers) {
    const container = document.getElementById('suppliers-list');
    if (!container) return;

    if (!suppliers.length) {
      container.innerHTML = `
        <div style="text-align: center; padding: 40px 16px; color: var(--text-muted);">
          <div style="font-size: 2.2rem; margin-bottom: 8px;">🚚</div>
          <div style="font-size: 1.05rem; font-weight: 700; color: var(--text-main);">No suppliers found</div>
          <div style="font-size: 0.85rem; margin-top: 4px;">Tap "+ Add Supplier" or "+ Record Stock-In" to register suppliers.</div>
        </div>
      `;
      return;
    }

    container.innerHTML = suppliers.map((s) => {
      const info = this.computeSupplierBalance(s);
      const isDue = Money.isPositive(info.balance);
      const isAdvance = info.balance < 0;

      let badgeHtml = '';
      if (isDue) {
        badgeHtml = `<span class="customers-due" style="font-weight: 800; font-size: 0.85rem;">Due LKR ${this.formatAmount(info.balance)}</span>`;
      } else if (isAdvance) {
        badgeHtml = `<span class="customers-advance" style="font-weight: 800; font-size: 0.85rem;">-LKR ${this.formatAmount(Math.abs(info.balance))}</span>`;
      } else {
        badgeHtml = `<span class="customers-paid" style="font-weight: 800; font-size: 0.85rem;">Clear / Paid &#10003;</span>`;
      }

      const metaParts = [];
      if (s.contactPerson) metaParts.push(this.escapeHtml(s.contactPerson));
      if (s.address) metaParts.push(this.escapeHtml(s.address));
      const metaText = metaParts.join(' &bull; ') || 'No address provided';

      return `
        <div class="card" style="margin-bottom: 12px; border-radius: 14px; padding: 14px 16px; transition: transform 0.15s ease, box-shadow 0.15s ease;">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; margin-bottom: 8px;">
            <div style="flex: 1; min-width: 0;" onclick="suppliersPage.openProfileModal(${s.id})" role="button" tabindex="0">
              <div style="font-weight: 800; font-size: 1.05rem; color: var(--text-main); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer;">
                ${this.escapeHtml(s.name)}
              </div>
              <div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 2px;">
                ${metaText}
              </div>
            </div>
            <div style="text-align: right; flex-shrink: 0;">
              ${badgeHtml}
            </div>
          </div>

          <div style="display: flex; justify-content: space-between; align-items: center; padding: 8px 0; border-top: 1px solid var(--border-color, rgba(0,0,0,0.06)); margin-top: 6px; font-size: 0.8rem; color: var(--text-muted);">
            <div>
              ${s.phone ? `<a href="tel:${this.escapeHtml(s.phone)}" style="color: var(--accent-color, #059669); font-weight: 600; text-decoration: none; display: inline-flex; align-items: center; gap: 4px;">📞 ${this.escapeHtml(s.phone)}</a>` : '<span>No phone</span>'}
            </div>
            <div>
              <span>Purchases: <strong>LKR ${this.formatAmount(info.totalPurchased)}</strong> (${info.purchasesCount})</span>
            </div>
          </div>

          <div style="display: flex; gap: 8px; margin-top: 10px;">
            ${isDue ? `
              <button type="button" class="btn-primary" style="flex: 1; padding: 7px 12px; font-size: 0.82rem; font-weight: 700; border-radius: 8px;" onclick="suppliersPage.openPaymentModal(${s.id})">
                💳 Pay Due
              </button>
            ` : ''}
            <button type="button" class="btn-tool" style="flex: 1; padding: 7px 12px; font-size: 0.82rem; font-weight: 700; border-radius: 8px;" onclick="suppliersPage.openPurchaseModal(${s.id})">
              📦 + Stock-In
            </button>
            <button type="button" class="btn-tool" style="padding: 7px 14px; font-size: 0.82rem; font-weight: 700; border-radius: 8px;" onclick="suppliersPage.openProfileModal(${s.id})" title="View Ledger">
              Profile &rarr;
            </button>
          </div>
        </div>
      `;
    }).join('');
  }

  // =================== ADD / EDIT SUPPLIER ===================
  openSupplierModal(supplierId = null) {
    const titleEl = document.getElementById('supplier-modal-title');
    const idInput = document.getElementById('supplier-modal-id');
    const nameInput = document.getElementById('supplier-modal-name');
    const phoneInput = document.getElementById('supplier-modal-phone');
    const contactInput = document.getElementById('supplier-modal-contact');
    const addressInput = document.getElementById('supplier-modal-address');
    const bankInput = document.getElementById('supplier-modal-bank');
    const openingInput = document.getElementById('supplier-modal-opening');
    const openingWrap = document.getElementById('supplier-modal-opening-wrap');

    if (supplierId) {
      const s = this.suppliers.find((item) => Number(item.id) === Number(supplierId));
      if (!s) return;
      if (titleEl) titleEl.textContent = 'Edit Supplier';
      if (idInput) idInput.value = s.id;
      if (nameInput) nameInput.value = s.name || '';
      if (phoneInput) phoneInput.value = s.phone || '';
      if (contactInput) contactInput.value = s.contactPerson || '';
      if (addressInput) addressInput.value = s.address || '';
      if (bankInput) bankInput.value = s.bankDetails || '';
      if (openingInput) openingInput.value = s.openingBalance || '';
      if (openingWrap) openingWrap.style.display = 'none'; // Don't allow editing opening after creation
    } else {
      if (titleEl) titleEl.textContent = 'Add New Supplier';
      if (idInput) idInput.value = '';
      if (nameInput) nameInput.value = '';
      if (phoneInput) phoneInput.value = '';
      if (contactInput) contactInput.value = '';
      if (addressInput) addressInput.value = '';
      if (bankInput) bankInput.value = '';
      if (openingInput) openingInput.value = '';
      if (openingWrap) openingWrap.style.display = 'block';
    }

    window.app?.openModal('supplier-modal');
  }

  async saveSupplier() {
    const idInput = document.getElementById('supplier-modal-id');
    const nameInput = document.getElementById('supplier-modal-name');
    const phoneInput = document.getElementById('supplier-modal-phone');
    const contactInput = document.getElementById('supplier-modal-contact');
    const addressInput = document.getElementById('supplier-modal-address');
    const bankInput = document.getElementById('supplier-modal-bank');
    const openingInput = document.getElementById('supplier-modal-opening');

    const name = (nameInput?.value || '').trim();
    if (!name) {
      alert('Please enter a supplier or company name.');
      nameInput?.focus();
      return;
    }

    const id = idInput?.value ? Number(idInput.value) : null;
    const phone = (phoneInput?.value || '').trim();
    const contact = (contactInput?.value || '').trim();
    const address = (addressInput?.value || '').trim();
    const bank = (bankInput?.value || '').trim();
    const opening = parseFloat(openingInput?.value || '0') || 0;
    if (opening < 0) {
      alert('Opening due cannot be negative.');
      openingInput?.focus();
      return;
    }

    await window.app?.withLoading(async () => {
      if (id) {
        await window.db.updateSupplier(id, {
          name,
          phone,
          contactPerson: contact,
          address,
          bankDetails: bank
        });
      } else {
        const res = await window.db.addSupplier(name, phone, address, contact, bank, opening);
        if (!res.ok) {
          alert(res.error || 'Failed to add supplier.');
          return;
        }
      }
      window.app?.closeModal('supplier-modal');
      await this.render();
      if (this.currentProfileSupplierId === id) {
        await this.openProfileModal(id);
      }
    }, 'Saving supplier...', 'Updating directory');
  }

  // =================== RECORD PURCHASE / STOCK IN ===================
  setPurchaseModalMode(editing) {
    this.editingPurchaseId = editing ? editing.id : null;
    const title = document.getElementById('purchase-modal-title');
    const subtitle = document.getElementById('purchase-modal-subtitle');
    const saveBtn = document.getElementById('purchase-modal-save');
    const select = document.getElementById('purchase-supplier-select');
    if (title) title.textContent = editing ? 'Edit Purchase' : 'Record Stock-In';
    if (subtitle) {
      subtitle.textContent = editing
        ? `Bill #${editing.invoiceNumber || editing.id} \u2022 stock and balance will be adjusted`
        : 'Goods received from a supplier';
    }
    if (saveBtn) saveBtn.textContent = editing ? 'Save Changes' : 'Save Stock-In';
    // The supplier of an existing purchase can't be changed.
    if (select) select.disabled = !!editing;
  }

  openPurchaseModal(preselectedSupplierId = null) {
    this.setPurchaseModalMode(null);
    const select = document.getElementById('purchase-supplier-select');
    if (select) {
      select.innerHTML = '<option value="">Select Supplier...</option>' + this.suppliers.map((s) => `
        <option value="${s.id}" ${Number(preselectedSupplierId) === Number(s.id) ? 'selected' : ''}>${this.escapeHtml(s.name)}</option>
      `).join('');
    }

    const dateInput = document.getElementById('purchase-date');
    if (dateInput) dateInput.value = new Date().toISOString().slice(0, 10);

    const invNoInput = document.getElementById('purchase-invoice-no');
    if (invNoInput) invNoInput.value = '';

    const paidInput = document.getElementById('purchase-paid-amount');
    if (paidInput) paidInput.value = '';

    const notesInput = document.getElementById('purchase-notes');
    if (notesInput) notesInput.value = '';

    const itemsContainer = document.getElementById('purchase-items-list');
    if (itemsContainer) itemsContainer.innerHTML = '';
    this.purchaseRowCounter = 0;

    // Start with 1 empty item row
    this.addPurchaseItemRow();

    this.updatePurchaseTotals();
    window.app?.openModal('purchase-modal');
  }

  addPurchaseItemRow(initial = {}) {
    const container = document.getElementById('purchase-items-list');
    if (!container) return;

    this.purchaseRowCounter += 1;
    const rowId = `pur-item-row-${this.purchaseRowCounter}`;
    const row = document.createElement('div');
    row.id = rowId;
    row.className = 'purchase-item-row';
    const itemNumber = container.querySelectorAll('.purchase-item-row').length + 1;

    row.innerHTML = `
      <div class="pm-item-head">
        <span class="pm-item-label">Item <span class="pm-item-num">${itemNumber}</span></span>
        <button type="button" class="pm-item-remove" onclick="suppliersPage.removePurchaseItemRow('${rowId}')" title="Remove item" aria-label="Remove item">&times;</button>
      </div>
      <div class="input-group pm-item-product">
        <label>Product</label>
        <input type="text" class="input-field pur-item-name" placeholder="Search or type product name" value="${this.escapeHtml(initial.name || '')}" autocomplete="off" />
        <div class="pur-product-dropdown customer-dropdown"></div>
      </div>
      <div class="pm-item-numbers">
        <div class="input-group">
          <label>Qty</label>
          <input type="number" class="input-field pur-item-qty" placeholder="1" value="${initial.qty || '1'}" min="1" step="1" inputmode="numeric" oninput="suppliersPage.updatePurchaseTotals()" />
        </div>
        <div class="input-group">
          <label>Cost each (LKR)</label>
          <input type="number" class="input-field pur-item-cost" placeholder="0.00" value="${initial.cost || ''}" min="0" step="0.01" inputmode="decimal" oninput="suppliersPage.updatePurchaseTotals()" />
        </div>
        <div class="pm-item-line">
          <span>Line total</span>
          <strong class="pur-item-line-total">LKR 0</strong>
        </div>
      </div>
    `;

    container.appendChild(row);
    this.updatePurchaseTotals();
    // Only jump to a blank row the user just added, not to rows being pre-filled.
    if (itemNumber > 1 && !initial.name) {
      row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      row.querySelector('.pur-item-name')?.focus();
    }

    // Bind product autocomplete on the row
    const nameInput = row.querySelector('.pur-item-name');
    const dropdown = row.querySelector('.pur-product-dropdown');
    const costInput = row.querySelector('.pur-item-cost');

    if (nameInput && dropdown) {
      nameInput.addEventListener('input', () => {
        const val = nameInput.value.trim().toLowerCase();
        if (!val) {
          dropdown.style.display = 'none';
          return;
        }
        const matches = this.productsCache.filter((p) => (p.name || '').toLowerCase().includes(val)).slice(0, 6);
        if (!matches.length) {
          dropdown.style.display = 'none';
          return;
        }
        dropdown.innerHTML = matches.map((p) => `
          <div class="customer-dropdown-item" style="padding: 6px 10px; cursor: pointer; border-bottom: 1px solid var(--border-color, #eee);" data-name="${this.escapeHtml(p.name)}" data-cost="${p.invoicePrice || 0}">
            <div style="font-weight: 600; font-size: 0.85rem;">${this.escapeHtml(p.name)}</div>
            <div style="font-size: 0.75rem; color: var(--text-muted);">Stock: ${p.stock || 0} &bull; Last Cost: LKR ${this.formatAmount(p.invoicePrice || 0)}</div>
          </div>
        `).join('');
        dropdown.style.display = 'block';

        dropdown.querySelectorAll('.customer-dropdown-item').forEach((item) => {
          item.addEventListener('click', () => {
            nameInput.value = item.getAttribute('data-name');
            const c = Number(item.getAttribute('data-cost')) || 0;
            if (c > 0 && costInput && !costInput.value) {
              costInput.value = c;
            }
            dropdown.style.display = 'none';
            this.updatePurchaseTotals();
          });
        });
      });

      document.addEventListener('click', (e) => {
        if (!row.contains(e.target)) dropdown.style.display = 'none';
      });
    }
  }

  removePurchaseItemRow(rowId) {
    const el = document.getElementById(rowId);
    if (el) el.remove();
    this.updatePurchaseTotals();
  }

  updatePurchaseTotals() {
    const rows = document.querySelectorAll('.purchase-item-row');
    let total = 0;

    rows.forEach((row, index) => {
      const qty = parseFloat(row.querySelector('.pur-item-qty')?.value || '0') || 0;
      const cost = parseFloat(row.querySelector('.pur-item-cost')?.value || '0') || 0;
      const line = Money.multiply(cost, qty);
      total = Money.add(total, line);
      const lineEl = row.querySelector('.pur-item-line-total');
      if (lineEl) lineEl.textContent = `LKR ${this.formatAmount(line)}`;
      const numEl = row.querySelector('.pm-item-num');
      if (numEl) numEl.textContent = String(index + 1);
    });
    // Hide the remove button when only one item is left.
    rows.forEach((row) => row.classList.toggle('is-only', rows.length === 1));

    const totalEl = document.getElementById('purchase-total-display');
    if (totalEl) totalEl.textContent = `LKR ${this.formatAmount(total)}`;

    this.updatePurchaseBalance();
  }

  updatePurchaseBalance() {
    const rows = document.querySelectorAll('.purchase-item-row');
    let total = 0;
    rows.forEach((row) => {
      const qty = parseFloat(row.querySelector('.pur-item-qty')?.value || '0') || 0;
      const cost = parseFloat(row.querySelector('.pur-item-cost')?.value || '0') || 0;
      total = Money.add(total, Money.multiply(cost, qty));
    });

    const paidInput = document.getElementById('purchase-paid-amount');
    const paid = parseFloat(paidInput?.value || '0') || 0;
    const due = Money.clampZero(Money.subtract(total, paid));

    const dueEl = document.getElementById('purchase-due-display');
    if (dueEl) dueEl.textContent = `LKR ${this.formatAmount(due)}`;
    // Colour the whole balance row: red while we still owe, green when fully paid.
    document.getElementById('purchase-due-row')?.classList.toggle('is-clear', due <= 0);
  }

  async savePurchase() {
    const supplierSelect = document.getElementById('purchase-supplier-select');
    const supplierId = supplierSelect ? Number(supplierSelect.value) : 0;
    if (!supplierId) {
      alert('Please select a supplier.');
      supplierSelect?.focus();
      return;
    }

    const supplier = this.suppliers.find((s) => Number(s.id) === supplierId);
    const supplierName = supplier ? supplier.name : 'Supplier';

    const dateInput = document.getElementById('purchase-date');
    const date = dateInput?.value || new Date().toISOString().slice(0, 10);
    const invoiceNo = (document.getElementById('purchase-invoice-no')?.value || '').trim();
    const autoUpdateStock = document.getElementById('purchase-auto-stock')?.checked !== false;
    const paymentMethod = document.getElementById('purchase-payment-method')?.value || 'cash';
    const notes = (document.getElementById('purchase-notes')?.value || '').trim();

    const rows = document.querySelectorAll('.purchase-item-row');
    const items = [];
    let total = 0;

    let hasNegative = false;
    rows.forEach((row) => {
      const name = (row.querySelector('.pur-item-name')?.value || '').trim();
      const qty = parseFloat(row.querySelector('.pur-item-qty')?.value || '0') || 0;
      const cost = parseFloat(row.querySelector('.pur-item-cost')?.value || '0') || 0;
      if (qty < 0 || cost < 0) hasNegative = true;

      if (name && qty > 0) {
        items.push({ name, qty, cost, total: Money.multiply(cost, qty) });
        total = Money.add(total, Money.multiply(cost, qty));
      }
    });

    if (hasNegative) {
      alert('Quantity and cost cannot be negative.');
      return;
    }
    if (!items.length) {
      alert('Please add at least one supplied item with quantity.');
      return;
    }

    const paidInput = document.getElementById('purchase-paid-amount');
    const paidAmount = parseFloat(paidInput?.value || '0') || 0;
    if (paidAmount < 0) {
      alert('Paid amount cannot be negative.');
      paidInput?.focus();
      return;
    }
    if (Money.isGreaterThan(paidAmount, total)) {
      const extra = Money.subtract(paidAmount, total);
      const ok = confirm(
        `Paid amount (LKR ${this.formatAmount(paidAmount)}) is more than the bill total (LKR ${this.formatAmount(total)}).\n\n`
        + `The extra LKR ${this.formatAmount(extra)} will be kept as an advance with this supplier.\n\nSave anyway?`
      );
      if (!ok) {
        paidInput?.focus();
        return;
      }
    }
    const balanceAmount = Money.clampZero(Money.subtract(total, paidAmount));

    if (this.editingPurchaseId) {
      const editingId = this.editingPurchaseId;
      await window.app?.withLoading(async () => {
        const res = await window.db.updatePurchase(editingId, {
          invoiceNumber: invoiceNo,
          date,
          items,
          totalAmount: total,
          paidAmount,
          paymentMethod,
          autoUpdateStock,
          notes
        });
        if (!res || !res.ok) {
          alert((res && res.error) || 'Failed to update purchase.');
          return;
        }
        this.setPurchaseModalMode(null);
        window.app?.closeModal('purchase-modal');
        await this.render();
        if (this.currentProfileSupplierId) {
          await this.openProfileModal(this.currentProfileSupplierId);
        }
      }, 'Saving changes...', 'Adjusting stock and dues');
      return;
    }

    await window.app?.withLoading(async () => {
      const addRes = await window.db.addPurchase({
        invoiceNumber: invoiceNo,
        supplierId,
        supplierName,
        date,
        items,
        totalAmount: total,
        paidAmount,
        balanceAmount,
        paymentMethod,
        autoUpdateStock,
        notes
      });
      if (addRes && addRes.ok === false) {
        alert(addRes.error || 'Failed to save purchase.');
        return;
      }

      window.app?.closeModal('purchase-modal');
      await this.render();
      if (this.currentProfileSupplierId === supplierId) {
        await this.openProfileModal(supplierId);
      }
    }, 'Saving purchase...', 'Updating stock and dues');
  }

  // =================== PAY SUPPLIER DUE ===================
  setPaymentModalMode(editing) {
    this.editingPayment = editing || null;
    const title = document.getElementById('supp-pay-title');
    const saveBtn = document.getElementById('supp-pay-save');
    if (title) title.textContent = editing ? 'Edit Payment' : 'Pay Supplier';
    if (saveBtn) saveBtn.textContent = editing ? 'Save Changes' : 'Record Payment';
  }

  openPaymentModal(supplierId) {
    const s = this.suppliers.find((item) => Number(item.id) === Number(supplierId));
    if (!s) return;
    this.setPaymentModalMode(null);

    const idInput = document.getElementById('supp-pay-supplier-id');
    const nameEl = document.getElementById('supp-pay-supplier-name');
    const dueBadge = document.getElementById('supp-pay-due-badge');
    const bankHint = document.getElementById('supp-pay-bank-hint');
    const amountInput = document.getElementById('supp-pay-amount');
    const dateInput = document.getElementById('supp-pay-date');
    const refInput = document.getElementById('supp-pay-reference');

    const info = this.computeSupplierBalance(s);
    const dueAmount = Math.max(0, info.balance);

    if (idInput) idInput.value = s.id;
    if (nameEl) nameEl.textContent = s.name;
    if (dueBadge) dueBadge.textContent = `LKR ${this.formatAmount(dueAmount)}`;
    const dueLabel = document.getElementById('supp-pay-due-label');
    if (dueLabel) dueLabel.textContent = 'Balance we owe';
    document.getElementById('supp-pay-due-row')?.classList.toggle('is-clear', dueAmount <= 0);

    if (bankHint) {
      if (s.bankDetails) {
        bankHint.innerHTML = `<strong>Bank Info:</strong> ${this.escapeHtml(s.bankDetails)}`;
        bankHint.style.display = 'block';
      } else {
        bankHint.style.display = 'none';
      }
    }

    if (amountInput) amountInput.value = dueAmount > 0 ? dueAmount : '';
    if (dateInput) dateInput.value = new Date().toISOString().slice(0, 10);
    if (refInput) refInput.value = '';
    ['supp-pay-cheque-no', 'supp-pay-cheque-date', 'supp-pay-cheque-bank'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });

    const methodSelect = document.getElementById('supp-pay-method');
    if (methodSelect) methodSelect.value = 'bank';
    this.toggleChequeFields();

    window.app?.openModal('supplier-payment-modal');
  }

  fillFullSupplierDue() {
    const idInput = document.getElementById('supp-pay-supplier-id');
    const s = this.suppliers.find((item) => Number(item.id) === Number(idInput?.value));
    if (!s) return;
    const info = this.computeSupplierBalance(s);
    const editingAmount = this.editingPayment ? Money.round(this.editingPayment.amount || 0) : 0;
    const amountInput = document.getElementById('supp-pay-amount');
    if (amountInput) amountInput.value = Math.max(0, Money.add(info.balance, editingAmount));
  }

  toggleChequeFields() {
    const methodSelect = document.getElementById('supp-pay-method');
    const chequeGroup = document.getElementById('supp-pay-cheque-group');
    if (chequeGroup) {
      chequeGroup.style.display = methodSelect?.value === 'cheque' ? 'block' : 'none';
    }
  }

  async savePayment() {
    const idInput = document.getElementById('supp-pay-supplier-id');
    const supplierId = idInput ? Number(idInput.value) : 0;
    if (!supplierId) return;

    const amountInput = document.getElementById('supp-pay-amount');
    const amount = parseFloat(amountInput?.value || '0') || 0;
    if (amount <= 0) {
      alert('Please enter a valid payment amount.');
      amountInput?.focus();
      return;
    }

    const supplierForDue = this.suppliers.find((item) => Number(item.id) === supplierId);
    if (supplierForDue) {
      const editingAmount = this.editingPayment ? Money.round(this.editingPayment.amount || 0) : 0;
      const owed = Math.max(0, Money.add(this.computeSupplierBalance(supplierForDue).balance, editingAmount));
      if (Money.isGreaterThan(amount, owed)) {
        const extra = Money.subtract(amount, owed);
        const ok = confirm(
          `You owe this supplier LKR ${this.formatAmount(owed)}, but this payment is LKR ${this.formatAmount(amount)}.\n\n`
          + `The extra LKR ${this.formatAmount(extra)} will be kept as an advance with this supplier.\n\nSave anyway?`
        );
        if (!ok) {
          amountInput?.focus();
          return;
        }
      }
    }

    const methodSelect = document.getElementById('supp-pay-method');
    const method = methodSelect?.value || 'cash';
    const dateInput = document.getElementById('supp-pay-date');
    const date = dateInput?.value || new Date().toISOString().slice(0, 10);
    const refInput = document.getElementById('supp-pay-reference');
    const reference = (refInput?.value || '').trim();

    let chequeDetails = {};
    if (method === 'cheque') {
      const no = document.getElementById('supp-pay-cheque-no')?.value || '';
      const d = document.getElementById('supp-pay-cheque-date')?.value || '';
      const b = document.getElementById('supp-pay-cheque-bank')?.value || '';
      chequeDetails = { chequeNo: no, chequeDate: d, bank: b };
    }

    if (this.editingPayment) {
      const editingId = this.editingPayment.id;
      await window.app?.withLoading(async () => {
        const res = await window.db.updateSupplierPayment(editingId, { amount, method, chequeDetails, reference, date });
        if (!res || !res.ok) {
          alert((res && res.error) || 'Failed to update payment.');
          return;
        }
        this.setPaymentModalMode(null);
        window.app?.closeModal('supplier-payment-modal');
        await this.render();
        if (this.currentProfileSupplierId) {
          await this.openProfileModal(this.currentProfileSupplierId);
        }
      }, 'Saving changes...', 'Updating supplier balance');
      return;
    }

    await window.app?.withLoading(async () => {
      const res = await window.db.addSupplierPayment({
        supplierId,
        amount,
        method,
        chequeDetails,
        reference,
        date
      });
      if (!res.ok) {
        alert(res.error || 'Failed to save payment.');
        return;
      }
      window.app?.closeModal('supplier-payment-modal');
      await this.render();
      if (this.currentProfileSupplierId === supplierId) {
        await this.openProfileModal(supplierId);
      }
    }, 'Recording payment...', 'Updating supplier balance');
  }

  // =================== SUPPLIER PROFILE & LEDGER ===================
  async openProfileModal(supplierId) {
    const s = this.suppliers.find((item) => Number(item.id) === Number(supplierId));
    if (!s) return;

    this.currentProfileSupplierId = s.id;

    const [purchases, payments] = await Promise.all([
      window.db.getPurchases(s.id),
      window.db.getSupplierPayments(s.id)
    ]);
    this.currentProfilePurchases = purchases || [];
    this.currentProfilePayments = payments || [];

    const avatarEl = document.getElementById('supp-profile-avatar');
    const nameEl = document.getElementById('supp-profile-name');
    const phoneWrap = document.getElementById('supp-profile-phone');
    const phoneText = document.getElementById('supp-profile-phone-text');
    const addrWrap = document.getElementById('supp-profile-address');
    const addrText = document.getElementById('supp-profile-address-text');
    const statusBadge = document.getElementById('supp-profile-status-badge');

    const initials = (s.name || 'SP').slice(0, 2).toUpperCase();
    if (avatarEl) avatarEl.textContent = initials;
    if (nameEl) nameEl.textContent = s.name;

    if (phoneWrap && phoneText) {
      if (s.phone) {
        phoneText.textContent = s.phone;
        phoneWrap.setAttribute('href', `tel:${String(s.phone).replace(/[^\d+]/g, '')}`);
        phoneWrap.style.display = 'inline-flex';
      } else {
        phoneWrap.style.display = 'none';
      }
    }

    if (addrWrap && addrText) {
      const meta = [s.contactPerson, s.address, s.bankDetails].filter(Boolean).join(' - ');
      if (meta) {
        addrText.textContent = meta;
        addrWrap.style.display = 'inline-flex';
      } else {
        addrWrap.style.display = 'none';
      }
    }

    const info = this.computeSupplierBalance(s);
    const isDue = Money.isPositive(info.balance);
    const isAdvance = info.balance < 0;

    if (statusBadge) {
      statusBadge.removeAttribute('style');
      statusBadge.className = 'sp-badge ' + (isDue ? 'is-due' : 'is-clear');
      if (isDue) statusBadge.textContent = 'Payment due';
      else if (isAdvance) statusBadge.textContent = 'Advance paid';
      else statusBadge.textContent = 'All paid';
    }

    // Financial Cards
    const paidEl = document.getElementById('supp-stat-paid-amount');
    const paidCountEl = document.getElementById('supp-stat-paid-count');
    const dueEl = document.getElementById('supp-stat-due-amount');
    const dueSubEl = document.getElementById('supp-stat-due-status');
    const openingEl = document.getElementById('supp-stat-opening-amount');
    const purchasesCountEl = document.getElementById('supp-stat-purchases-count');
    const purchasesTotalEl = document.getElementById('supp-stat-purchases-total');

    if (paidEl) paidEl.textContent = `LKR ${this.formatAmount(info.totalPaid)}`;
    if (paidCountEl) {
      const parts = [];
      if (info.billPaidCount) parts.push(`on ${info.billPaidCount} bill${info.billPaidCount === 1 ? '' : 's'}`);
      if (info.paymentsCount) parts.push(`${info.paymentsCount} payment${info.paymentsCount === 1 ? '' : 's'}`);
      paidCountEl.textContent = parts.length ? parts.join(' + ') : 'Nothing paid yet';
    }
    if (dueEl) dueEl.textContent = `LKR ${this.formatAmount(Math.abs(info.balance))}`;
    if (dueSubEl) {
      if (isDue) dueSubEl.textContent = 'Still to be paid to this supplier';
      else if (isAdvance) dueSubEl.textContent = 'Paid in advance (supplier owes stock)';
      else dueSubEl.textContent = 'Nothing owed - all settled';
    }
    const dueCard = document.getElementById('supp-due-card');
    if (dueCard) {
      dueCard.classList.toggle('is-due', isDue);
      dueCard.classList.toggle('is-clear', !isDue);
      const labelEl = dueCard.querySelector('.sp-balance-label');
      if (labelEl) labelEl.textContent = isAdvance ? 'Advance with supplier' : 'Balance we owe';
    }
    if (openingEl) openingEl.textContent = `LKR ${this.formatAmount(info.opening)}`;
    if (purchasesCountEl) purchasesCountEl.textContent = `${info.purchasesCount} bill${info.purchasesCount === 1 ? '' : 's'}`;
    if (purchasesTotalEl) purchasesTotalEl.textContent = `LKR ${this.formatAmount(info.totalPurchased)}`;

    // Main action: "Pay" when money is owed, otherwise "Record Stock-In".
    const payBtn = document.getElementById('supp-profile-btn-pay');
    const stockBtn = document.getElementById('supp-profile-btn-stock');
    if (payBtn && stockBtn) {
      payBtn.className = isDue ? 'btn-primary' : 'btn-tool';
      stockBtn.className = isDue ? 'btn-tool' : 'btn-primary';
      payBtn.textContent = isDue ? 'Pay Due' : 'Add Payment';
      // Keep the highlighted (primary) button first.
      if (isDue) payBtn.parentNode.insertBefore(payBtn, stockBtn);
      else stockBtn.parentNode.insertBefore(stockBtn, payBtn);
    }

    // Tab counts
    const tabPurchases = document.getElementById('supp-tab-count-purchases');
    const tabPayments = document.getElementById('supp-tab-count-payments');
    if (tabPurchases) tabPurchases.textContent = this.currentProfilePurchases.length;
    if (tabPayments) tabPayments.textContent = this.currentProfilePayments.length;

    this.currentProfileAllocation = this.allocateSupplierDues(s, this.currentProfilePurchases, this.currentProfilePayments);
    this.switchProfileView('purchases');
    this.renderProfilePurchases(this.currentProfilePurchases);
    this.renderProfilePayments(this.currentProfilePayments);

    window.app?.openModal('supplier-profile-modal');
  }

  switchProfileView(view) {
    const btnPurchases = document.getElementById('btn-supp-view-purchases');
    const btnPayments = document.getElementById('btn-supp-view-payments');
    const secPurchases = document.getElementById('supp-purchases-section');
    const secPayments = document.getElementById('supp-payments-section');

    if (view === 'purchases') {
      btnPurchases?.classList.add('active');
      btnPayments?.classList.remove('active');
      secPurchases?.classList.remove('hidden');
      secPayments?.classList.add('hidden');
    } else {
      btnPayments?.classList.add('active');
      btnPurchases?.classList.remove('active');
      secPayments?.classList.remove('hidden');
      secPurchases?.classList.add('hidden');
    }
  }

  renderProfilePurchases(purchases) {
    const tbody = document.getElementById('supp-purchases-tbody');
    const emptyState = document.getElementById('supp-purchases-empty');
    if (!tbody) return;

    if (!purchases.length) {
      tbody.innerHTML = '';
      if (emptyState) emptyState.classList.remove('hidden');
      return;
    }
    if (emptyState) emptyState.classList.add('hidden');

    tbody.innerHTML = purchases.map((p) => {
      const items = p.items || [];
      const itemsSummary = items.map((i) => `${i.name} \u00d7 ${i.qty}`).join(', ') || 'Stock inward';
      const alloc = this.currentProfileAllocation?.bills.get(p.id);
      const remaining = alloc ? alloc.remaining : Money.clampZero(p.balanceAmount);
      const isDue = Money.isPositive(remaining);
      const paidSoFar = Money.subtract(p.totalAmount || 0, remaining);
      const ref = p.invoiceNumber ? `Bill #${p.invoiceNumber}` : `Purchase #${p.id}`;

      return `
        <div class="sp-row sp-row-clickable" role="button" tabindex="0" title="View purchase details" onclick="suppliersPage.openPurchaseView(${p.id})" onkeydown="if(event.key==='Enter'){suppliersPage.openPurchaseView(${p.id})}">
          <div class="sp-row-top">
            <div class="sp-row-title">
              <strong>${this.escapeHtml(ref)}</strong>
              <span>${this.escapeHtml(p.date || '')}</span>
            </div>
            <div class="sp-row-amount">LKR ${this.formatAmount(p.totalAmount)}</div>
          </div>
          <div class="sp-row-items">${this.escapeHtml(itemsSummary)}</div>
          <div class="sp-row-bottom">
            <span class="sp-row-muted">Paid LKR ${this.formatAmount(Math.max(0, paidSoFar))}</span>
            <div class="sp-row-end">
              ${isDue
                ? `<span class="sp-pill is-due">Due LKR ${this.formatAmount(remaining)}</span>`
                : '<span class="sp-pill is-clear">Paid \u2713</span>'}
              <button type="button" class="sp-row-edit" onclick="event.stopPropagation(); suppliersPage.openEditPurchase(${p.id})" title="Edit purchase" aria-label="Edit purchase">
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
              </button>
              <button type="button" class="sp-row-delete" onclick="event.stopPropagation(); suppliersPage.deletePurchaseRecord(${p.id})" title="Delete purchase" aria-label="Delete purchase">
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>
              </button>
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  renderProfilePayments(payments) {
    const tbody = document.getElementById('supp-payments-tbody');
    const emptyState = document.getElementById('supp-payments-empty');
    if (!tbody) return;

    if (!payments.length) {
      tbody.innerHTML = '';
      if (emptyState) emptyState.classList.remove('hidden');
      return;
    }
    if (emptyState) emptyState.classList.add('hidden');

    tbody.innerHTML = payments.map((pay) => {
      const methodLabel = ({ cash: 'Cash', bank: 'Bank Transfer', cheque: 'Cheque' })[pay.method] || pay.method;
      const details = [
        pay.reference,
        pay.chequeNo ? `Cheque ${pay.chequeNo}${pay.bank ? ` (${pay.bank})` : ''}` : ''
      ].filter(Boolean).join(' \u2022 ');
      return `
        <div class="sp-row sp-row-clickable" role="button" tabindex="0" title="View payment details" onclick="suppliersPage.openPaymentView(${pay.id})" onkeydown="if(event.key==='Enter'){suppliersPage.openPaymentView(${pay.id})}">
          <div class="sp-row-top">
            <div class="sp-row-title">
              <strong>${this.escapeHtml(pay.date || '')}</strong>
              <span class="sp-pill">${this.escapeHtml(methodLabel)}</span>
            </div>
            <div class="sp-row-amount is-paid">LKR ${this.formatAmount(pay.amount)}</div>
          </div>
          <div class="sp-row-bottom">
            <span class="sp-row-muted">${this.escapeHtml(details || 'No reference')}</span>
            <div class="sp-row-end">
              <button type="button" class="sp-row-edit" onclick="event.stopPropagation(); suppliersPage.openEditPayment(${pay.id})" title="Edit payment" aria-label="Edit payment">
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
              </button>
              <button type="button" class="sp-row-delete" onclick="event.stopPropagation(); suppliersPage.deletePaymentRecord(${pay.id})" title="Delete payment" aria-label="Delete payment">
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>
              </button>
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  async openPurchaseView(purchaseId) {
    const p = await window.db.getPurchaseById(purchaseId);
    if (!p) {
      alert('This purchase could not be found. It may have been deleted.');
      return;
    }
    const set = (id, text) => {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    };
    const methodLabels = { cash: 'Cash', bank: 'Bank Transfer', cheque: 'Cheque', credit: 'Credit', partially_paid: 'Partly paid' };

    set('pv-title', p.invoiceNumber ? `Bill #${p.invoiceNumber}` : `Purchase #${p.id}`);
    set('pv-subtitle', [p.date, p.supplierName].filter(Boolean).join(' \u2022 '));

    const itemsEl = document.getElementById('pv-items');
    if (itemsEl) {
      const items = p.items || [];
      itemsEl.innerHTML = items.length ? items.map((i, index) => {
        const qty = Number(i.qty) || 0;
        const cost = Number(i.cost || i.price) || 0;
        const line = i.total !== undefined ? i.total : Money.multiply(cost, qty);
        return `
          <div class="pv-item">
            <span class="pv-item-no">${index + 1}</span>
            <div class="pv-item-main">
              <strong>${this.escapeHtml(i.name || '-')}</strong>
              <span>${qty} \u00d7 LKR ${this.formatAmount(cost)}</span>
            </div>
            <div class="pv-item-total">LKR ${this.formatAmount(line)}</div>
          </div>
        `;
      }).join('') : '<div class="pv-empty">No items on this bill.</div>';
    }
    const totalQty = (p.items || []).reduce((sum, i) => Money.add(sum, Number(i.qty) || 0), 0);
    const itemCount = (p.items || []).length;
    set('pv-items-count', itemCount
      ? `${itemCount} item${itemCount === 1 ? '' : 's'} \u2022 ${this.formatAmount(totalQty)} qty`
      : '');

    // Work out what is really left on this bill after later supplier payments.
    let remaining = Money.clampZero(p.balanceAmount);
    let coveredLater = 0;
    const supplier = this.suppliers.find((x) => Number(x.id) === Number(p.supplierId));
    if (supplier) {
      const [allPurchases, allPayments] = await Promise.all([
        window.db.getPurchases(p.supplierId),
        window.db.getSupplierPayments(p.supplierId)
      ]);
      const alloc = this.allocateSupplierDues(supplier, allPurchases, allPayments).bills.get(p.id);
      if (alloc) {
        remaining = alloc.remaining;
        coveredLater = alloc.coveredLater;
      }
    }

    set('pv-total', `LKR ${this.formatAmount(p.totalAmount)}`);
    set('pv-paid', `LKR ${this.formatAmount(p.paidAmount)}`);
    set('pv-method', Money.isPositive(p.paidAmount) ? (methodLabels[p.paymentMethod] || p.paymentMethod || '-') : 'Not paid yet');
    const laterWrap = document.getElementById('pv-later-wrap');
    if (laterWrap) laterWrap.style.display = Money.isPositive(coveredLater) ? '' : 'none';
    set('pv-later', `LKR ${this.formatAmount(coveredLater)}`);
    set('pv-due', `LKR ${this.formatAmount(remaining)}`);
    document.getElementById('pv-due-row')?.classList.toggle('is-clear', !Money.isPositive(remaining));
    set('pv-stock', p.autoUpdateStock === false ? 'No' : 'Yes');

    const notesWrap = document.getElementById('pv-notes-wrap');
    if (notesWrap) notesWrap.style.display = p.notes ? '' : 'none';
    set('pv-notes', p.notes || '');

    const editBtn = document.getElementById('pv-edit-btn');
    if (editBtn) {
      editBtn.onclick = () => {
        window.app?.closeModal('purchase-view-modal');
        this.openEditPurchase(p.id);
      };
    }

    window.app?.openModal('purchase-view-modal');
  }

  async openEditPurchase(purchaseId) {
    const p = await window.db.getPurchaseById(purchaseId);
    if (!p) {
      alert('This purchase could not be found. It may have been deleted.');
      return;
    }

    // Reuse the Stock-In form, then fill it with this bill.
    this.openPurchaseModal(p.supplierId);
    this.setPurchaseModalMode(p);

    const setVal = (id, value) => {
      const el = document.getElementById(id);
      if (el) el.value = value;
    };
    setVal('purchase-date', p.date || '');
    setVal('purchase-invoice-no', p.invoiceNumber || '');
    setVal('purchase-paid-amount', Money.isPositive(p.paidAmount) ? p.paidAmount : '');
    if (['cash', 'bank', 'cheque'].includes(p.paymentMethod)) setVal('purchase-payment-method', p.paymentMethod);
    setVal('purchase-notes', p.notes || '');
    const autoStock = document.getElementById('purchase-auto-stock');
    if (autoStock) autoStock.checked = p.autoUpdateStock !== false;

    const itemsContainer = document.getElementById('purchase-items-list');
    if (itemsContainer) itemsContainer.innerHTML = '';
    this.purchaseRowCounter = 0;
    const items = (p.items && p.items.length) ? p.items : [{}];
    items.forEach((i) => this.addPurchaseItemRow({ name: i.name, qty: i.qty, cost: i.cost || i.price || '' }));
    document.querySelector('#purchase-modal .pm-body')?.scrollTo(0, 0);
    this.updatePurchaseTotals();
  }

  async openPaymentView(paymentId) {
    const pay = await window.db.getSupplierPaymentById(paymentId);
    if (!pay) {
      alert('This payment could not be found. It may have been deleted.');
      return;
    }
    const set = (id, text) => {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    };
    const methodLabel = ({ cash: 'Cash', bank: 'Bank Transfer', cheque: 'Cheque' })[pay.method] || pay.method || '-';

    set('payv-subtitle', pay.supplierName || '');
    set('payv-amount', `LKR ${this.formatAmount(pay.amount)}`);
    set('payv-date', pay.date || '-');
    set('payv-method', methodLabel);

    const isCheque = pay.method === 'cheque';
    const chequeWrap = document.getElementById('payv-cheque-wrap');
    if (chequeWrap) chequeWrap.style.display = isCheque ? '' : 'none';
    set('payv-cheque-no', pay.chequeNo || '-');
    set('payv-cheque-date', pay.chequeDate || '-');
    set('payv-cheque-bank', pay.bank || '-');

    const balanceWrap = document.getElementById('payv-balance-wrap');
    if (balanceWrap) balanceWrap.style.display = pay.afterBalance !== undefined ? '' : 'none';
    if (pay.afterBalance !== undefined) {
      set('payv-balance', pay.afterBalance < 0
        ? `LKR ${this.formatAmount(Math.abs(pay.afterBalance))} advance`
        : `LKR ${this.formatAmount(pay.afterBalance)}`);
    }

    const refWrap = document.getElementById('payv-ref-wrap');
    if (refWrap) refWrap.style.display = pay.reference ? '' : 'none';
    set('payv-ref', pay.reference || '');

    const editBtn = document.getElementById('payv-edit-btn');
    if (editBtn) {
      editBtn.onclick = () => {
        window.app?.closeModal('payment-view-modal');
        this.openEditPayment(pay.id);
      };
    }

    window.app?.openModal('payment-view-modal');
  }

  async openEditPayment(paymentId) {
    const pay = await window.db.getSupplierPaymentById(paymentId);
    if (!pay) {
      alert('This payment could not be found. It may have been deleted.');
      return;
    }

    // Reuse the payment form, then fill it with this payment.
    this.openPaymentModal(pay.supplierId);
    this.setPaymentModalMode(pay);

    const setVal = (id, value) => {
      const el = document.getElementById(id);
      if (el) el.value = value;
    };
    setVal('supp-pay-amount', pay.amount);
    setVal('supp-pay-date', pay.date || '');
    setVal('supp-pay-reference', pay.reference || '');
    if (['cash', 'bank', 'cheque'].includes(pay.method)) setVal('supp-pay-method', pay.method);
    setVal('supp-pay-cheque-no', pay.chequeNo || '');
    setVal('supp-pay-cheque-date', pay.chequeDate || '');
    setVal('supp-pay-cheque-bank', pay.bank || '');
    this.toggleChequeFields();

    // Show what was owed before this payment, so "Pay full due" makes sense.
    const s = this.suppliers.find((item) => Number(item.id) === Number(pay.supplierId));
    if (s) {
      const before = Math.max(0, Money.add(this.computeSupplierBalance(s).balance, pay.amount || 0));
      const dueLabel = document.getElementById('supp-pay-due-label');
      const dueBadge = document.getElementById('supp-pay-due-badge');
      if (dueLabel) dueLabel.textContent = 'Owed before this payment';
      if (dueBadge) dueBadge.textContent = `LKR ${this.formatAmount(before)}`;
      document.getElementById('supp-pay-due-row')?.classList.toggle('is-clear', before <= 0);
    }
  }

  payCurrentProfileSupplier() {
    if (!this.currentProfileSupplierId) return;
    this.openPaymentModal(this.currentProfileSupplierId);
  }

  newPurchaseForCurrentProfile() {
    if (!this.currentProfileSupplierId) return;
    this.openPurchaseModal(this.currentProfileSupplierId);
  }

  editCurrentProfileSupplier() {
    if (!this.currentProfileSupplierId) return;
    this.openSupplierModal(this.currentProfileSupplierId);
  }

  async deletePurchaseRecord(purchaseId) {
    if (!confirm('Are you sure you want to delete this purchase bill? Stock adjustments will be reverted.')) return;
    await window.app?.withLoading(async () => {
      await window.db.deletePurchase(purchaseId);
      await this.render();
      if (this.currentProfileSupplierId) {
        await this.openProfileModal(this.currentProfileSupplierId);
      }
    }, 'Deleting purchase...', 'Reverting stock');
  }

  async deletePaymentRecord(paymentId) {
    if (!confirm('Are you sure you want to delete this payment record? The supplier balance will be restored.')) return;
    await window.app?.withLoading(async () => {
      await window.db.deleteSupplierPayment(paymentId);
      await this.render();
      if (this.currentProfileSupplierId) {
        await this.openProfileModal(this.currentProfileSupplierId);
      }
    }, 'Deleting payment...', 'Restoring balance');
  }
}

window.suppliersPage = new SuppliersPage();

