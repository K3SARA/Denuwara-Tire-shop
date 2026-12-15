/**
 * Drafts: unsaved work survives a reload or a closed browser.
 *
 * Each form below is captured to localStorage while you work on it (debounced,
 * and flushed immediately when the page is hidden or closed). When the form is
 * saved or cancelled its draft is removed. After the next login, any draft left
 * behind is restored: the form is reopened (for the same record when editing)
 * and the unsaved values are put back.
 *
 * Restoring an edit draft always reopens the edit of the same record, so it can
 * never be saved as a duplicate. If that record no longer exists the draft is
 * dropped.
 */
class DraftManager {
  constructor() {
    this.prefix = 'lynkbay_draft:';
    this.maxAgeMs = 14 * 24 * 60 * 60 * 1000;
    this.forms = [];
    this.timers = new Map();
    this.restoring = false;
    this.restored = false;
    this.bound = false;
    // How each popup looked when it was opened; no draft is kept until something changes.
    this.baselines = new Map();
  }

  // ---------- storage ----------
  storageKey(key) {
    return this.prefix + key;
  }

  write(key, data) {
    const payload = { savedAt: Date.now(), data };
    try {
      localStorage.setItem(this.storageKey(key), JSON.stringify(payload));
    } catch (err) {
      // Storage full (usually photos). Keep the draft without photos.
      try {
        localStorage.setItem(this.storageKey(key), JSON.stringify({ ...payload, data: this.stripImages(data), imagesDropped: true }));
      } catch (err2) {
        console.warn('Draft could not be saved:', err2);
      }
    }
  }

  read(key) {
    try {
      const raw = JSON.parse(localStorage.getItem(this.storageKey(key)) || 'null');
      if (!raw || !raw.data) return null;
      if (Date.now() - Number(raw.savedAt || 0) > this.maxAgeMs) {
        localStorage.removeItem(this.storageKey(key));
        return null;
      }
      return raw.data;
    } catch (err) {
      localStorage.removeItem(this.storageKey(key));
      return null;
    }
  }

  clear(key) {
    // Until drafts have been restored (after login), nothing may remove them:
    // start-up code resetting forms must not wipe unsaved work from before the reload.
    if (!this.restored) return;
    const timer = this.timers.get(key);
    if (timer) clearTimeout(timer);
    this.timers.delete(key);
    localStorage.removeItem(this.storageKey(key));
  }

  has(key) {
    return localStorage.getItem(this.storageKey(key)) !== null;
  }

  stripImages(value) {
    if (Array.isArray(value)) return value.map((v) => this.stripImages(v));
    if (value && typeof value === 'object') {
      const out = {};
      Object.keys(value).forEach((k) => {
        const v = value[k];
        out[k] = (typeof v === 'string' && v.startsWith('data:image')) ? '' : this.stripImages(v);
      });
      return out;
    }
    return value;
  }

  // ---------- field helpers ----------
  getFields(ids) {
    const values = {};
    ids.forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      values[id] = el.type === 'checkbox' ? el.checked : el.value;
    });
    return values;
  }

  setFields(values) {
    Object.keys(values || {}).forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (el.type === 'checkbox') el.checked = Boolean(values[id]);
      else el.value = values[id] ?? '';
    });
  }

  hasText(values, ids) {
    return ids.some((id) => String(values[id] ?? '').trim() !== '');
  }

  isModalOpen(modalId) {
    return Boolean(document.getElementById(modalId)?.classList.contains('active'));
  }

  // ---------- registration & saving ----------
  /**
   * form = {
   *   key, label,
   *   modalId?            // for popup forms
   *   owns(target)        // does this element belong to the form?
   *   capture()           // -> data, or null when there is nothing worth keeping
   *   restore(data)       // async, -> true when restored
   *   discard()           // throw the restored draft away
   * }
   */
  register(form) {
    this.forms.push(form);
  }

  formFor(target) {
    return this.forms.find((f) => {
      try {
        return f.owns(target);
      } catch (err) {
        return false;
      }
    });
  }

  schedule(key, delay = 400) {
    if (this.restoring || !this.restored) return;
    const existing = this.timers.get(key);
    if (existing) clearTimeout(existing);
    this.timers.set(key, setTimeout(() => this.saveNow(key), delay));
  }

  saveNow(key) {
    this.timers.delete(key);
    if (this.restoring || !this.restored) return;
    const form = this.forms.find((f) => f.key === key);
    if (!form) return;
    if (form.modalId && !this.isModalOpen(form.modalId)) return;
    let data = null;
    try {
      data = form.capture();
    } catch (err) {
      console.warn(`Draft capture failed for ${key}:`, err);
      return;
    }
    const unchanged = data && form.modalId && this.baselines.has(key) && this.baselines.get(key) === JSON.stringify(data);
    if (data && !unchanged) this.write(key, data);
    else this.clear(key);
  }

  flushAll() {
    [...this.timers.keys()].forEach((key) => this.saveNow(key));
  }

  /** Called by app.closeModal: a closed form (saved or cancelled) has no draft. */
  onModalClosed(modalId) {
    this.forms.filter((f) => f.modalId === modalId).forEach((f) => {
      this.clear(f.key);
      this.baselines.delete(f.key);
    });
  }

  /** Called by app.openModal: remember how the form looked once it has been filled in. */
  onModalOpened(modalId) {
    this.forms.filter((f) => f.modalId === modalId).forEach((f) => {
      this.baselines.delete(f.key);
      if (this.restoring) return; // a restored draft always counts as changed
      setTimeout(() => {
        if (!this.isModalOpen(modalId) || this.restoring) return;
        try {
          this.baselines.set(f.key, JSON.stringify(f.capture()));
        } catch (err) { /* ignore */ }
      }, 0);
    });
  }

  /** Is there unsaved work in this popup? (used before closing it by tapping outside) */
  modalHasDraft(modalId) {
    const forms = this.forms.filter((f) => f.modalId === modalId);
    if (!forms.length) return false;
    forms.forEach((f) => { if (this.timers.has(f.key)) this.saveNow(f.key); });
    return forms.some((f) => this.has(f.key));
  }

  /** Call from code that changes a form without a user event (e.g. a photo finished loading). */
  touch(key) {
    this.schedule(key);
  }

  bind() {
    if (this.bound) return;
    this.bound = true;
    const onEvent = (event) => {
      const form = this.formFor(event.target);
      if (form) this.schedule(form.key);
    };
    ['input', 'change', 'click', 'drop', 'touchend'].forEach((type) => {
      document.addEventListener(type, onEvent, true);
    });
    // Save immediately when the app is hidden, reloaded or closed.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.flushAll();
    });
    window.addEventListener('pagehide', () => this.flushAll());
    window.addEventListener('beforeunload', () => this.flushAll());
  }

  // ---------- restoring ----------
  async restoreAll() {
    if (this.restored) return;
    this.restored = true;
    const restoredForms = [];
    this.restoring = true;
    try {
      // Page forms first, then at most one popup (the most recent).
      for (const form of this.forms.filter((f) => !f.modalId)) {
        if (await this.restoreOne(form)) restoredForms.push(form);
      }
      const modalDrafts = this.forms
        .filter((f) => f.modalId)
        .map((f) => ({ form: f, savedAt: this.savedAt(f.key) }))
        .filter((x) => x.savedAt)
        .sort((a, b) => b.savedAt - a.savedAt);
      if (modalDrafts.length) {
        const [latest, ...older] = modalDrafts;
        if (await this.restoreOne(latest.form)) restoredForms.push(latest.form);
        // Only one popup can be open at a time; older popup drafts are stale.
        older.forEach(({ form }) => this.clear(form.key));
      }
    } finally {
      this.restoring = false;
    }
    if (restoredForms.length) this.showRestoredNotice(restoredForms);
  }

  savedAt(key) {
    try {
      const raw = JSON.parse(localStorage.getItem(this.storageKey(key)) || 'null');
      return raw ? Number(raw.savedAt) || 0 : 0;
    } catch (err) {
      return 0;
    }
  }

  async restoreOne(form) {
    const data = this.read(form.key);
    if (!data) return false;
    try {
      const ok = await form.restore(data);
      if (!ok) this.clear(form.key);
      return Boolean(ok);
    } catch (err) {
      console.warn(`Draft restore failed for ${form.key}:`, err);
      this.clear(form.key);
      return false;
    }
  }

  showRestoredNotice(forms) {
    document.getElementById('draft-restored-notice')?.remove();
    const names = forms.map((f) => f.label).join(', ');
    const notice = document.createElement('div');
    notice.id = 'draft-restored-notice';
    notice.className = 'draft-notice';
    notice.setAttribute('role', 'status');
    notice.innerHTML = `
      <div class="draft-notice-text"><strong>Unsaved work restored</strong><span></span></div>
      <button type="button" class="draft-notice-discard">Discard</button>
      <button type="button" class="draft-notice-close" aria-label="Dismiss">&times;</button>
    `;
    notice.querySelector('.draft-notice-text span').textContent = names;
    const hide = () => notice.remove();
    notice.querySelector('.draft-notice-close').addEventListener('click', hide);
    notice.querySelector('.draft-notice-discard').addEventListener('click', () => {
      if (!confirm('Discard the restored unsaved work?')) return;
      forms.forEach((f) => {
        this.clear(f.key);
        try { f.discard(); } catch (err) { /* ignore */ }
      });
      hide();
    });
    document.body.appendChild(notice);
    setTimeout(hide, 12000);
  }
}

window.drafts = new DraftManager();

// =====================================================================
// Form registrations
// =====================================================================
(() => {
  const d = window.drafts;
  const inModal = (modalId) => (target) => Boolean(target?.closest && target.closest(`#${modalId}`)) && d.isModalOpen(modalId);
  const idIn = (ids) => (target) => Boolean(target && ids.includes(target.id));

  // ---------------- Billing (new bill or editing a bill) ----------------
  const BILL_FIELDS = [
    'customer-name', 'customer-phone', 'customer-address', 'customer-opening-balance',
    'payment-method', 'received-amount', 'cheque-amount', 'cheque-date', 'cheque-number', 'cheque-bank',
    'bank-deposit-date', 'bank-name-input', 'save-as-advance-check'
  ];
  d.register({
    key: 'billing',
    label: 'Bill',
    owns: (target) => Boolean(target?.closest && target.closest('#billing-page')),
    capture() {
      const b = window.billing;
      if (!b) return null;
      const fields = d.getFields(BILL_FIELDS);
      const hasItems = (b.items || []).some((i) => String(i.name || '').trim() || Number(i.price) > 0);
      const hasCustomer = ['customer-name', 'customer-phone', 'customer-address'].some((id) => {
        const v = String(fields[id] || '').trim();
        return v && v !== 'Walk-in Customer';
      });
      if (!b.editBillId && !hasItems && !hasCustomer) return null;
      return {
        editBillId: b.editBillId || null,
        step: b.currentStep || 1,
        fields,
        items: (b.items || []).map((i) => ({ ...i })),
        splitEnabled: Boolean(b.splitPaymentsEnabled),
        payments: (b.payments || []).map((p) => ({ ...p })),
        chequeImage: b.currentChequeImage || '',
        bankReceipt: b.currentBankReceipt || ''
      };
    },
    async restore(data) {
      const b = window.billing;
      if (!b) return false;
      // A different bill was already opened for editing (e.g. from a receipt link): keep that.
      if (b.editBillId && String(b.editBillId) !== String(data.editBillId)) return false;
      if (data.editBillId) {
        const bill = await window.db.getBillById(data.editBillId);
        if (!bill || (bill.billStatus || 'active') !== 'active') return false;
        await b.setEditMode(bill);
      }
      d.setFields(data.fields);
      if (data.splitEnabled && data.payments?.length) b.enableSplitPayments(data.payments);
      else b.disableSplitPayments();
      d.setFields(data.fields); // split toggling can reset single-payment fields
      b.items = (data.items && data.items.length) ? data.items.map((i) => ({ ...i })) : [];
      if (!b.items.length) b.addItem();
      else b.renderItems();
      b.setChequeImage(data.chequeImage || '');
      b.setBankReceiptImage(data.bankReceipt || '');
      b.toggleChequeDetails();
      b.updatePaymentSummary();
      b.renderOutstandingHint(document.getElementById('customer-name')?.value || '');
      b.currentStep = Number(data.step) || 1;
      b.renderCurrentStep();
      if (window.app?.currentPage !== 'billing') await window.app.navigate('billing');
      return true;
    },
    discard() {
      const b = window.billing;
      if (!b) return;
      if (b.editBillId) b.cancelEditMode();
      else b.resetForm();
    }
  });

  // ---------------- Record Stock-In / Edit Purchase ----------------
  const PURCHASE_FIELDS = ['purchase-date', 'purchase-invoice-no', 'purchase-paid-amount', 'purchase-payment-method', 'purchase-notes', 'purchase-auto-stock'];
  d.register({
    key: 'purchase',
    label: 'Stock-In',
    modalId: 'purchase-modal',
    owns: inModal('purchase-modal'),
    capture() {
      const sp = window.suppliersPage;
      const rows = [...document.querySelectorAll('#purchase-items-list .purchase-item-row')].map((row) => ({
        name: row.querySelector('.pur-item-name')?.value || '',
        qty: row.querySelector('.pur-item-qty')?.value || '',
        cost: row.querySelector('.pur-item-cost')?.value || ''
      }));
      return {
        editingPurchaseId: sp?.editingPurchaseId || null,
        supplierId: document.getElementById('purchase-supplier-select')?.value || '',
        fields: d.getFields(PURCHASE_FIELDS),
        rows
      };
    },
    async restore(data) {
      const sp = window.suppliersPage;
      if (!sp) return false;
      await sp.render();
      if (data.editingPurchaseId) {
        if (!(await window.db.getPurchaseById(data.editingPurchaseId))) return false;
        await sp.openEditPurchase(data.editingPurchaseId);
      } else {
        sp.openPurchaseModal(data.supplierId || null);
        const select = document.getElementById('purchase-supplier-select');
        if (select && data.supplierId) select.value = data.supplierId;
      }
      d.setFields(data.fields);
      const list = document.getElementById('purchase-items-list');
      if (list) list.innerHTML = '';
      sp.purchaseRowCounter = 0;
      const rows = data.rows && data.rows.length ? data.rows : [{}];
      rows.forEach((r) => sp.addPurchaseItemRow({ name: r.name || '', qty: r.qty || '', cost: r.cost || '' }));
      sp.updatePurchaseTotals();
      return true;
    },
    discard() {
      window.app?.closeModal('purchase-modal');
    }
  });

  // ---------------- Pay Supplier / Edit Payment ----------------
  const PAY_FIELDS = ['supp-pay-amount', 'supp-pay-method', 'supp-pay-date', 'supp-pay-reference', 'supp-pay-cheque-no', 'supp-pay-cheque-date', 'supp-pay-cheque-bank'];
  d.register({
    key: 'supplier-payment',
    label: 'Supplier payment',
    modalId: 'supplier-payment-modal',
    owns: inModal('supplier-payment-modal'),
    capture() {
      return {
        editingPaymentId: window.suppliersPage?.editingPayment?.id || null,
        supplierId: document.getElementById('supp-pay-supplier-id')?.value || '',
        fields: d.getFields(PAY_FIELDS)
      };
    },
    async restore(data) {
      const sp = window.suppliersPage;
      if (!sp) return false;
      await sp.render();
      if (data.editingPaymentId) {
        if (!(await window.db.getSupplierPaymentById(data.editingPaymentId))) return false;
        await sp.openEditPayment(data.editingPaymentId);
      } else {
        if (!sp.suppliers.some((s) => String(s.id) === String(data.supplierId))) return false;
        sp.openPaymentModal(Number(data.supplierId));
      }
      if (!d.isModalOpen('supplier-payment-modal')) return false;
      d.setFields(data.fields);
      sp.toggleChequeFields();
      return true;
    },
    discard() {
      window.app?.closeModal('supplier-payment-modal');
    }
  });

  // ---------------- Add / Edit Supplier ----------------
  const SUPPLIER_FIELDS = ['supplier-modal-name', 'supplier-modal-phone', 'supplier-modal-contact', 'supplier-modal-address', 'supplier-modal-bank', 'supplier-modal-opening'];
  d.register({
    key: 'supplier',
    label: 'Supplier details',
    modalId: 'supplier-modal',
    owns: inModal('supplier-modal'),
    capture() {
      const fields = d.getFields(SUPPLIER_FIELDS);
      const id = document.getElementById('supplier-modal-id')?.value || '';
      if (!id && !d.hasText(fields, SUPPLIER_FIELDS)) return null;
      return { supplierId: id, fields };
    },
    async restore(data) {
      const sp = window.suppliersPage;
      if (!sp) return false;
      await sp.render();
      sp.openSupplierModal(data.supplierId ? Number(data.supplierId) : null);
      if (!d.isModalOpen('supplier-modal')) return false;
      d.setFields(data.fields);
      return true;
    },
    discard() {
      window.app?.closeModal('supplier-modal');
    }
  });

  // ---------------- Add / Edit Customer ----------------
  const CUSTOMER_FIELDS = ['edit-customer-name', 'edit-customer-phone', 'edit-customer-address', 'edit-customer-opening-balance'];
  d.register({
    key: 'customer',
    label: 'Customer details',
    modalId: 'customer-edit-modal',
    owns: inModal('customer-edit-modal'),
    capture() {
      const cp = window.customersPage;
      const fields = d.getFields(CUSTOMER_FIELDS);
      const id = cp?.selectedCustomerId ?? null;
      if (id === null && !d.hasText(fields, CUSTOMER_FIELDS)) return null;
      return { customerId: id, fields };
    },
    async restore(data) {
      const cp = window.customersPage;
      if (!cp) return false;
      await cp.render();
      if (data.customerId !== null && data.customerId !== undefined) cp.openEditModal(data.customerId);
      else cp.openAddModal();
      if (!d.isModalOpen('customer-edit-modal')) return false;
      d.setFields(data.fields);
      return true;
    },
    discard() {
      window.customersPage?.closeEditModal();
    }
  });

  // ---------------- Add / Edit Product ----------------
  const PRODUCT_FIELDS = ['inv-modal-name', 'inv-modal-stock', 'inv-modal-billing-price', 'inv-modal-invoice-price', 'inv-modal-reorder', 'inv-modal-change-reason'];
  d.register({
    key: 'product',
    label: 'Product details',
    modalId: 'inventory-product-modal',
    owns: inModal('inventory-product-modal'),
    capture() {
      const inv = window.inventory;
      const fields = d.getFields(PRODUCT_FIELDS);
      const id = inv?.editingProductId || null;
      const meaningful = PRODUCT_FIELDS.filter((f) => f !== 'inv-modal-reorder');
      if (!id && !d.hasText(fields, meaningful)) return null;
      return { productId: id, fields };
    },
    async restore(data) {
      const inv = window.inventory;
      if (!inv) return false;
      await inv.render();
      if (data.productId) inv.openEditModal(data.productId);
      else inv.openAddModal();
      if (!d.isModalOpen('inventory-product-modal')) return false;
      d.setFields(data.fields);
      return true;
    },
    discard() {
      window.inventory?.closeProductModal();
    }
  });

  // ---------------- Edit Collection ----------------
  const COLLECTION_FIELDS = ['edit-collection-amount', 'edit-collection-method', 'edit-collection-date', 'edit-collection-cheque-date', 'edit-collection-cheque-number', 'edit-collection-cheque-bank', 'edit-collection-bank-date', 'edit-collection-bank-name'];
  d.register({
    key: 'collection-edit',
    label: 'Collection edit',
    modalId: 'collection-edit-modal',
    owns: inModal('collection-edit-modal'),
    capture() {
      const cp = window.collectionPage;
      if (!cp?.editingLog) return null;
      return {
        logId: cp.editingLog.id,
        fields: d.getFields(COLLECTION_FIELDS),
        chequeImage: cp.editChequeImage || '',
        bankReceipt: cp.editBankReceipt || ''
      };
    },
    async restore(data) {
      const cp = window.collectionPage;
      if (!cp) return false;
      await cp.render();
      cp.openEditModal(data.logId);
      if (!d.isModalOpen('collection-edit-modal')) return false;
      d.setFields(data.fields);
      cp.editChequeImage = data.chequeImage || cp.editChequeImage;
      cp.editBankReceipt = data.bankReceipt || cp.editBankReceipt;
      cp.updateEditChequePreview();
      cp.updateEditBankReceiptPreview();
      cp.toggleEditMethodDetails(document.getElementById('edit-collection-method')?.value || 'cash');
      return true;
    },
    discard() {
      window.collectionPage?.closeEditModal();
    }
  });

  // ---------------- Expenses form ----------------
  const EXPENSE_FIELDS = ['expense-edit-id', 'expense-name', 'expense-amount', 'expense-category', 'expense-date', 'expense-note'];
  d.register({
    key: 'expense',
    label: 'Expense',
    owns: idIn(EXPENSE_FIELDS.concat(['btn-cancel-expense-edit'])),
    capture() {
      const fields = d.getFields(EXPENSE_FIELDS);
      if (!fields['expense-edit-id'] && !d.hasText(fields, ['expense-name', 'expense-amount', 'expense-note'])) return null;
      return { fields };
    },
    async restore(data) {
      if (data.fields?.['expense-edit-id']) {
        const exists = (await window.db.getExpenses()).some((e) => String(e.id) === String(data.fields['expense-edit-id']));
        if (!exists) return false;
        const addBtn = document.getElementById('btn-add-expense');
        if (addBtn) addBtn.textContent = 'Save Expense';
        document.getElementById('btn-cancel-expense-edit')?.classList.remove('hidden');
      }
      d.setFields(data.fields);
      return true;
    },
    discard() {
      window.expensesPage?.clearForm();
    }
  });

  // ---------------- Settings: shop & receipt details ----------------
  const SETTINGS_FIELDS = ['settings-biz-name', 'settings-prop-name', 'settings-biz-address', 'settings-biz-phone', 'settings-biz-reg'];
  d.register({
    key: 'settings',
    label: 'Shop details',
    owns: idIn(SETTINGS_FIELDS),
    capture() {
      let saved = {};
      try {
        saved = JSON.parse(localStorage.getItem('denuwara_shop_profile') || '{}');
      } catch (err) {
        saved = {};
      }
      const fields = d.getFields(SETTINGS_FIELDS);
      const savedMap = {
        'settings-biz-name': saved.businessName,
        'settings-prop-name': saved.proprietorName,
        'settings-biz-address': saved.businessAddress,
        'settings-biz-phone': saved.businessPhone,
        'settings-biz-reg': saved.businessRegNo
      };
      const changed = SETTINGS_FIELDS.some((id) => String(fields[id] ?? '').trim() !== String(savedMap[id] ?? '').trim());
      return changed ? { fields } : null;
    },
    async restore(data) {
      // Values are put back whenever the Settings page is shown (see applySettingsDraft).
      return Boolean(data && data.fields);
    },
    discard() {
      window.app?.renderSettings();
    }
  });

  // The Settings page refills its fields from saved values each time it opens,
  // so put any unsaved values back on top.
  d.applySettingsDraft = () => {
    const data = d.read('settings');
    if (data?.fields) d.setFields(data.fields);
  };
})();
