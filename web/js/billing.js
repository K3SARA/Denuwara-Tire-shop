class Billing {
  constructor() {
    this.items = [];
    this.availableProducts = [];
    this.customerDirectory = [];
    this.customerOutstandingMap = new Map();
    this.currentTotal = 0;
    this.editBillId = null;
    this.editOriginalBill = null;
    this._saving = false;
    this.payments = [];
    this.splitPaymentsEnabled = false;
    this.currentChequeImage = '';
    this.currentBankReceipt = '';
    this.currentStep = 1;
    this._draggedIndex = null;
  }

  async init() {
    this.availableProducts = await window.db.getProducts();
    await this.loadCustomerDirectory();
    await this.loadOutstandingDirectory();
    this.setupCustomerAutocomplete();

    document.getElementById('btn-add-item')?.addEventListener('click', () => this.addItem());
    document.getElementById('btn-generate-bill')?.addEventListener('click', () => this.generateBill());
    document.getElementById('btn-cancel-edit')?.addEventListener('click', () => this.cancelEditMode());

    // 3-step navigation bindings
    document.getElementById('btn-step1-next')?.addEventListener('click', () => this.goToStep(2));
    document.getElementById('btn-step2-prev')?.addEventListener('click', () => this.goToStep(1));
    document.getElementById('btn-step2-next')?.addEventListener('click', () => this.goToStep(3));
    document.getElementById('btn-step3-prev')?.addEventListener('click', () => this.goToStep(2));

    document.getElementById('btn-step2-edit-customer')?.addEventListener('click', () => this.goToStep(1));
    document.getElementById('btn-step3-edit-customer')?.addEventListener('click', () => this.goToStep(1));
    document.getElementById('btn-step3-edit-items')?.addEventListener('click', () => this.goToStep(2));

    document.getElementById('btn-quick-walkin')?.addEventListener('click', () => {
      const nameInput = document.getElementById('customer-name');
      if (nameInput) nameInput.value = 'Walk-in Customer';
      this.renderOutstandingHint('Walk-in Customer');
    });

    document.querySelectorAll('.billing-step-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = Number(btn.getAttribute('data-step'));
        if (s) this.goToStep(s);
      });
    });

    document.getElementById('received-amount')?.addEventListener('input', () => this.updatePaymentSummary());
    document.getElementById('payment-method')?.addEventListener('change', () => this.toggleChequeDetails());
    document.getElementById('btn-add-payment-method')?.addEventListener('click', () => this.addAnotherPaymentMethod());
    document.getElementById('btn-clear-split-payments')?.addEventListener('click', () => this.disableSplitPayments());
    document.getElementById('cheque-amount')?.addEventListener('input', () => this.syncChequeAmountToReceived());

    // Cheque Image Capture & Upload (Single Cheque)
    const btnCapture = document.getElementById('btn-capture-cheque-image');
    const btnUpload = document.getElementById('btn-upload-cheque-image');
    const inputCapture = document.getElementById('cheque-image-capture');
    const inputUpload = document.getElementById('cheque-image-upload');
    const btnViewImg = document.getElementById('btn-view-cheque-image');
    const btnRemoveImg = document.getElementById('btn-remove-cheque-image');

    btnCapture?.addEventListener('click', () => inputCapture?.click());
    btnUpload?.addEventListener('click', () => inputUpload?.click());

    const handleChequeFileSelected = async (file) => {
      if (!file) return;
      try {
        const compressed = await this.compressImageFile(file);
        if (compressed) {
          this.setChequeImage(compressed);
        }
      } catch (err) {
        console.error('Failed to process cheque image:', err);
        alert('Failed to read cheque image. Please try again.');
      }
    };

    inputCapture?.addEventListener('change', (e) => handleChequeFileSelected(e.target.files?.[0]));
    inputUpload?.addEventListener('change', (e) => handleChequeFileSelected(e.target.files?.[0]));

    btnViewImg?.addEventListener('click', () => {
      if (this.currentChequeImage) {
        window.viewImageModal(this.currentChequeImage, 'Cheque Photo');
      }
    });

    btnRemoveImg?.addEventListener('click', () => {
      this.setChequeImage('');
    });

    // Bank Receipt Image Capture & Upload
    const btnBankCapture = document.getElementById('btn-capture-bank-receipt');
    const btnBankUpload = document.getElementById('btn-upload-bank-receipt');
    const inputBankCapture = document.getElementById('bank-receipt-capture');
    const inputBankUpload = document.getElementById('bank-receipt-upload');
    const btnViewBankReceipt = document.getElementById('btn-view-bank-receipt');
    const btnRemoveBankReceipt = document.getElementById('btn-remove-bank-receipt');

    btnBankCapture?.addEventListener('click', () => inputBankCapture?.click());
    btnBankUpload?.addEventListener('click', () => inputBankUpload?.click());

    const handleBankFileSelected = async (file) => {
      if (!file) return;
      try {
        const compressed = await this.compressImageFile(file);
        if (compressed) {
          this.setBankReceiptImage(compressed);
        }
      } catch (err) {
        console.error('Failed to process bank receipt image:', err);
        alert('Failed to read bank receipt image. Please try again.');
      }
    };

    inputBankCapture?.addEventListener('change', (e) => handleBankFileSelected(e.target.files?.[0]));
    inputBankUpload?.addEventListener('change', (e) => handleBankFileSelected(e.target.files?.[0]));

    btnViewBankReceipt?.addEventListener('click', () => {
      if (this.currentBankReceipt) {
        window.viewImageModal(this.currentBankReceipt, 'Bank Receipt Photo');
      }
    });

    btnRemoveBankReceipt?.addEventListener('click', () => {
      this.setBankReceiptImage('');
    });

    // Set default bank deposit date
    const bankDepDate = document.getElementById('bank-deposit-date');
    if (bankDepDate && !bankDepDate.value) {
      bankDepDate.value = new Date().toISOString().slice(0, 10);
    }

    // Backward compatibility for legacy file input if present
    document.getElementById('cheque-image-file')?.addEventListener('change', (e) => handleChequeFileSelected(e.target.files?.[0]));

    this.addItem();
    this.toggleChequeDetails();
    this.renderCurrentStep();

    window.addEventListener('beforeunload', (e) => {
      if (this._hasUnsavedWork()) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  }

  async compressImageFile(file, maxWidth = 1280, maxHeight = 1280, quality = 0.78) {
    if (!file || !file.type.startsWith('image/')) return null;
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = reject;
      reader.onload = (e) => {
        const img = new Image();
        img.onerror = reject;
        img.onload = () => {
          let width = img.width;
          let height = img.height;
          if (width > maxWidth || height > maxHeight) {
            if (width / height > maxWidth / maxHeight) {
              height = Math.round((height * maxWidth) / width);
              width = maxWidth;
            } else {
              width = Math.round((width * maxHeight) / height);
              height = maxHeight;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', quality));
        };
        img.src = e.target.result;
      };
      reader.readAsDataURL(file);
    });
  }

  setChequeImage(base64) {
    window.drafts?.touch('billing');
    this.currentChequeImage = base64 || '';
    const previewContainer = document.getElementById('cheque-image-preview-container');
    const previewImg = document.getElementById('cheque-image-preview');
    const captureInput = document.getElementById('cheque-image-capture');
    const uploadInput = document.getElementById('cheque-image-upload');
    const fileInput = document.getElementById('cheque-image-file');
    if (previewContainer && previewImg) {
      if (this.currentChequeImage) {
        previewImg.src = this.currentChequeImage;
        previewContainer.classList.remove('hidden');
      } else {
        previewImg.src = '';
        previewContainer.classList.add('hidden');
        if (captureInput) captureInput.value = '';
        if (uploadInput) uploadInput.value = '';
        if (fileInput) fileInput.value = '';
      }
    }
  }

  setBankReceiptImage(base64) {
    window.drafts?.touch('billing');
    this.currentBankReceipt = base64 || '';
    const previewContainer = document.getElementById('bank-receipt-preview-container');
    const previewImg = document.getElementById('bank-receipt-preview');
    const captureInput = document.getElementById('bank-receipt-capture');
    const uploadInput = document.getElementById('bank-receipt-upload');
    if (previewContainer && previewImg) {
      if (this.currentBankReceipt) {
        previewImg.src = this.currentBankReceipt;
        previewContainer.classList.remove('hidden');
      } else {
        previewImg.src = '';
        previewContainer.classList.add('hidden');
        if (captureInput) captureInput.value = '';
        if (uploadInput) uploadInput.value = '';
      }
    }
  }

  normalize(value) {
    return String(value || '').trim().toLowerCase();
  }

  formatAmount(value) {
    return Money.round(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  _hasUnsavedWork() {
    if (this.editBillId) return true;
    if (!this.items || this.items.length === 0) return false;
    return this.items.some((item) => item.name && String(item.name).trim());
  }

  itemKey(item) {
    if (item && item.productId !== undefined && item.productId !== null && item.productId !== '') {
      return `id:${Number(item.productId)}`;
    }
    return `name:${this.normalize(item?.name)}`;
  }

  getProductByName(name) {
    const key = this.normalize(name);
    if (!key) return null;
    return this.availableProducts.find((p) => this.normalize(p.name) === key) || null;
  }

  getProductById(id) {
    if (id === undefined || id === null || id === '') return null;
    const numericId = Number(id);
    return this.availableProducts.find((p) => Number(p.id) === numericId) || null;
  }

  getProductForItem(item) {
    if (!item) return null;
    return this.getProductById(item.productId) || this.getProductByName(item.name);
  }

  formatQty(value) {
    const qty = Number(value) || 0;
    return qty.toLocaleString(undefined, { maximumFractionDigits: 2 });
  }

  getOriginalBillQtyForProduct(product) {
    if (!product || !this.editOriginalBill?.items) return 0;
    const productId = Number(product.id);
    const productName = this.normalize(product.name);

    return this.editOriginalBill.items.reduce((sum, item) => {
      const sameId = item.productId !== undefined && item.productId !== null && Number(item.productId) === productId;
      const sameName = !sameId && this.normalize(item.name) === productName;
      return sameId || sameName ? sum + (Number(item.qty) || 0) : sum;
    }, 0);
  }

  getCurrentBillQtyForProduct(product) {
    if (!product) return 0;
    const productId = Number(product.id);
    const productName = this.normalize(product.name);

    return this.items.reduce((sum, item) => {
      const sameId = item.productId !== undefined && item.productId !== null && Number(item.productId) === productId;
      const sameName = !sameId && this.normalize(item.name) === productName;
      return sameId || sameName ? sum + (Number(item.qty) || 0) : sum;
    }, 0);
  }

  renderProductStockHint(itemId) {
    const item = this.items.find((i) => i.id === itemId);
    const hint = document.getElementById(`product-stock-hint-${itemId}`);
    if (!hint) return;

    const product = this.getProductForItem(item);
    if (!product) {
      hint.textContent = '';
      hint.className = 'product-stock-hint';
      return;
    }

    const available = (Number(product.stock) || 0) + this.getOriginalBillQtyForProduct(product);
    const billQty = this.getCurrentBillQtyForProduct(product);
    const remaining = available - billQty;
    const unit = item?.unit || 'pcs';

    hint.textContent = `Available: ${this.formatQty(available)} ${unit} | After this bill: ${this.formatQty(remaining)} ${unit}`;
    hint.className = `product-stock-hint ${remaining < 0 ? 'stock-danger' : remaining === 0 ? 'stock-warning' : 'stock-ok'}`;
  }

  renderAllProductStockHints() {
    this.items.forEach((item) => {
      this.renderProductStockHint(item.id);
      this.renderItemCostHint(item.id);
    });
  }

  /** Shows the selected product's cost per unit and the profit at the current rate. */
  renderItemCostHint(itemId) {
    const box = document.getElementById(`item-cost-${itemId}`);
    const item = this.items.find((i) => i.id === itemId);
    if (!box || !item) return;
    const valueEl = box.querySelector('.item-cost-value');
    const noteEl = box.querySelector('.item-cost-note');
    const cost = Number(item.costPrice) || 0;
    const price = Number(item.price) || 0;
    const known = Boolean(item.productId) || cost > 0;

    box.classList.remove('is-profit', 'is-loss', 'is-warn', 'is-empty');
    if (!known) {
      valueEl.textContent = '—';
      noteEl.textContent = item.name && item.name.trim() ? 'Not in inventory' : 'Select a product';
      box.classList.add('is-empty');
      return;
    }
    valueEl.textContent = `LKR ${this.formatAmount(cost)}`;
    if (cost <= 0) {
      noteEl.textContent = 'No cost price saved';
      box.classList.add('is-warn');
      return;
    }
    if (price <= 0) {
      noteEl.textContent = 'Enter a rate';
      return;
    }
    const profit = Money.subtract(price, cost);
    const pct = Math.round((profit / price) * 100);
    if (profit < 0) {
      noteEl.textContent = `Below cost by LKR ${this.formatAmount(Math.abs(profit))}`;
      box.classList.add('is-loss');
    } else {
      noteEl.textContent = `Profit LKR ${this.formatAmount(profit)} / unit (${pct}%)`;
      box.classList.add('is-profit');
    }
  }

  escapeAttribute(value) {
    return String(value || '')
      .replaceAll('&', '&amp;')
      .replaceAll('"', '&quot;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;');
  }

  escapeHtml(value) {
    return String(value || '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  getUnitOptions(selectedUnit = 'pcs') {
    const units = [
      { value: 'pcs', label: 'Pcs' },
      { value: 'kg', label: 'Kg' },
      { value: 'g', label: 'g' },
      { value: 'ltr', label: 'Ltr' },
      { value: 'pack', label: 'Pack' },
      { value: 'box', label: 'Box' }
    ];
    return units.map((unit) => {
      const selected = unit.value === selectedUnit ? ' selected' : '';
      return `<option value="${unit.value}"${selected}>${unit.label}</option>`;
    }).join('');
  }

  async refreshProducts() {
    this.availableProducts = await window.db.getProducts();
  }

  normalizeCustomerName(name) {
    return (name || '').trim().toLowerCase();
  }

  async loadCustomerDirectory() {
    this.customerDirectory = await window.db.getCustomers();
  }

  async loadOutstandingDirectory() {
    const [bills, customers] = await Promise.all([
      window.db.getBills(),
      window.db.getCustomers()
    ]);
    this.customers = customers || [];
    const map = new Map();
    const opMap = new Map();
    const creditMap = new Map();

    (customers || []).forEach((customer) => {
      const key = this.normalizeCustomerName(customer.name);
      if (!key || key === 'walk-in customer') return;
      const op = Money.clampZero(customer.openingBalance || 0);
      if (Money.isPositive(op)) {
        opMap.set(key, op);
        map.set(key, op);
      }
      const cred = Money.clampZero(customer.creditBalance || 0);
      if (Money.isPositive(cred)) {
        creditMap.set(key, cred);
      }
    });

    (bills || []).forEach((bill) => {
      if (bill.billStatus && bill.billStatus !== 'active') return;

      const key = this.normalizeCustomerName(bill.customerName);
      if (!key || key === 'walk-in customer') return;

      const total = Money.round(bill.total);
      const received = Money.round(bill.receivedAmount || 0);
      const balance = typeof bill.balanceAmount === 'number'
        ? Money.clampZero(bill.balanceAmount)
        : Money.clampZero(Money.subtract(total, received));

      if (!Money.isPositive(balance)) return;
      map.set(key, Money.add(map.get(key) || 0, balance));
    });

    this.customerOutstandingMap = map;
    this.customerOpeningMap = opMap;
    this.customerCreditMap = creditMap;
  }

  renderOutstandingHint(customerName) {
    const hint = document.getElementById('customer-outstanding');
    const advancePill = document.getElementById('customer-advance-pill');
    const advanceText = document.getElementById('customer-advance-text');
    const useAdvanceBtn = document.getElementById('btn-use-customer-advance');

    const key = this.normalizeCustomerName(customerName);
    if (!key) {
      if (hint) {
        hint.style.display = 'none';
        hint.textContent = '';
      }
      if (advancePill) advancePill.style.display = 'none';
      return;
    }

    const inputOpeningRaw = document.getElementById('customer-opening-balance')?.value;
    const hasInputOpening = inputOpeningRaw !== '' && inputOpeningRaw !== undefined && !isNaN(parseFloat(inputOpeningRaw));
    const inputOpening = hasInputOpening ? Money.clampZero(parseFloat(inputOpeningRaw) || 0) : null;
    const existingOpening = (this.customerOpeningMap && this.customerOpeningMap.get(key)) || 0;
    const effectiveOpening = inputOpening !== null ? inputOpening : existingOpening;

    const totalFromMap = this.customerOutstandingMap?.get(key) || 0;
    let netPriorMap = totalFromMap;
    if (this.editBillId && this.editOriginalBill) {
      const isSameCustomer = this.normalizeCustomerName(this.editOriginalBill.customerName) === key;
      if (isSameCustomer) {
        const origTotal = Money.round(this.editOriginalBill.total || 0);
        const origRec = Money.round(this.editOriginalBill.receivedAmount || 0);
        const origBal = typeof this.editOriginalBill.balanceAmount === 'number'
          ? Money.clampZero(this.editOriginalBill.balanceAmount)
          : Money.clampZero(Money.subtract(origTotal, origRec));
        netPriorMap = Money.clampZero(Money.subtract(totalFromMap, origBal));
      }
    }
    const billDues = Money.clampZero(Money.subtract(netPriorMap, existingOpening));
    const previousOutstanding = Money.add(billDues, effectiveOpening);

    const currentTotal = Money.round(this.currentTotal);
    const received = this.isSplitPaymentActive() ? this.getSplitReceivedAmount() : Money.clampZero(document.getElementById('received-amount')?.value || '0');
    const outstanding = Money.clampZero(Money.subtract(Money.add(previousOutstanding, currentTotal), received));
    const customerCredit = (this.customerCreditMap && this.customerCreditMap.get(key)) || 0;

    if (Money.isPositive(outstanding)) {
      if (hint) {
        hint.textContent = `Outstanding: LKR ${outstanding.toLocaleString()}`;
        hint.style.display = 'block';
      }
      if (advancePill) advancePill.style.display = 'none';
    } else {
      if (hint) {
        hint.style.display = 'none';
        hint.textContent = '';
      }
      if (advancePill && customerCredit > 0) {
        advancePill.style.display = 'flex';
        if (advanceText) advanceText.textContent = `LKR ${customerCredit.toLocaleString()}`;
        if (useAdvanceBtn) {
          useAdvanceBtn.onclick = () => {
            const billTotal = Money.round(this.currentTotal);
            const applyAmt = Math.min(customerCredit, billTotal > 0 ? billTotal : customerCredit);
            const receivedInput = document.getElementById('received-amount');
            if (receivedInput) {
              receivedInput.value = applyAmt ? applyAmt.toFixed(2) : '';
            }
            const paymentMethodSelect = document.getElementById('payment-method');
            if (paymentMethodSelect) {
              paymentMethodSelect.value = 'advance';
            }
            this.updatePaymentSummary();
          };
        }
      } else if (advancePill) {
        advancePill.style.display = 'none';
      }
    }
  }

  setupCustomerAutocomplete() {
    const nameInput = document.getElementById('customer-name');
    const phoneInput = document.getElementById('customer-phone');
    const addressInput = document.getElementById('customer-address');
    const openingInput = document.getElementById('customer-opening-balance');
    const dropdown = document.getElementById('customer-autocomplete');
    if (!nameInput || !phoneInput || !addressInput || !dropdown) return;

    const hideDropdown = () => {
      dropdown.classList.remove('active');
      dropdown.innerHTML = '';
    };

    const getExactCustomer = (value) => {
      const q = (value || '').trim().toLowerCase();
      if (!q) return null;
      return this.customerDirectory.find((c) => c.name.toLowerCase() === q) || null;
    };

    const showSuggestions = (query) => {
      const q = (query || '').trim().toLowerCase();
      if (!q) {
        hideDropdown();
        return;
      }

      const matches = this.customerDirectory
        .filter((c) => c.name.toLowerCase().includes(q))
        .slice(0, 8);

      if (matches.length === 0) {
        hideDropdown();
        return;
      }

      dropdown.innerHTML = '';
      matches.forEach((customer) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'dropdown-item';
        item.textContent = customer.phone ? `${customer.name} (${customer.phone})` : customer.name;

        item.addEventListener('click', () => {
          nameInput.value = customer.name;
          if (customer.phone) phoneInput.value = customer.phone;
          if (customer.address) addressInput.value = customer.address;
          if (openingInput) openingInput.value = (customer.openingBalance > 0) ? customer.openingBalance : '';
          this.renderOutstandingHint(customer.name);
          hideDropdown();
        });

        dropdown.appendChild(item);
      });
      dropdown.classList.add('active');
    };

    nameInput.addEventListener('input', (e) => {
      const value = e.target.value;
      showSuggestions(value);
      const exact = getExactCustomer(value);
      if (exact && exact.phone) phoneInput.value = exact.phone;
      if (exact && exact.address) addressInput.value = exact.address;
      if (exact && openingInput) openingInput.value = (exact.openingBalance > 0) ? exact.openingBalance : '';
      this.renderOutstandingHint(value);
    });

    if (openingInput) {
      openingInput.addEventListener('input', () => {
        this.renderOutstandingHint(nameInput.value);
      });
    }

    nameInput.addEventListener('focus', async () => {
      // Always refresh the outstanding map so the hint reflects
      // any payments collected since this page was last loaded.
      await this.loadOutstandingDirectory();
      if (nameInput.value.trim()) {
        showSuggestions(nameInput.value);
        this.renderOutstandingHint(nameInput.value);
      } else {
        hideDropdown();
      }
    });

    nameInput.addEventListener('blur', () => {
      setTimeout(() => {
        const exact = getExactCustomer(nameInput.value);
        if (exact && exact.phone) phoneInput.value = exact.phone;
        if (exact && exact.address) addressInput.value = exact.address;
        if (exact && openingInput) openingInput.value = (exact.openingBalance > 0) ? exact.openingBalance : '';
        this.renderOutstandingHint(nameInput.value);
        hideDropdown();
      }, 120);
    });

    document.addEventListener('click', (e) => {
      if (!dropdown.contains(e.target) && e.target !== nameInput) hideDropdown();
    });
  }

  addItem() {
    const id = Date.now().toString() + Math.random().toString(36).substring(2, 5);
    this.items.push({
      id,
      productId: null,
      name: '',
      qty: 1,
      unit: 'pcs',
      price: '',
      costPrice: 0,
      collapsed: false
    });
    this.renderItems();
  }

  removeItem(id) {
    if (this.items.length <= 1) return;
    this.items = this.items.filter((item) => item.id !== id);
    this.renderItems();
  }

  selectProductForItem(itemId, product) {
    const item = this.items.find((i) => i.id === itemId);
    if (!item || !product) return;
    item.productId = product.id;
    item.name = product.name;
    item.price = (product.billingPrice && Number(product.billingPrice) > 0) ? String(Number(product.billingPrice)) : '';
    item.costPrice = Number(product.invoicePrice) || 0;
    this.updateTotals();
  }

  async quickAddInventoryItem(itemId, seedName = '') {
    const item = this.items.find((i) => i.id === itemId);
    const name = String(seedName || item?.name || '').trim();
    if (!item || !name) return;

    const currentPrice = Number(item.price) || 0;
    const stockText = prompt(`Initial stock for "${name}":`, '0');
    if (stockText === null) return;
    const stock = parseFloat(stockText);
    if (!Number.isFinite(stock) || stock < 0) {
      alert('Enter a valid stock quantity.');
      return;
    }

    const sellingText = prompt(`Selling price for "${name}":`, currentPrice > 0 ? String(currentPrice) : '0');
    if (sellingText === null) return;
    const billingPrice = parseFloat(sellingText);
    if (!Number.isFinite(billingPrice) || billingPrice <= 0) {
      alert('Enter a valid selling price.');
      return;
    }

    const purchaseText = prompt(`Purchase price for "${name}":`, '0');
    if (purchaseText === null) return;
    const invoicePrice = parseFloat(purchaseText);
    if (!Number.isFinite(invoicePrice) || invoicePrice < 0) {
      alert('Enter a valid purchase price.');
      return;
    }

    const reorderText = prompt(`Reorder level for "${name}":`, '5');
    if (reorderText === null) return;
    const reorderLevel = parseFloat(reorderText);
    if (!Number.isFinite(reorderLevel) || reorderLevel < 0) {
      alert('Enter a valid reorder level.');
      return;
    }

    const result = await window.db.addProduct(name, stock, billingPrice, invoicePrice, reorderLevel);
    if (!result?.ok) {
      alert(result?.error || 'Failed to add product.');
      return;
    }

    const products = await window.db.getProducts();
    const created = products.find((product) => this.normalize(product.name) === this.normalize(name));
    if (created) {
      await window.db.addInventoryLog({
        productId: created.id,
        productName: created.name,
        addedQty: stock,
        billingPrice,
        invoicePrice,
        action: 'quick_add_from_bill',
        reason: 'Created from billing item'
      });
      await window.db.addAuditLog({
        action: 'product_quick_create',
        entity: 'product',
        entityId: created.id,
        details: { productName: created.name, stock, billingPrice }
      });
      await this.refreshProducts();
      this.selectProductForItem(itemId, created);
      this.renderItems();
      if (window.inventory) await window.inventory.render();
    }
  }

  updateItem(id, field, value) {
    const item = this.items.find((i) => i.id === id);
    if (!item) return;

    if (field === 'qty') {
      item.qty = Math.max(0.01, parseFloat(value) || 1);
    } else if (field === 'price') {
      item.price = value;
    } else if (field === 'name') {
      item.name = value;
      item.productId = null;
      item.costPrice = 0;

      const matchedProduct = this.getProductByName(value);
      if (matchedProduct) {
        item.productId = matchedProduct.id;
        item.price = String(Number(matchedProduct.billingPrice) || 0);
        item.costPrice = Number(matchedProduct.invoicePrice) || 0;
      }

      const titleEl = document.getElementById(`item-title-${id}`);
      if (titleEl) {
        const index = this.items.findIndex((i) => i.id === id);
        const num = index !== -1 ? index + 1 : 1;
        const displayName = value ? value.trim() : '';
        titleEl.textContent = `Item #${num}${displayName ? ` - ${displayName}` : ''}`;
      }
    } else {
      item[field] = value;
    }

    const subtotalEl = document.getElementById(`item-subtotal-val-${id}`);
    const summaryEl = document.getElementById(`item-summary-${id}`);
    const lineTotal = Money.multiply(item.price, item.qty);

    if (subtotalEl) {
      subtotalEl.textContent = 'LKR ' + this.formatAmount(lineTotal);
    }
    if (summaryEl) {
      summaryEl.textContent = `${item.qty} ${item.unit || 'pcs'} \u2022 LKR ${this.formatAmount(lineTotal)}`;
    }

    this.updateTotals();
    this.renderAllProductStockHints();
  }

  hideProductSuggestions(itemId) {
    const dropdown = document.getElementById(`product-autocomplete-${itemId}`);
    if (!dropdown) return;
    dropdown.classList.remove('active');
    dropdown.innerHTML = '';
  }

  hideAllProductSuggestions(exceptItemId = null) {
    this.items.forEach((item) => {
      if (exceptItemId && item.id === exceptItemId) return;
      this.hideProductSuggestions(item.id);
    });
  }

  showProductSuggestions(itemId, query) {
    const dropdown = document.getElementById(`product-autocomplete-${itemId}`);
    if (!dropdown) return;

    const q = (query || '').trim().toLowerCase();
    const products = [...this.availableProducts]
      .filter((p) => !p.inactive)
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    const matches = (q
      ? products.filter((p) => (p.name || '').toLowerCase().includes(q)).slice(0, 8)
      : products.slice(0, 12));

    this.hideAllProductSuggestions(itemId);
    dropdown.innerHTML = '';

    if (matches.length === 0 && !q) {
      const empty = document.createElement('button');
      empty.type = 'button';
      empty.className = 'dropdown-item dropdown-empty-item';
      empty.textContent = 'No inventory products available';
      empty.disabled = true;
      dropdown.appendChild(empty);
      dropdown.classList.add('active');
      return;
    }

    matches.forEach((product) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dropdown-item';
      btn.textContent = product.name;
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        this.selectProductForItem(itemId, product);
        this.renderItems();
      });
      dropdown.appendChild(btn);
    });

    const exactMatch = products.some((p) => this.normalize(p.name) === this.normalize(query));
    if (q && !exactMatch) {
      const createBtn = document.createElement('button');
      createBtn.type = 'button';
      createBtn.className = 'dropdown-item dropdown-create-item';
      createBtn.textContent = `Add "${query.trim()}" to Inventory`;
      createBtn.addEventListener('mousedown', async (e) => {
        e.preventDefault();
        this.hideProductSuggestions(itemId);
        await this.quickAddInventoryItem(itemId, query.trim());
      });
      dropdown.appendChild(createBtn);
    }

    if (dropdown.children.length > 0) dropdown.classList.add('active');
    else this.hideProductSuggestions(itemId);
  }

  goToStep(step) {
    let nextStep = Number(step);
    if (!nextStep || nextStep < 1) nextStep = 1;
    if (nextStep > 3) nextStep = 3;

    // Moving from Step 1 forward:
    if (this.currentStep === 1 && nextStep > 1) {
      const nameInput = document.getElementById('customer-name');
      if (nameInput && !nameInput.value.trim()) {
        nameInput.value = 'Walk-in Customer';
      }
    }

    // Moving from Step 2 to Step 3:
    if (this.currentStep === 2 && nextStep === 3) {
      const hasAnyItem = this.items.some((it) => (it.name && it.name.trim()) || (Number(it.price) > 0));
      if (!hasAnyItem) {
        alert('Please add at least one product with name or price before proceeding to payment.');
        return;
      }
    }

    this.currentStep = nextStep;
    this.renderCurrentStep();
  }

  renderCurrentStep() {
    const step1 = document.getElementById('billing-step-1');
    const step2 = document.getElementById('billing-step-2');
    const step3 = document.getElementById('billing-step-3');

    if (step1) step1.style.display = this.currentStep === 1 ? 'block' : 'none';
    if (step2) step2.style.display = this.currentStep === 2 ? 'block' : 'none';
    if (step3) step3.style.display = this.currentStep === 3 ? 'block' : 'none';

    // Update stepper header buttons
    document.querySelectorAll('.billing-step-btn').forEach((btn) => {
      const s = Number(btn.getAttribute('data-step'));
      btn.classList.toggle('active', s === this.currentStep);
      btn.classList.toggle('completed', s < this.currentStep);
    });

    // Update Step 2 customer banner
    const custName = (document.getElementById('customer-name')?.value || '').trim() || 'Walk-in Customer';
    const step2Cust = document.getElementById('step2-customer-name');
    if (step2Cust) step2Cust.textContent = custName;

    // Update Step 3 recap
    const phone = (document.getElementById('customer-phone')?.value || '').trim();
    const recapCust = document.getElementById('step3-recap-customer');
    const recapPhone = document.getElementById('step3-recap-phone');
    const recapCount = document.getElementById('step3-recap-item-count');
    const recapTotal = document.getElementById('step3-recap-total');

    if (recapCust) recapCust.textContent = custName;
    if (recapPhone) {
      recapPhone.textContent = phone ? `Phone: ${phone}` : '';
      recapPhone.style.display = phone ? 'block' : 'none';
    }
    const validItems = this.items.filter((it) => (it.name && it.name.trim()) || (Number(it.price) > 0));
    if (recapCount) recapCount.textContent = `${validItems.length} product${validItems.length === 1 ? '' : 's'}`;
    if (recapTotal) recapTotal.textContent = 'LKR ' + this.formatAmount(this.currentTotal);

    // Scroll to top of billing container smoothly on step change
    const scrollContainer = document.querySelector('#billing-page > div');
    if (scrollContainer) scrollContainer.scrollTop = 0;
  }

  moveItem(index, direction) {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= this.items.length) return;
    const [moved] = this.items.splice(index, 1);
    this.items.splice(targetIndex, 0, moved);
    this.renderItems();
  }

  reorderItem(fromIndex, toIndex) {
    if (fromIndex < 0 || fromIndex >= this.items.length || toIndex < 0 || toIndex >= this.items.length) return;
    const [moved] = this.items.splice(fromIndex, 1);
    this.items.splice(toIndex, 0, moved);
    this.renderItems();
  }

  setupDragAndDrop(cardEl, index) {
    const handle = cardEl.querySelector('.item-drag-handle');
    if (!handle) return;

    // Desktop HTML5 Drag
    cardEl.setAttribute('draggable', 'true');

    cardEl.addEventListener('dragstart', (e) => {
      this._draggedIndex = index;
      cardEl.classList.add('item-dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(index));
      }
    });

    cardEl.addEventListener('dragend', () => {
      cardEl.classList.remove('item-dragging');
      document.querySelectorAll('.bill-item').forEach((el) => {
        el.classList.remove('item-drag-over');
      });
    });

    cardEl.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      cardEl.classList.add('item-drag-over');
    });

    cardEl.addEventListener('dragleave', () => {
      cardEl.classList.remove('item-drag-over');
    });

    cardEl.addEventListener('drop', (e) => {
      e.preventDefault();
      cardEl.classList.remove('item-drag-over');
      const fromIndex = this._draggedIndex;
      const toIndex = index;
      if (fromIndex !== undefined && fromIndex !== null && fromIndex !== toIndex) {
        this.reorderItem(fromIndex, toIndex);
      }
    });

    // Mobile / Touch Drag
    let initialCards = [];
    handle.addEventListener('touchstart', () => {
      this._draggedIndex = index;
      cardEl.classList.add('item-dragging');
      if (navigator.vibrate) {
        try { navigator.vibrate(20); } catch (_) {}
      }
      initialCards = Array.from(document.querySelectorAll('.bill-item'));
    }, { passive: true });

    handle.addEventListener('touchmove', (e) => {
      const touch = e.touches[0];
      const targetElement = document.elementFromPoint(touch.clientX, touch.clientY);
      const targetCard = targetElement ? targetElement.closest('.bill-item') : null;

      initialCards.forEach((c) => c.classList.remove('item-drag-over'));
      if (targetCard && targetCard !== cardEl) {
        targetCard.classList.add('item-drag-over');
      }
      e.preventDefault();
    }, { passive: false });

    handle.addEventListener('touchend', (e) => {
      cardEl.classList.remove('item-dragging');
      const touch = e.changedTouches[0];
      const targetElement = document.elementFromPoint(touch.clientX, touch.clientY);
      const targetCard = targetElement ? targetElement.closest('.bill-item') : null;

      initialCards.forEach((c) => c.classList.remove('item-drag-over'));
      if (targetCard && targetCard !== cardEl) {
        const toIndex = initialCards.indexOf(targetCard);
        if (toIndex !== -1 && toIndex !== index) {
          if (navigator.vibrate) {
            try { navigator.vibrate(25); } catch (_) {}
          }
          this.reorderItem(index, toIndex);
        }
      }
    }, { passive: true });
  }

  toggleItemCollapse(id, event) {
    if (event && event.target && event.target.closest('.item-drag-handle, .item-header-actions')) {
      return;
    }
    const item = this.items.find((i) => i.id === id);
    if (!item) return;
    item.collapsed = !item.collapsed;

    const card = document.querySelector(`.bill-item[data-item-id="${id}"]`);
    if (card) {
      card.classList.toggle('is-collapsed', item.collapsed);
      const body = card.querySelector('.item-body');
      const toggleBtn = card.querySelector('.btn-item-toggle');
      const summaryEl = card.querySelector('.item-collapsed-summary');
      if (body) body.style.display = item.collapsed ? 'none' : '';
      if (toggleBtn) {
        toggleBtn.innerHTML = item.collapsed ? '&#x25BE;' : '&#x25B4;';
        toggleBtn.title = item.collapsed ? 'Expand details' : 'Minimize details';
        toggleBtn.setAttribute('aria-label', item.collapsed ? 'Expand details' : 'Minimize details');
      }
      if (summaryEl) {
        summaryEl.style.display = item.collapsed ? 'block' : 'none';
        const lineTotal = Money.multiply(item.price, item.qty);
        summaryEl.textContent = `${item.qty} ${item.unit || 'pcs'} \u2022 LKR ${this.formatAmount(lineTotal)}`;
      }
    }
    const toggleAllBtn = document.getElementById('btn-toggle-all-items');
    if (toggleAllBtn) {
      toggleAllBtn.textContent = this.areAllItemsCollapsed() ? 'Expand All' : 'Minimize All';
    }
  }

  areAllItemsCollapsed() {
    return this.items.length > 0 && this.items.every((it) => it.collapsed);
  }

  toggleAllItemsCollapse() {
    const shouldCollapse = !this.areAllItemsCollapsed();
    this.items.forEach((it) => { it.collapsed = shouldCollapse; });
    this.renderItems();
  }

  renderItems() {
    const container = document.getElementById('bill-items-container');
    if (!container) return;
    container.innerHTML = '';

    if (this.items.length > 1) {
      const topBar = document.createElement('div');
      topBar.className = 'items-list-header';
      topBar.style.cssText = 'display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; padding:0 2px;';
      topBar.innerHTML = `
        <span style="font-size:0.8rem; font-weight:700; color:var(--text-muted); text-transform:uppercase; letter-spacing:0.5px;">Products (${this.items.length})</span>
        <button type="button" id="btn-toggle-all-items" class="btn-step-edit-link" onclick="billing.toggleAllItemsCollapse()" style="text-decoration:none; font-size:0.75rem; background:rgba(0,0,0,0.05); padding:3px 10px; border-radius:8px; border:1px solid rgba(0,0,0,0.08);">
          ${this.areAllItemsCollapsed() ? 'Expand All' : 'Minimize All'}
        </button>
      `;
      container.appendChild(topBar);
    }

    this.items.forEach((item, index) => {
      const el = document.createElement('div');
      const isCollapsed = Boolean(item.collapsed);
      el.className = `card bill-item ${isCollapsed ? 'is-collapsed' : ''}`;
      el.setAttribute('data-item-id', item.id);
      el.setAttribute('data-index', String(index));

      const lineTotal = Money.multiply(item.price, item.qty);
      const displayName = item.name ? item.name.trim() : '';
      const titleText = `Item #${index + 1}${displayName ? ` - ${displayName}` : ''}`;

      el.innerHTML = `
        <div class="item-header-row" onclick="billing.toggleItemCollapse('${item.id}', event)">
          <div class="item-header-leading" onclick="event.stopPropagation()">
            <button type="button" class="btn-item-reorder btn-item-toggle" onclick="billing.toggleItemCollapse('${item.id}')" title="${isCollapsed ? 'Expand details' : 'Minimize details'}" aria-label="${isCollapsed ? 'Expand details' : 'Minimize details'}">
              ${isCollapsed ? '&#x25BE;' : '&#x25B4;'}
            </button>
            <div class="item-drag-handle" title="Drag to reorder" aria-label="Drag to reorder">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" style="opacity: 0.65;">
                <circle cx="9" cy="5" r="1.5"/><circle cx="15" cy="5" r="1.5"/>
                <circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/>
                <circle cx="9" cy="19" r="1.5"/><circle cx="15" cy="19" r="1.5"/>
              </svg>
            </div>
          </div>
          <div class="item-title-wrap">
            <span class="item-index-badge" id="item-title-${item.id}">
              ${this.escapeHtml(titleText)}
            </span>
            <span class="item-collapsed-summary" id="item-summary-${item.id}" style="${isCollapsed ? '' : 'display: none;'}">
              ${item.qty} ${item.unit || 'pcs'} &bull; LKR ${this.formatAmount(lineTotal)}
            </span>
          </div>
          <div class="item-header-actions" onclick="event.stopPropagation()">
            ${index > 0 ? `<button type="button" class="btn-item-reorder" onclick="billing.moveItem(${index}, -1)" title="Move Up">&#x25B2;</button>` : ''}
            ${index < this.items.length - 1 ? `<button type="button" class="btn-item-reorder" onclick="billing.moveItem(${index}, 1)" title="Move Down">&#x25BC;</button>` : ''}
            ${this.items.length > 1 ? `<button type="button" class="item-remove" onclick="billing.removeItem('${item.id}')" title="Remove Item">&times;</button>` : ''}
          </div>
        </div>
        <div class="item-body" id="item-body-${item.id}" style="${isCollapsed ? 'display: none;' : ''}">
          <div class="item-name-row">
            <div class="product-input-wrap">
              <label>Product Name</label>
              <input type="text" id="product-name-${item.id}" class="input-field product-name-input" placeholder="Type or select product..." value="${this.escapeAttribute(item.name)}" style="font-size:1.05rem; font-weight:500;">
              <div id="product-autocomplete-${item.id}" class="customer-dropdown"></div>
              <div id="product-stock-hint-${item.id}" class="product-stock-hint"></div>
            </div>
          </div>
          <div class="item-controls-grid">
            <div class="item-field-block">
              <label>Quantity</label>
              <input type="number" class="input-field" value="${item.qty}" min="0.01" step="0.01" oninput="billing.updateItem('${item.id}', 'qty', this.value)">
            </div>
            <div class="item-field-block">
              <label>Unit</label>
              <select class="input-field item-unit-select" onchange="billing.updateItem('${item.id}', 'unit', this.value)">
                ${this.getUnitOptions(item.unit || 'pcs')}
              </select>
            </div>
            <div class="item-field-block">
              <label>Rate (Price/Unit)</label>
              <input type="number" class="input-field" placeholder="0.00" value="${(item.price !== undefined && item.price !== null && item.price !== '' && Number(item.price) !== 0) ? item.price : ''}" step="0.01" oninput="billing.updateItem('${item.id}', 'price', this.value)">
            </div>
            <div class="item-field-block">
              <label>Cost (Price/Unit)</label>
              <div class="item-cost-box" id="item-cost-${item.id}" aria-live="polite">
                <span class="item-cost-value">—</span>
                <span class="item-cost-note">Select a product</span>
              </div>
            </div>
          </div>
          <div class="item-subtotal-row">
            <span class="item-subtotal-label">Item Total:</span>
            <span class="item-subtotal-value" id="item-subtotal-val-${item.id}">LKR ${this.formatAmount(lineTotal)}</span>
          </div>
        </div>
      `;
      container.appendChild(el);

      this.setupDragAndDrop(el, index);

      const productInput = document.getElementById(`product-name-${item.id}`);
      if (productInput) {
        const openProductDropdown = async () => {
          await this.refreshProducts();
          if (document.activeElement === productInput) {
            this.showProductSuggestions(item.id, productInput.value || '');
          }
        };

        productInput.addEventListener('input', (e) => {
          const value = e.target.value;
          this.updateItem(item.id, 'name', value);
          this.showProductSuggestions(item.id, value);
        });

        productInput.addEventListener('focus', openProductDropdown);
        productInput.addEventListener('click', openProductDropdown);

        productInput.addEventListener('blur', () => {
          setTimeout(() => this.hideProductSuggestions(item.id), 120);
        });
      }
    });

    this.updateTotals();
    this.renderAllProductStockHints();
  }

  updateTotals() {
    let total = 0;
    this.items.forEach((item) => {
      total = Money.add(total, Money.multiply(item.price, item.qty));
    });
    const subtotalLabel = document.getElementById('label-subtotal');
    const totalLabel = document.getElementById('label-total');
    const recapTotal = document.getElementById('step3-recap-total');
    const recapCount = document.getElementById('step3-recap-item-count');

    if (subtotalLabel) subtotalLabel.innerText = 'LKR ' + this.formatAmount(total);
    if (totalLabel) totalLabel.innerText = 'LKR ' + this.formatAmount(total);
    if (recapTotal) recapTotal.innerText = 'LKR ' + this.formatAmount(total);

    const validItems = this.items.filter((it) => (it.name && it.name.trim()) || (Number(it.price) > 0));
    if (recapCount) recapCount.textContent = `${validItems.length} product${validItems.length === 1 ? '' : 's'}`;

    this.currentTotal = total;
    this.updatePaymentSummary();
  }

  updatePaymentSummary() {
    const receivedInput = document.getElementById('received-amount');
    const received = this.isSplitPaymentActive()
      ? this.getSplitReceivedAmount()
      : Money.clampZero(receivedInput?.value || '0');
    if (this.isSplitPaymentActive() && receivedInput) receivedInput.value = received ? received.toFixed(2) : '';
    const total = Money.round(this.currentTotal);
    const balance = Money.clampZero(Money.subtract(total, received));
    const change = Money.clampZero(Money.subtract(received, total));

    const balanceLabel = document.getElementById('label-balance');
    const changeLabel = document.getElementById('label-change');
    const saveAdvanceRow = document.getElementById('save-advance-row');
    const excessAdvanceAmount = document.getElementById('excess-advance-amount');
    const customerName = (document.getElementById('customer-name')?.value || '').trim();
    const isRegisteredCustomer = customerName && customerName.toLowerCase() !== 'walk-in customer';

    if (balanceLabel) {
      balanceLabel.innerText = 'LKR ' + this.formatAmount(balance);
      balanceLabel.style.color = Money.isPositive(balance) ? 'var(--danger-color)' : 'var(--text-main)';
    }
    if (changeLabel) {
      changeLabel.innerText = 'LKR ' + this.formatAmount(change);
      changeLabel.style.display = Money.isPositive(change) ? 'inline' : 'none';
    }
    if (saveAdvanceRow) {
      if (Money.isPositive(change) && isRegisteredCustomer) {
        saveAdvanceRow.style.display = 'block';
        if (excessAdvanceAmount) excessAdvanceAmount.innerText = 'LKR ' + this.formatAmount(change);
      } else {
        saveAdvanceRow.style.display = 'none';
        const chk = document.getElementById('save-as-advance-check');
        if (chk && !Money.isPositive(change)) chk.checked = false;
      }
    }

    this.renderOutstandingHint(customerName);
  }

  toggleChequeDetails() {
    const method = document.getElementById('payment-method');
    const chequeDetails = document.getElementById('cheque-details');
    const bankDetails = document.getElementById('bank-details');
    if (!method) return;

    const val = method.value;
    if (chequeDetails) chequeDetails.classList.toggle('hidden', val !== 'cheque');
    if (bankDetails) bankDetails.classList.toggle('hidden', val !== 'bank');
  }

  methodLabel(method) {
    const labels = {
      cash: 'Cash',
      card: 'PMT',
      pmt: 'PMT',
      bank: 'Bank Transfer',
      cheque: 'Cheque',
      credit: 'Credit',
      advance: 'Customer Advance'
    };
    return labels[String(method || '').toLowerCase()] || 'Payment';
  }

  getBillPayments(bill) {
    if (Array.isArray(bill?.payments) && bill.payments.length) {
      return bill.payments.map((payment, index) => ({
        id: payment.id || `payment-${index + 1}`,
        method: String(payment.method || 'cash').toLowerCase(),
        amount: Money.clampZero(payment.chequeAmount || payment.amount),
        chequeAmount: Money.clampZero(payment.chequeAmount || payment.amount),
        chequeDate: payment.chequeDate || '',
        chequeNumber: payment.chequeNumber || '',
        chequeBank: payment.chequeBank || '',
        chequeStatus: payment.chequeStatus || (String(payment.method || '').toLowerCase() === 'cheque' ? 'pending' : ''),
        chequeImage: payment.chequeImage || (String(payment.method || '').toLowerCase() === 'cheque' ? (bill.chequeImage || '') : ''),
        bankDate: payment.bankDate || (String(payment.method || '').toLowerCase() === 'bank' ? (bill.bankDate || '') : ''),
        bankName: payment.bankName || payment.bank || (String(payment.method || '').toLowerCase() === 'bank' ? (bill.bankName || bill.bank || '') : ''),
        bank: payment.bankName || payment.bank || (String(payment.method || '').toLowerCase() === 'bank' ? (bill.bankName || bill.bank || '') : ''),
        receiptImage: payment.receiptImage || (String(payment.method || '').toLowerCase() === 'bank' ? (bill.receiptImage || '') : '')
      }));
    }

    const method = String(bill?.paymentMethod || (bill?.markAsCredit ? 'credit' : 'cash')).toLowerCase();
    return [{
      id: 'legacy-payment-1',
      method,
      amount: Money.clampZero(bill?.receivedAmount || 0),
      chequeAmount: method === 'cheque' ? Money.clampZero(bill?.chequeAmount || bill?.receivedAmount || 0) : 0,
      chequeDate: bill?.chequeDate || '',
      chequeNumber: bill?.chequeNumber || '',
      chequeBank: bill?.chequeBank || '',
      chequeStatus: method === 'cheque' ? (bill?.chequeStatus || 'pending') : '',
      chequeImage: method === 'cheque' ? (bill?.chequeImage || '') : '',
      bankDate: method === 'bank' ? (bill?.bankDate || '') : '',
      bankName: method === 'bank' ? (bill?.bankName || bill?.bank || '') : '',
      bank: method === 'bank' ? (bill?.bankName || bill?.bank || '') : '',
      receiptImage: method === 'bank' ? (bill?.receiptImage || '') : ''
    }];
  }

  isSplitPaymentActive() {
    return this.splitPaymentsEnabled && this.payments.length > 0;
  }

  createPayment(seed = {}) {
    return {
      id: seed.id || `pay-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      method: seed.method || 'cash',
      amount: seed.amount ?? '',
      chequeAmount: seed.chequeAmount ?? seed.amount ?? '',
      chequeDate: seed.chequeDate || '',
      chequeNumber: seed.chequeNumber || '',
      chequeBank: seed.chequeBank || '',
      chequeStatus: seed.chequeStatus || (seed.method === 'cheque' ? 'pending' : ''),
      chequeImage: seed.chequeImage || '',
      bankDate: seed.bankDate || (seed.method === 'bank' ? new Date().toISOString().slice(0, 10) : ''),
      bankName: seed.bankName || seed.bank || '',
      bank: seed.bankName || seed.bank || '',
      receiptImage: seed.receiptImage || '',
      date: seed.date || new Date().toISOString().slice(0, 10),
      timestamp: seed.timestamp || Date.now()
    };
  }

  getCurrentSinglePaymentSeed() {
    const method = document.getElementById('payment-method')?.value || 'cash';
    const chequeDetails = this.getChequeDetails();
    const bankDetails = this.getBankDetails();
    const amount = method === 'cheque' && chequeDetails.chequeAmount > 0
      ? chequeDetails.chequeAmount
      : Money.clampZero(document.getElementById('received-amount')?.value || '0');
    return this.createPayment({ method, amount: amount || '', ...chequeDetails, ...bankDetails });
  }

  addAnotherPaymentMethod() {
    if (!this.splitPaymentsEnabled) {
      this.enableSplitPayments([this.getCurrentSinglePaymentSeed(), this.createPayment({ method: 'cash' })]);
      return;
    }
    this.addPaymentRow({ method: 'cash' });
  }
  enableSplitPayments(seedPayments = null) {
    this.splitPaymentsEnabled = true;
    const splitWrap = document.getElementById('split-payments');
    splitWrap?.classList.remove('hidden');

    if (Array.isArray(seedPayments)) {
      this.payments = seedPayments.map((payment) => this.createPayment(payment));
    } else if (!this.payments.length) {
      const method = document.getElementById('payment-method')?.value || 'cash';
      const amount = Money.clampZero(document.getElementById('received-amount')?.value || '0');
      const chequeDetails = this.getChequeDetails();
      const bankDetails = this.getBankDetails();
      this.payments = [this.createPayment({ method, amount: amount || '', ...chequeDetails, ...bankDetails })];
    }

    document.getElementById('payment-method')?.setAttribute('disabled', 'disabled');
    const receivedInput = document.getElementById('received-amount');
    if (receivedInput) receivedInput.readOnly = true;
    this.renderPaymentRows();
    this.updatePaymentSummary();
  }

  disableSplitPayments() {
    this.splitPaymentsEnabled = false;
    this.payments = [];
    document.getElementById('split-payments')?.classList.add('hidden');
    const list = document.getElementById('split-payments-list');
    if (list) list.innerHTML = '';
    document.getElementById('payment-method')?.removeAttribute('disabled');
    const receivedInput = document.getElementById('received-amount');
    if (receivedInput) receivedInput.readOnly = false;
    this.updatePaymentSummary();
  }

  addPaymentRow(seed = {}) {
    if (!this.splitPaymentsEnabled) this.enableSplitPayments();
    this.payments.push(this.createPayment(seed));
    this.renderPaymentRows();
    this.updatePaymentSummary();
  }

  removePaymentRow(id) {
    this.payments = this.payments.filter((payment) => payment.id !== id);
    if (!this.payments.length) {
      this.addPaymentRow({ method: 'cash' });
      return;
    }
    this.renderPaymentRows();
    this.updatePaymentSummary();
  }

  updatePaymentRow(id, field, value) {
    const payment = this.payments.find((item) => item.id === id);
    if (!payment) return;
    if (field === 'amount') {
      payment.amount = value;
      if (payment.method === 'cheque') payment.chequeAmount = value;
    }
    else if (field === 'method') {
      payment.method = value;
      if (value !== 'cheque') {
        payment.chequeDate = '';
        payment.chequeNumber = '';
        payment.chequeBank = '';
        payment.chequeStatus = '';
        payment.chequeImage = '';
      } else if (!payment.chequeStatus) {
        payment.chequeStatus = 'pending';
      }
      if (value !== 'bank') {
        payment.bankDate = '';
        payment.bankName = '';
        payment.bank = '';
        payment.receiptImage = '';
      } else if (!payment.bankDate) {
        payment.bankDate = new Date().toISOString().slice(0, 10);
      }
      this.renderPaymentRows();
    } else {
      payment[field] = value;
    }
    this.updatePaymentSummary();
  }

  renderPaymentRows() {
    const list = document.getElementById('split-payments-list');
    if (!list) return;
    list.innerHTML = this.payments.map((payment, index) => {
      const isCheque = payment.method === 'cheque';
      const isBank = payment.method === 'bank';
      return `
        <div class="split-payment-row" data-payment-id="${this.escapeAttribute(payment.id)}">
          <div class="split-payment-top">
            <div class="input-group" style="margin-bottom:0;">
              <label>Method ${index + 1}</label>
              <select class="input-field" data-payment-field="method" data-payment-id="${this.escapeAttribute(payment.id)}">
                ${['cash', 'card', 'bank', 'cheque', 'credit', 'advance'].map((method) => `<option value="${method}"${payment.method === method ? ' selected' : ''}>${this.methodLabel(method)}</option>`).join('')}
              </select>
            </div>
            <div class="input-group" style="margin-bottom:0;">
              <label>${isCheque ? 'Cheque Amount' : 'Amount'}</label>
              <input type="number" class="input-field" step="0.01" placeholder="Amount" value="${(payment.amount !== undefined && payment.amount !== null && payment.amount !== '' && Number(payment.amount) !== 0) ? this.escapeAttribute(payment.amount) : ''}" data-payment-field="amount" data-payment-id="${this.escapeAttribute(payment.id)}">
            </div>
            <button type="button" class="split-payment-remove" data-payment-remove="${this.escapeAttribute(payment.id)}" aria-label="Remove payment">x</button>
          </div>
          <div class="split-cheque-fields${isCheque ? '' : ' hidden'}">
            <div class="input-group" style="margin-bottom:0;">
              <label>Cheque Date</label>
              <input type="date" class="input-field" value="${this.escapeAttribute(payment.chequeDate)}" data-payment-field="chequeDate" data-payment-id="${this.escapeAttribute(payment.id)}">
            </div>
            <div class="input-group" style="margin-bottom:0;">
              <label>Cheque Number</label>
              <input type="text" class="input-field" placeholder="Cheque number" value="${this.escapeAttribute(payment.chequeNumber)}" data-payment-field="chequeNumber" data-payment-id="${this.escapeAttribute(payment.id)}">
            </div>
            <div class="input-group" style="margin-bottom:0;">
              <label>Bank</label>
              <input type="text" class="input-field" placeholder="Bank" value="${this.escapeAttribute(payment.chequeBank)}" data-payment-field="chequeBank" data-payment-id="${this.escapeAttribute(payment.id)}">
            </div>
            <div class="input-group" style="margin-bottom:0;">
              <label>Cheque Photo (Optional)</label>
              <div class="cheque-image-upload-wrap">
                <div class="cheque-capture-buttons" style="display: flex; gap: 6px;">
                  <button type="button" class="cheque-capture-btn" data-split-capture-btn="${this.escapeAttribute(payment.id)}" style="padding: 6px 10px; font-size: 0.78rem;">
                    <span>📷 Take Photo</span>
                  </button>
                  <button type="button" class="cheque-capture-btn" data-split-upload-btn="${this.escapeAttribute(payment.id)}" style="padding: 6px 10px; font-size: 0.78rem;">
                    <span>📁 Upload Image</span>
                  </button>
                  <input type="file" accept="image/*" capture="environment" style="display: none;" data-split-cheque-capture="${this.escapeAttribute(payment.id)}">
                  <input type="file" accept="image/*" style="display: none;" data-split-cheque-upload="${this.escapeAttribute(payment.id)}">
                  <input type="file" accept="image/*" style="display: none;" data-split-cheque-file="${this.escapeAttribute(payment.id)}">
                </div>
                ${payment.chequeImage ? `
                  <div class="cheque-image-preview-container">
                    <img src="${this.escapeAttribute(payment.chequeImage)}" alt="Cheque Preview" class="cheque-image-preview" onclick="window.viewImageModal(this.src, 'Cheque Photo')">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 4px;">
                      <button type="button" class="btn-tool" data-view-split-cheque-image="${this.escapeAttribute(payment.id)}" style="font-size: 0.72rem; padding: 2px 6px;">👁️ View Full</button>
                      <button type="button" class="btn-tool" data-remove-split-cheque-image="${this.escapeAttribute(payment.id)}" style="font-size: 0.72rem; padding: 2px 6px; color: #dc2626;">✕ Remove</button>
                    </div>
                  </div>
                ` : ''}
              </div>
            </div>
          </div>
          <div class="split-bank-fields${isBank ? '' : ' hidden'}">
            <div style="display:grid; grid-template-columns: 1fr 1fr; gap:8px; margin-bottom:8px;">
              <div class="input-group" style="margin-bottom:0;">
                <label>Deposit Date</label>
                <div class="date-picker-wrap">
                  <input type="date" class="input-field date-picker-input" value="${this.escapeAttribute(payment.bankDate || new Date().toISOString().slice(0, 10))}" data-payment-field="bankDate" data-payment-id="${this.escapeAttribute(payment.id)}">
                  <button type="button" class="date-picker-btn" tabindex="-1" aria-label="Open calendar">
                    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                      <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
                      <line x1="16" y1="2" x2="16" y2="6"></line>
                      <line x1="8" y1="2" x2="8" y2="6"></line>
                      <line x1="3" y1="10" x2="21" y2="10"></line>
                    </svg>
                  </button>
                </div>
              </div>
              <div class="input-group" style="margin-bottom:0;">
                <label>Bank</label>
                <input type="text" class="input-field" placeholder="Enter bank name" value="${this.escapeAttribute(payment.bankName || payment.bank || '')}" data-payment-field="bankName" data-payment-id="${this.escapeAttribute(payment.id)}">
              </div>
            </div>
            <div class="input-group" style="margin-bottom:0;">
              <label>Bank Receipt Photo (Optional)</label>
              <div class="cheque-image-upload-wrap">
                <div class="cheque-capture-buttons" style="display: flex; gap: 6px;">
                  <button type="button" class="cheque-capture-btn" data-split-bank-capture-btn="${this.escapeAttribute(payment.id)}" style="padding: 6px 10px; font-size: 0.78rem;">
                    <span>📷 Take Photo</span>
                  </button>
                  <button type="button" class="cheque-capture-btn" data-split-bank-upload-btn="${this.escapeAttribute(payment.id)}" style="padding: 6px 10px; font-size: 0.78rem;">
                    <span>📁 Upload Receipt</span>
                  </button>
                  <input type="file" accept="image/*" capture="environment" style="display: none;" data-split-bank-capture="${this.escapeAttribute(payment.id)}">
                  <input type="file" accept="image/*" style="display: none;" data-split-bank-upload="${this.escapeAttribute(payment.id)}">
                </div>
                ${payment.receiptImage ? `
                  <div class="cheque-image-preview-container">
                    <img src="${this.escapeAttribute(payment.receiptImage)}" alt="Receipt Preview" class="cheque-image-preview" onclick="window.viewImageModal(this.src, 'Bank Receipt Photo')">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 4px;">
                      <button type="button" class="btn-tool" data-view-split-bank-receipt="${this.escapeAttribute(payment.id)}" style="font-size: 0.72rem; padding: 2px 6px;">👁️ View Full</button>
                      <button type="button" class="btn-tool" data-remove-split-bank-receipt="${this.escapeAttribute(payment.id)}" style="font-size: 0.72rem; padding: 2px 6px; color: #dc2626;">✕ Remove</button>
                    </div>
                  </div>
                ` : ''}
              </div>
            </div>
          </div>
        </div>
      `;
    }).join('') + '<button type="button" class="btn-tool split-payment-add" data-add-payment-row="1">+ Add Another Payment</button>';

    list.querySelectorAll('[data-payment-field]').forEach((input) => {
      input.addEventListener('input', () => this.updatePaymentRow(input.getAttribute('data-payment-id'), input.getAttribute('data-payment-field'), input.value));
      input.addEventListener('change', () => this.updatePaymentRow(input.getAttribute('data-payment-id'), input.getAttribute('data-payment-field'), input.value));
    });
    list.querySelectorAll('[data-payment-remove]').forEach((button) => {
      button.addEventListener('click', () => this.removePaymentRow(button.getAttribute('data-payment-remove')));
    });
    list.querySelectorAll('[data-split-capture-btn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-split-capture-btn');
        list.querySelector(`[data-split-cheque-capture="${id}"]`)?.click();
      });
    });
    list.querySelectorAll('[data-split-upload-btn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-split-upload-btn');
        list.querySelector(`[data-split-cheque-upload="${id}"]`)?.click();
      });
    });
    const handleSplitChequeFile = async (id, file) => {
      if (!file) return;
      try {
        const compressed = await this.compressImageFile(file);
        if (compressed) {
          const payment = this.payments.find((p) => p.id === id);
          if (payment) {
            payment.chequeImage = compressed;
            this.renderPaymentRows();
          }
        }
      } catch (err) {
        console.error('Failed to process split cheque image:', err);
        alert('Failed to read cheque image.');
      }
    };
    list.querySelectorAll('[data-split-cheque-capture]').forEach((fileInput) => {
      fileInput.addEventListener('change', (e) => {
        const id = fileInput.getAttribute('data-split-cheque-capture');
        handleSplitChequeFile(id, e.target.files?.[0]);
      });
    });
    list.querySelectorAll('[data-split-cheque-upload]').forEach((fileInput) => {
      fileInput.addEventListener('change', (e) => {
        const id = fileInput.getAttribute('data-split-cheque-upload');
        handleSplitChequeFile(id, e.target.files?.[0]);
      });
    });
    list.querySelectorAll('[data-split-cheque-file]').forEach((fileInput) => {
      fileInput.addEventListener('change', (e) => {
        const id = fileInput.getAttribute('data-split-cheque-file');
        handleSplitChequeFile(id, e.target.files?.[0]);
      });
    });
    list.querySelectorAll('[data-view-split-cheque-image]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-view-split-cheque-image');
        const payment = this.payments.find((p) => p.id === id);
        if (payment?.chequeImage) {
          window.viewImageModal(payment.chequeImage, 'Cheque Photo');
        }
      });
    });
    list.querySelectorAll('[data-remove-split-cheque-image]').forEach((button) => {
      button.addEventListener('click', () => {
        const id = button.getAttribute('data-remove-split-cheque-image');
        const payment = this.payments.find((p) => p.id === id);
        if (payment) {
          payment.chequeImage = '';
          this.renderPaymentRows();
        }
      });
    });

    // Split Bank Receipt bindings
    list.querySelectorAll('[data-split-bank-capture-btn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-split-bank-capture-btn');
        list.querySelector(`[data-split-bank-capture="${id}"]`)?.click();
      });
    });
    list.querySelectorAll('[data-split-bank-upload-btn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-split-bank-upload-btn');
        list.querySelector(`[data-split-bank-upload="${id}"]`)?.click();
      });
    });
    const handleSplitBankFile = async (id, file) => {
      if (!file) return;
      try {
        const compressed = await this.compressImageFile(file);
        if (compressed) {
          const payment = this.payments.find((p) => p.id === id);
          if (payment) {
            payment.receiptImage = compressed;
            this.renderPaymentRows();
          }
        }
      } catch (err) {
        console.error('Failed to process split bank receipt image:', err);
        alert('Failed to read bank receipt image.');
      }
    };
    list.querySelectorAll('[data-split-bank-capture]').forEach((fileInput) => {
      fileInput.addEventListener('change', (e) => {
        const id = fileInput.getAttribute('data-split-bank-capture');
        handleSplitBankFile(id, e.target.files?.[0]);
      });
    });
    list.querySelectorAll('[data-split-bank-upload]').forEach((fileInput) => {
      fileInput.addEventListener('change', (e) => {
        const id = fileInput.getAttribute('data-split-bank-upload');
        handleSplitBankFile(id, e.target.files?.[0]);
      });
    });
    list.querySelectorAll('[data-view-split-bank-receipt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-view-split-bank-receipt');
        const payment = this.payments.find((p) => p.id === id);
        if (payment?.receiptImage) {
          window.viewImageModal(payment.receiptImage, 'Bank Receipt Photo');
        }
      });
    });
    list.querySelectorAll('[data-remove-split-bank-receipt]').forEach((button) => {
      button.addEventListener('click', () => {
        const id = button.getAttribute('data-remove-split-bank-receipt');
        const payment = this.payments.find((p) => p.id === id);
        if (payment) {
          payment.receiptImage = '';
          this.renderPaymentRows();
        }
      });
    });

    list.querySelector('[data-add-payment-row]')?.addEventListener('click', () => this.addPaymentRow({ method: 'cash' }));
  }

  isPaymentReceivedNow(payment) {
    const method = String(payment?.method || '').toLowerCase();
    if (method === 'credit') return false;
    return true;
  }
  getSplitReceivedAmount() {
    return this.payments.reduce((sum, payment) => {
      if (!this.isPaymentReceivedNow(payment)) return sum;
      return Money.add(sum, Money.clampZero(payment.amount || '0'));
    }, 0);
  }

  normalizePaymentRowsForSave() {
    if (!this.isSplitPaymentActive()) {
      const method = document.getElementById('payment-method')?.value || 'cash';
      const amount = Money.clampZero(document.getElementById('received-amount')?.value || '0');
      const chequeDetails = this.getChequeDetails();
      const bankDetails = this.getBankDetails();
      return [this.createPayment({ method, amount, ...chequeDetails, ...bankDetails })];
    }

    return this.payments.map((payment) => ({
      ...payment,
      method: String(payment.method || 'cash').toLowerCase(),
      amount: Money.clampZero(payment.amount || '0'),
      chequeAmount: payment.method === 'cheque' ? Money.clampZero(payment.chequeAmount || payment.amount) : 0,
      chequeDate: payment.method === 'cheque' ? payment.chequeDate : '',
      chequeNumber: payment.method === 'cheque' ? String(payment.chequeNumber || '').trim() : '',
      chequeBank: payment.method === 'cheque' ? String(payment.chequeBank || '').trim() : '',
      chequeStatus: payment.method === 'cheque' ? (payment.chequeStatus || 'pending') : '',
      chequeImage: payment.method === 'cheque' ? (payment.chequeImage || '') : '',
      bankDate: payment.method === 'bank' ? (payment.bankDate || new Date().toISOString().slice(0, 10)) : '',
      bankName: payment.method === 'bank' ? String(payment.bankName || payment.bank || '').trim() : '',
      bank: payment.method === 'bank' ? String(payment.bankName || payment.bank || '').trim() : '',
      receiptImage: payment.method === 'bank' ? (payment.receiptImage || '') : ''
    })).filter((payment) => Money.isPositive(payment.amount) || payment.method === 'credit');
  }

  isLegacyBankPaymentWithoutName(payment) {
    if (!this.editBillId || !this.editOriginalBill || payment?.method !== 'bank') return false;
    const orig = this.editOriginalBill;
    const origPayments = Array.isArray(orig.payments) ? orig.payments : [];
    const matchedOrig = origPayments.find((p) => p.id === payment.id && String(p.method || '').toLowerCase() === 'bank');
    if (matchedOrig) {
      return !String(matchedOrig.bankName || matchedOrig.bank || '').trim();
    }
    return String(orig.paymentMethod || '').toLowerCase() === 'bank' && !String(orig.bankName || orig.bank || '').trim();
  }

  validatePaymentRows(payments) {
    if (!payments.length) {
      alert('Add at least one payment method.');
      return false;
    }

    for (const payment of payments) {
      if (this.isSplitPaymentActive() && payment.method !== 'credit' && !Money.isPositive(payment.amount)) {
        alert('Each payment amount must be more than 0.');
        return false;
      }
      if (payment.method === 'cheque' && !this.validateChequeDetails(payment)) return false;
      if (payment.method === 'bank' && !this.isLegacyBankPaymentWithoutName(payment) && !this.validateBankDetails(payment)) return false;
    }
    return true;
  }

  getPrimaryPaymentFields(payments) {
    const cheque = payments.find((payment) => payment.method === 'cheque');
    const bank = payments.find((payment) => payment.method === 'bank');
    const paymentMethod = payments.length > 1 ? 'multiple' : (payments[0]?.method || 'cash');
    return {
      paymentMethod,
      markAsCredit: payments.some((payment) => payment.method === 'credit'),
      chequeAmount: cheque ? Money.clampZero(cheque.chequeAmount || cheque.amount) : 0,
      chequeDate: cheque?.chequeDate || '',
      chequeNumber: cheque?.chequeNumber || '',
      chequeBank: cheque?.chequeBank || '',
      chequeStatus: cheque ? (cheque.chequeStatus || 'pending') : '',
      chequeImage: cheque?.chequeImage || this.currentChequeImage || '',
      bankDate: bank ? (bank.bankDate || document.getElementById('bank-deposit-date')?.value || '') : '',
      bankName: bank ? (bank.bankName || bank.bank || (document.getElementById('bank-name-input')?.value || '').trim()) : '',
      bank: bank ? (bank.bankName || bank.bank || (document.getElementById('bank-name-input')?.value || '').trim()) : '',
      receiptImage: bank ? (bank.receiptImage || this.currentBankReceipt || '') : ''
    };
  }

  buildCollectionLogsForPayments(payments, customerName, beforeReceived = 0) {
    let running = Money.round(beforeReceived);
    return payments
      .filter((payment) => this.isPaymentReceivedNow(payment) && Money.isPositive(payment.amount))
      .map((payment) => {
        const before = running;
        running = Money.add(running, payment.amount);
        return {
          customerName,
          amount: Money.round(payment.amount),
          method: payment.method,
          chequeAmount: payment.chequeAmount || payment.amount || 0,
          chequeDate: payment.chequeDate || '',
          chequeNumber: payment.chequeNumber || '',
          chequeBank: payment.chequeBank || '',
          bankDate: payment.bankDate || '',
          bankName: payment.bankName || payment.bank || '',
          bank: payment.bankName || payment.bank || '',
          receiptImage: payment.receiptImage || '',
          paymentId: payment.id,
          action: 'invoice_payment',
          beforeReceived: before,
          afterReceived: running
        };
      });
  }
  syncChequeAmountToReceived() {
    if (this.isSplitPaymentActive()) return;
    const method = document.getElementById('payment-method')?.value || 'cash';
    if (method !== 'cheque') return;
    const chequeAmount = Money.clampZero(document.getElementById('cheque-amount')?.value || '0');
    const receivedInput = document.getElementById('received-amount');
    if (receivedInput) receivedInput.value = Money.isPositive(chequeAmount) ? chequeAmount.toFixed(2) : '';
    this.updatePaymentSummary();
  }
  getChequeDetails() {
    const method = document.getElementById('payment-method')?.value || 'cash';
    if (method !== 'cheque') {
      return {
        chequeAmount: 0,
        chequeDate: '',
        chequeNumber: '',
        chequeBank: '',
        chequeImage: ''
      };
    }

    const chequeAmount = Money.clampZero(document.getElementById('cheque-amount')?.value || '0');
    return {
      chequeAmount,
      chequeDate: document.getElementById('cheque-date')?.value || '',
      chequeNumber: (document.getElementById('cheque-number')?.value || '').trim(),
      chequeBank: (document.getElementById('cheque-bank')?.value || '').trim(),
      chequeImage: this.currentChequeImage || ''
    };
  }

  validateChequeDetails(details) {
    if (!details.chequeDate || !details.chequeNumber || !details.chequeBank) {
      alert('Please fill cheque date, cheque number, and bank.');
      return false;
    }
    return true;
  }

  getBankDetails() {
    const method = document.getElementById('payment-method')?.value || 'cash';
    if (method !== 'bank') {
      return {
        bankDate: '',
        bankName: '',
        bank: '',
        receiptImage: ''
      };
    }

    const bankName = (document.getElementById('bank-name-input')?.value || '').trim();
    return {
      bankDate: document.getElementById('bank-deposit-date')?.value || new Date().toISOString().slice(0, 10),
      bankName,
      bank: bankName,
      receiptImage: this.currentBankReceipt || ''
    };
  }

  validateBankDetails(details) {
    const bankName = String(details.bankName || details.bank || '').trim();
    if (!bankName) {
      alert('Please enter bank name for bank transfer.');
      return false;
    }
    return true;
  }

  mapItemsForSave() {
    return this.items.map((i) => ({
      productId: i.productId !== null && i.productId !== undefined ? Number(i.productId) : null,
      name: (i.name || '').trim(),
      qty: Math.max(0.01, parseFloat(i.qty) || 1),
      unit: i.unit || 'pcs',
      price: Money.round(i.price),
      costPrice: Money.round(i.costPrice)
    }));
  }

  getInvalidItems(items) {
    return items.filter((i) => !i.name || i.price <= 0);
  }

  getUnmatchedInventoryItems(items) {
    return items.filter((item) => {
      const product = this.getProductById(item.productId) || this.getProductByName(item.name);
      return !product;
    });
  }

  buildQtyMap(items) {
    const map = new Map();
    items.forEach((item) => {
      const key = this.itemKey(item);
      if (!key || key === 'name:') return;
      if (!map.has(key)) {
        map.set(key, { qty: 0, itemRef: item });
      }
      map.get(key).qty += Math.max(0, parseFloat(item.qty) || 0);
    });
    return map;
  }

  buildStockDelta(previousItems, nextItems) {
    const prevMap = this.buildQtyMap(previousItems || []);
    const nextMap = this.buildQtyMap(nextItems || []);
    const keys = new Set([...prevMap.keys(), ...nextMap.keys()]);
    const deltas = [];

    keys.forEach((key) => {
      const prevQty = prevMap.get(key)?.qty || 0;
      const nextQty = nextMap.get(key)?.qty || 0;
      const delta = nextQty - prevQty;
      if (delta === 0) return;

      const ref = nextMap.get(key)?.itemRef || prevMap.get(key)?.itemRef || {};
      deltas.push({
        productId: ref.productId !== undefined ? ref.productId : null,
        name: ref.name || '',
        qty: Math.abs(delta),
        direction: delta > 0 ? 'deduct' : 'add'
      });
    });

    return deltas;
  }

  validateStockDelta(deltas) {
    const errors = [];
    deltas.forEach((entry) => {
      if (entry.direction !== 'deduct') return;

      const product = this.getProductById(entry.productId) || this.getProductByName(entry.name);
      if (!product) return;

      const currentStock = parseFloat(product.stock) || 0;
      if (currentStock < entry.qty) {
        errors.push(`${product.name}: available ${currentStock}, required ${entry.qty}`);
      }
    });
    return errors;
  }

  async applyStockDelta(deltas) {
    const toDeduct = deltas
      .filter((d) => d.direction === 'deduct')
      .map((d) => ({ productId: d.productId, name: d.name, qty: d.qty }));
    const toAdd = deltas
      .filter((d) => d.direction === 'add')
      .map((d) => ({ productId: d.productId, name: d.name, qty: d.qty }));

    if (toDeduct.length > 0) await window.db.deductStock(toDeduct);
    if (toAdd.length > 0) await window.db.addBackStock(toAdd);
  }

  async setEditMode(bill) {
    this.editBillId = Number(bill.id) || bill.id;
    this.editOriginalBill = bill;

    document.getElementById('btn-generate-bill').innerText = 'Update Bill';
    document.getElementById('btn-cancel-edit')?.classList.remove('hidden');

    document.getElementById('customer-name').value = bill.customerName || '';
    document.getElementById('customer-phone').value = bill.customerPhone || '';
    document.getElementById('customer-address').value = bill.customerAddress || '';
    const openingInput = document.getElementById('customer-opening-balance');
    if (openingInput) openingInput.value = bill.customerOpeningBalance > 0 ? bill.customerOpeningBalance : '';
    const existingPayments = this.getBillPayments(bill);
    const chequePayment = existingPayments.find((payment) => payment.method === 'cheque');
    const hasChequeDetails = Boolean(
      chequePayment?.chequeDate || chequePayment?.chequeNumber || chequePayment?.chequeBank
      || bill.chequeDate || bill.chequeNumber || bill.chequeBank
    );
    const bankPayment = existingPayments.find((payment) => payment.method === 'bank');
    const hasBankDetails = Boolean(
      bankPayment?.bankDate || bankPayment?.bankName || bankPayment?.bank
      || bill.bankDate || bill.bankName || bill.bank
    );
    const shouldUseSplit = Array.isArray(bill.payments) && bill.payments.length > 1;
    let defMethod = 'cash';
    if (shouldUseSplit) {
      defMethod = existingPayments[0]?.method || 'cash';
    } else if (bill.paymentMethod && bill.paymentMethod !== 'multiple') {
      defMethod = bill.paymentMethod;
    } else if (hasChequeDetails) {
      defMethod = 'cheque';
    } else if (hasBankDetails) {
      defMethod = 'bank';
    }
    document.getElementById('payment-method').value = defMethod;
    const billRecAmount = Number(bill.receivedAmount || 0);
    document.getElementById('received-amount').value = billRecAmount > 0 ? billRecAmount : '';
    const billChqAmount = Number(
      chequePayment?.chequeAmount
      || chequePayment?.amount
      || bill.chequeAmount
      || (bill.paymentMethod === 'cheque' ? bill.receivedAmount : 0)
      || 0
    );
    document.getElementById('cheque-amount').value = billChqAmount > 0 ? billChqAmount : '';
    document.getElementById('cheque-date').value = chequePayment?.chequeDate || bill.chequeDate || '';
    document.getElementById('cheque-number').value = chequePayment?.chequeNumber || bill.chequeNumber || '';
    document.getElementById('cheque-bank').value = chequePayment?.chequeBank || bill.chequeBank || '';
    const chequeImage = chequePayment?.chequeImage || bill.chequeImage || '';
    this.setChequeImage(chequeImage);

    // Bank transfer details
    const bankDepositDate = bankPayment?.bankDate || bill.bankDate || new Date().toISOString().slice(0, 10);
    const bankName = bankPayment?.bankName || bankPayment?.bank || bill.bankName || bill.bank || '';
    const bankReceipt = bankPayment?.receiptImage || bill.receiptImage || '';
    const bankDateEl = document.getElementById('bank-deposit-date');
    if (bankDateEl) bankDateEl.value = bankDepositDate;
    const bankNameEl = document.getElementById('bank-name-input');
    if (bankNameEl) bankNameEl.value = bankName;
    this.setBankReceiptImage(bankReceipt);

    if (shouldUseSplit) this.enableSplitPayments(existingPayments);
    else this.disableSplitPayments();

    this.items = (bill.items || []).map((item) => ({
      id: Date.now().toString() + Math.random().toString(36).slice(2, 5),
      productId: item.productId !== undefined ? item.productId : (this.getProductByName(item.name)?.id || null),
      name: item.name || '',
      qty: Math.max(0.01, parseFloat(item.qty) || 1),
      unit: item.unit || 'pcs',
      price: Number(item.price) || 0,
      costPrice: Number(item.costPrice || 0),
      collapsed: false
    }));
    if (this.items.length === 0) this.addItem();
    else this.renderItems();

    this.toggleChequeDetails();
    this.updatePaymentSummary();
    this.renderOutstandingHint(document.getElementById('customer-name').value || '');
    this.currentStep = 2;
    this.renderCurrentStep();
    const navPromise = window.app.navigate('billing');
    if (navPromise && typeof navPromise.then === 'function') {
      navPromise.then(() => {
        this.renderOutstandingHint(document.getElementById('customer-name').value || '');
      });
    }
  }

  cancelEditMode() {
    this.editBillId = null;
    this.editOriginalBill = null;
    document.getElementById('btn-generate-bill').innerText = 'Generate & Share Bill';
    document.getElementById('btn-cancel-edit')?.classList.add('hidden');
    this.resetForm();
  }

  resetForm() {
    // A saved or cancelled bill must not come back as a draft.
    window.drafts?.clear('billing');
    this.items = [];
    document.getElementById('customer-name').value = '';
    document.getElementById('customer-phone').value = '';
    document.getElementById('customer-address').value = '';
    const openingInput = document.getElementById('customer-opening-balance');
    if (openingInput) openingInput.value = '';
    document.getElementById('received-amount').value = '';
    document.getElementById('payment-method').value = 'cash';
    document.getElementById('payment-method').disabled = false;
    this.disableSplitPayments();
    document.getElementById('cheque-amount').value = '';
    document.getElementById('cheque-date').value = '';
    document.getElementById('cheque-number').value = '';
    document.getElementById('cheque-bank').value = '';
    this.setChequeImage('');
    const bankDepDate = document.getElementById('bank-deposit-date');
    if (bankDepDate) bankDepDate.value = new Date().toISOString().slice(0, 10);
    const bankNameInput = document.getElementById('bank-name-input');
    if (bankNameInput) bankNameInput.value = '';
    this.setBankReceiptImage('');
    this.toggleChequeDetails();
    this.addItem();
    const saveAdvChk = document.getElementById('save-as-advance-check');
    if (saveAdvChk) saveAdvChk.checked = false;
    this.renderOutstandingHint('');
    this.updatePaymentSummary();
    this.currentStep = 1;
    this.renderCurrentStep();
    window.drafts?.clear('billing');
  }

  async generateBill() {
    if (this._saving) return;
    const isEdit = Boolean(this.editBillId);
    return await window.app.withLoading(
      () => this._generateBillInternal(),
      isEdit ? 'Updating bill...' : 'Saving bill...',
      'Updating stock and invoice records'
    );
  }

  async _generateBillInternal() {
    if (this._saving) return;
    this._saving = true;
    const _genBtn = document.getElementById('btn-generate-bill');
    if (_genBtn) _genBtn.disabled = true;
    try {
    try {
      await this.refreshProducts();
    } catch (error) {
      console.error('Failed to refresh products before saving bill:', error);
      alert('Unable to refresh product data. Please reload and try again.');
      return;
    }
    const mappedItems = this.mapItemsForSave();
    const invalidItems = this.getInvalidItems(mappedItems);
    if (invalidItems.length > 0) {
      alert('Please fill valid product names and prices.');
      return;
    }

    // Only enforce active-inventory check for NEW bills.
    // When editing, the product may have been archived after the original bill
    // was created — that should not block editing it.
    if (!this.editBillId) {
      const unmatchedItems = this.getUnmatchedInventoryItems(mappedItems);
      if (unmatchedItems.length > 0) {
        const names = unmatchedItems.map((item) => item.name || 'Unnamed item').join('\n');
        alert(`These items are not in active inventory:\n${names}\n\nAdd them in Inventory first, then create the bill.`);
        return;
      }
    }

    let customerName = document.getElementById('customer-name').value.trim();
    if (!customerName) customerName = 'Walk-in Customer';

    const customerPhone = document.getElementById('customer-phone').value.trim();
    const customerAddress = document.getElementById('customer-address').value.trim();
    const payments = this.normalizePaymentRowsForSave();
    if (!this.validatePaymentRows(payments)) return;
    const primaryPayment = this.getPrimaryPaymentFields(payments);
    const paymentMethod = primaryPayment.paymentMethod;
    const markAsCredit = primaryPayment.markAsCredit;
    const chequeDetails = {
      chequeAmount: primaryPayment.chequeAmount,
      chequeDate: primaryPayment.chequeDate,
      chequeNumber: primaryPayment.chequeNumber,
      chequeBank: primaryPayment.chequeBank,
      chequeImage: primaryPayment.chequeImage || ''
    };
    const bankDetails = {
      bankDate: primaryPayment.bankDate || '',
      bankName: primaryPayment.bankName || primaryPayment.bank || '',
      bank: primaryPayment.bankName || primaryPayment.bank || '',
      receiptImage: primaryPayment.receiptImage || ''
    };

    const receivedAmount = payments.reduce((sum, payment) => (
      this.isPaymentReceivedNow(payment) ? Money.add(sum, payment.amount) : sum
    ), 0);
    const total = Money.round(this.currentTotal);
    const customerKey = this.normalizeCustomerName(customerName);
    const rawOpeningInput = document.getElementById('customer-opening-balance')?.value;
    const hasInputOpening = rawOpeningInput !== '' && rawOpeningInput !== undefined && !isNaN(parseFloat(rawOpeningInput));
    const inputOpening = hasInputOpening ? Money.clampZero(parseFloat(rawOpeningInput) || 0) : undefined;
    const existingOpening = (customerKey && this.customerOpeningMap)
      ? Money.clampZero(this.customerOpeningMap.get(customerKey) || 0)
      : 0;
    const customerOpeningBalance = inputOpening !== undefined
      ? inputOpening
      : existingOpening;

    let previousDue = 0;
    if (this.editBillId) {
      const isEditingSameCustomer = Boolean(
        this.editOriginalBill &&
        this.normalizeCustomerName(this.editOriginalBill.customerName) === customerKey
      );
      if (isEditingSameCustomer) {
        const allBills = await window.db.getBills();
        const oldBillId = Number(this.editBillId);
        const oldTimestamp = this.editOriginalBill.timestamp || 0;
        let priorSum = customerOpeningBalance || 0;

        (allBills || []).forEach((b) => {
          if (b.billStatus && b.billStatus !== 'active') return;
          if (Number(b.id) === oldBillId) return;
          if (this.normalizeCustomerName(b.customerName) !== customerKey) return;

          const bTimestamp = b.timestamp || 0;
          const isBefore = (oldTimestamp && bTimestamp)
            ? bTimestamp < oldTimestamp
            : Number(b.id) < oldBillId;

          if (isBefore) {
            const bTotal = Money.round(b.total);
            const bReceived = Money.round(b.receivedAmount || 0);
            const bBal = typeof b.balanceAmount === 'number'
              ? Money.clampZero(b.balanceAmount)
              : Money.clampZero(Money.subtract(bTotal, bReceived));
            if (Money.isPositive(bBal)) {
              priorSum = Money.add(priorSum, bBal);
            }
          }
        });
        previousDue = priorSum;
      } else {
        previousDue = (customerKey && this.customerOutstandingMap)
          ? Money.clampZero(this.customerOutstandingMap.get(customerKey) || 0)
          : 0;
      }
    } else {
      const mapOutstanding = (customerKey && this.customerOutstandingMap)
        ? Money.clampZero(this.customerOutstandingMap.get(customerKey) || 0)
        : 0;
      previousDue = Money.isPositive(mapOutstanding) ? mapOutstanding : customerOpeningBalance;
    }

    const balanceAmount = Money.clampZero(Money.subtract(total, receivedAmount));
    let changeAmount = Money.clampZero(Money.subtract(receivedAmount, total));
    const paymentStatus = Money.isPositive(balanceAmount) ? 'due' : 'paid';

    const saveAsAdvanceCheck = document.getElementById('save-as-advance-check');
    const isSaveAsAdvance = Boolean(saveAsAdvanceCheck && saveAsAdvanceCheck.checked && Money.isPositive(changeAmount));
    const advanceCredited = isSaveAsAdvance ? changeAmount : 0;
    if (isSaveAsAdvance) {
      changeAmount = 0;
    }

    const advanceUsed = payments.reduce((sum, p) => (
      String(p.method || '').toLowerCase() === 'advance' ? Money.add(sum, Money.clampZero(p.amount || 0)) : sum
    ), 0);

    const nextBill = {
      customerName,
      customerPhone,
      customerAddress,
      items: mappedItems,
      total,
      previousDue,
      dueAmount: previousDue,
      customerOpeningBalance,
      paymentMethod,
      markAsCredit,
      payments,
      ...chequeDetails,
      chequeStatus: primaryPayment.chequeStatus,
      chequeImage: primaryPayment.chequeImage || '',
      ...bankDetails,
      receiptImage: primaryPayment.receiptImage || '',
      receivedAmount,
      balanceAmount,
      changeAmount,
      advanceCredited,
      paymentStatus,
      billStatus: 'active',
      date: new Date().toISOString().slice(0, 10),
      time: new Date().toLocaleTimeString()
    };
    let persistedBill = null;

    if (this.editBillId) {
      const oldBill = await window.db.getBillById(this.editBillId);
      if (!oldBill || (oldBill.billStatus || 'active') !== 'active') {
        alert('Only active bills can be edited.');
        this.cancelEditMode();
        return;
      }

      const deltas = this.buildStockDelta(oldBill.items || [], mappedItems);
      const stockErrors = this.validateStockDelta(deltas);
      if (stockErrors.length > 0) {
        alert(`Insufficient stock:\n${stockErrors.join('\n')}`);
        return;
      }

      nextBill.billNumber = oldBill.billNumber || oldBill.id;
      nextBill.date = oldBill.date || nextBill.date;
      nextBill.time = oldBill.time || nextBill.time;
      nextBill.timestamp = oldBill.timestamp || Date.now();

      const oldReceived = Money.round(oldBill.receivedAmount || 0);
      const receivedDiff = Money.subtract(receivedAmount, oldReceived);
      const collectionLog = Money.toCents(receivedDiff) !== 0
        ? {
          billId: this.editBillId,
          customerName,
          amount: receivedDiff,
          method: paymentMethod,
          payments,
          action: 'bill_edit_adjustment',
          direction: receivedDiff > 0 ? 'increase' : 'decrease',
          beforeReceived: oldReceived,
          afterReceived: receivedAmount
        }
        : null;

      try {
        persistedBill = await window.db.updateBillWithStockAndCollectionLog({
          billId: this.editBillId,
          updates: nextBill,
          stockDeltas: deltas,
          collectionLog,
          auditLog: {
            action: 'bill_update',
            entity: 'bill',
            details: { customerName, total, receivedAmount }
          }
        });
      } catch (error) {
        console.error('Failed to update bill:', error);
        alert(error?.message || 'Failed to update bill. No changes were saved.');
        return;
      }
    } else {
      const deltas = this.buildStockDelta([], mappedItems);
      const stockErrors = this.validateStockDelta(deltas);
      if (stockErrors.length > 0) {
        alert(`Insufficient stock:\n${stockErrors.join('\n')}`);
        return;
      }

      try {
        persistedBill = await window.db.saveBillWithStockAndCollectionLog({
          bill: nextBill,
          stockDeltas: deltas,
          collectionLog: this.buildCollectionLogsForPayments(payments, customerName, 0),
          auditLog: {
            action: 'bill_create',
            entity: 'bill',
            details: { customerName, total, receivedAmount, paymentMethod }
          }
        });
      } catch (error) {
        console.error('Failed to save bill:', error);
        alert(error?.message || 'Failed to save bill. Please try again.');
        return;
      }
    }
    window.share.currentBill = persistedBill;

    let postSaveWarning = '';
    try {
      if (customerName.toLowerCase() !== 'walk-in customer') {
        const openingToSave = inputOpening !== undefined ? customerOpeningBalance : undefined;
        const netCreditAdjustment = Money.subtract(advanceCredited, advanceUsed);
        await window.db.upsertCustomerByName(customerName, customerPhone, customerAddress, openingToSave, netCreditAdjustment);
      }
      await this.loadCustomerDirectory();
      await this.loadOutstandingDirectory();
      this.cancelEditMode();

      const refreshTasks = [];
      if (window.inventory) refreshTasks.push(window.inventory.render());
      if (window.historyView && window.app.currentPage === 'history') refreshTasks.push(window.historyView.render());
      if (window.collectionPage && window.app.currentPage === 'collection') refreshTasks.push(window.collectionPage.render());
      if (window.customersPage && window.app.currentPage === 'customers') refreshTasks.push(window.customersPage.render());
      if (window.reportsView && window.app.currentPage === 'reports') refreshTasks.push(window.reportsView.render());

      const refreshResults = await Promise.allSettled(refreshTasks);
      if (refreshResults.some((result) => result.status === 'rejected')) {
        console.error('One or more post-save UI refresh operations failed:', refreshResults);
        postSaveWarning = 'Bill was saved, but some screens did not refresh. Please reload the app.';
      }
    } catch (error) {
      console.error('Post-save billing refresh failed:', error);
      postSaveWarning = 'Bill was saved, but app data did not fully refresh. Please reload the app.';
    }

    app.openModal('share-modal');
    if (postSaveWarning) alert(postSaveWarning);
    } finally {
      this._saving = false;
      if (_genBtn) _genBtn.disabled = false;
    }
  }
}

window.billing = new Billing();













