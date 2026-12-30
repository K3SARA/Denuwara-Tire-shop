// Finds customer bills, payments collected on existing bills, supplier purchases
// and supplier payments that were saved only in this browser's
// own storage (for example while the server was asleep and the app fell back
// to device storage) and lets the user upload them to the server.
class LocalRecovery {
  constructor() {
    this.found = null;
    this.running = false;
  }

  norm(value) {
    return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
  }

  money(value) {
    return Math.round((Number(value) || 0) * 100) / 100;
  }

  purchaseKey(p, supplierName) {
    return `pur|${this.norm(supplierName)}|${String(p.invoiceNumber || '').trim()}|${p.date || ''}|${this.money(p.totalAmount)}`;
  }

  billKey(b) {
    return `bill|${this.norm(b.customerName)}|${b.billNumber || ''}|${b.date || ''}|${this.money(b.total)}`;
  }

  billPaymentKey(row) {
    return row.id ? `id|${row.id}` : `${this.norm(row.method || 'cash')}|${this.money(row.amount)}|${row.timestamp || ''}`;
  }

  paymentKey(p, supplierName) {
    return `pay|${this.norm(supplierName)}|${p.date || ''}|${this.money(p.amount)}|${this.norm(p.method || 'cash')}`;
  }

  // Opens this browser's own database without touching the server connection.
  async openLocal() {
    if (!window.Database || typeof indexedDB === 'undefined') return null;
    const local = new window.Database();
    await local.init();
    return local;
  }

  async scan() {
    const empty = { bills: [], collections: [], purchases: [], payments: [] };
    if (!window.db || !window.db.remote) return empty;
    const local = await this.openLocal();
    if (!local) return empty;

    let localSuppliers;
    let localPurchases;
    let localPayments;
    let localBills;
    let localLogs;
    try {
      [localSuppliers, localPurchases, localPayments, localBills, localLogs] = await Promise.all([
        local.getSuppliers(), local.getPurchases(), local.getSupplierPayments(), local.getBills(), local.getCollectionLogs()
      ]);
    } finally {
      if (local.db) local.db.close();
    }
    localSuppliers = localSuppliers || [];
    localPurchases = localPurchases || [];
    localPayments = localPayments || [];
    // Voided or cancelled bills are not worth bringing back.
    localBills = (localBills || []).filter((b) => (b.billStatus || 'active') === 'active');
    localLogs = localLogs || [];
    if (!localPurchases.length && !localPayments.length && !localBills.length) return empty;

    const [serverSuppliers, serverPurchases, serverPayments, serverBills] = await Promise.all([
      window.db.getSuppliers(), window.db.getPurchases(), window.db.getSupplierPayments(), window.db.getBills()
    ]);

    // A bill counts as already on the server when one has the same timestamp
    // (the same bill, even if edited since) or the same number, customer,
    // date and total.
    const billStamps = new Set();
    const billKeys = new Set();
    (serverBills || []).forEach((b) => {
      if (b.timestamp) billStamps.add(Number(b.timestamp));
      billKeys.add(this.billKey(b));
    });
    const bills = localBills
      .filter((b) => !(b.timestamp && billStamps.has(Number(b.timestamp))) && !billKeys.has(this.billKey(b)))
      .map((b) => ({ ...b, logs: localLogs.filter((l) => l.billId !== undefined && Number(l.billId) === Number(b.id)) }));

    // Payments collected on this device against bills that are on the server:
    // a payment row on the device's copy of the bill that the server's copy
    // does not have. Only rows written by a collection (they have a matching
    // collection log) count, so changes made by editing a bill are left alone.
    const serverByStamp = new Map();
    const serverByKey = new Map();
    (serverBills || []).forEach((b) => {
      if (b.timestamp) serverByStamp.set(Number(b.timestamp), b);
      serverByKey.set(this.billKey(b), b);
    });
    const collectionLogByPaymentId = new Map();
    localLogs.forEach((l) => {
      if (l.paymentId && l.action === 'collection') collectionLogByPaymentId.set(String(l.paymentId), l);
    });
    const collections = [];
    localBills.forEach((lb) => {
      const sb = (lb.timestamp && serverByStamp.get(Number(lb.timestamp))) || serverByKey.get(this.billKey(lb));
      if (!sb || (sb.billStatus || 'active') !== 'active') return;
      const onServer = new Set((Array.isArray(sb.payments) ? sb.payments : []).map((r) => this.billPaymentKey(r)));
      (Array.isArray(lb.payments) ? lb.payments : []).forEach((row) => {
        if (!row || !row.id || onServer.has(this.billPaymentKey(row))) return;
        const log = collectionLogByPaymentId.get(String(row.id));
        if (!log || !(this.money(row.amount) > 0)) return;
        const serverDue = this.money(typeof sb.balanceAmount === 'number' ? sb.balanceAmount : (Number(sb.total) || 0) - (Number(sb.receivedAmount) || 0));
        collections.push({
          row,
          serverBillId: sb.id,
          serverBillNumber: sb.billNumber || sb.id,
          customerName: sb.customerName || lb.customerName || 'Walk-in Customer',
          date: row.date || log.date || (row.timestamp ? new Date(Number(row.timestamp)).toISOString().slice(0, 10) : ''),
          timestamp: Number(row.timestamp || log.timestamp) || 0,
          amount: this.money(row.amount),
          method: this.norm(row.method || 'cash') || 'cash',
          serverDue: Math.max(0, serverDue)
        });
      });
    });

    const localNameById = new Map(localSuppliers.map((s) => [Number(s.id), s.name]));
    const serverNameById = new Map((serverSuppliers || []).map((s) => [Number(s.id), s.name]));
    const localName = (r) => localNameById.get(Number(r.supplierId)) || r.supplierName || '';
    const serverName = (r) => serverNameById.get(Number(r.supplierId)) || r.supplierName || '';

    // A record counts as already on the server when it is the same record
    // (same supplier and timestamp), the same bill number from the same
    // supplier, or has the same details.
    const purStamps = new Set();
    const purInvoices = new Set();
    const purKeys = new Set();
    (serverPurchases || []).forEach((p) => {
      const name = this.norm(serverName(p));
      if (p.timestamp) purStamps.add(`${name}|${p.timestamp}`);
      if (p.created_at) purStamps.add(`${name}|${p.created_at}`);
      const inv = String(p.invoiceNumber || '').trim();
      if (inv) purInvoices.add(`${name}|${inv}`);
      purKeys.add(this.purchaseKey(p, serverName(p)));
    });

    const payStamps = new Set();
    const payKeys = new Set();
    (serverPayments || []).forEach((p) => {
      const name = this.norm(serverName(p));
      if (p.timestamp) payStamps.add(`${name}|${p.timestamp}`);
      payKeys.add(this.paymentKey(p, serverName(p)));
    });

    const purchases = localPurchases.filter((p) => {
      const name = this.norm(localName(p));
      if (!name) return false;
      if (p.timestamp && purStamps.has(`${name}|${p.timestamp}`)) return false;
      if (p.created_at && purStamps.has(`${name}|${p.created_at}`)) return false;
      const inv = String(p.invoiceNumber || '').trim();
      if (inv && purInvoices.has(`${name}|${inv}`)) return false;
      return !purKeys.has(this.purchaseKey(p, localName(p)));
    }).map((p) => ({ ...p, supplierName: localName(p) }));

    const payments = localPayments.filter((p) => {
      const name = this.norm(localName(p));
      if (!name) return false;
      if (p.timestamp && payStamps.has(`${name}|${p.timestamp}`)) return false;
      return !payKeys.has(this.paymentKey(p, localName(p)));
    }).map((p) => ({ ...p, supplierName: localName(p) }));

    const byDateDesc = (a, b) => String(b.date || '').localeCompare(String(a.date || '')) || (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0);
    bills.sort(byDateDesc);
    collections.sort(byDateDesc);
    purchases.sort(byDateDesc);
    payments.sort(byDateDesc);

    const localSupplierByName = new Map(localSuppliers.map((s) => [this.norm(s.name), s]));
    return { bills, collections, purchases, payments, localSupplierByName };
  }

  fingerprint(found) {
    return [
      ...found.bills.map((b) => this.billKey(b)),
      ...found.collections.map((c) => `col|${c.serverBillId}|${this.billPaymentKey(c.row)}`),
      ...found.purchases.map((p) => this.purchaseKey(p, p.supplierName)),
      ...found.payments.map((p) => this.paymentKey(p, p.supplierName))
    ].sort().join('\n');
  }

  // Runs after login. Asks only when it finds records it has not asked about before.
  async autoCheck() {
    try {
      if (window.app && window.app._dbInitPromise) await window.app._dbInitPromise.catch(() => {});
      if (!window.db || !window.db.remote) return;
      const found = await this.scan();
      if (!found.bills.length && !found.collections.length && !found.purchases.length && !found.payments.length) return;
      if (localStorage.getItem('local_recovery_dismissed') === this.fingerprint(found)) return;
      this.show(found);
    } catch (err) {
      console.warn('Device record check failed:', err);
    }
  }

  // From the "Check This Device" button: always reports the result.
  async manualCheck() {
    if (!window.db || !window.db.remote) {
      alert('This app is not connected to the server right now, so there is nothing to compare with.');
      return;
    }
    try {
      const found = await (window.app ? window.app.withLoading(() => this.scan(), 'Checking this device...', 'Comparing with the server') : this.scan());
      if (!found.bills.length && !found.collections.length && !found.purchases.length && !found.payments.length) {
        alert('All bills, bill payments, supplier purchases and supplier payments on this device are already on the server.');
        return;
      }
      this.show(found);
    } catch (err) {
      alert(`Could not check this device: ${err.message || err}`);
    }
  }

  esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  fmt(value) {
    return this.money(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  ensureModal() {
    let modal = document.getElementById('local-recovery-modal');
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = 'local-recovery-modal';
    modal.className = 'modal-overlay';
    modal.innerHTML = `
      <div class="modal-content local-recovery-content">
        <div class="modal-handle"></div>
        <h2 style="margin-bottom: 8px; text-align: center">Records Found Only on This Device</h2>
        <p class="local-recovery-help">These records are saved in this browser but are not on the server, so other devices cannot see them. This can happen if the app was opened while the server was asleep. Untick anything that was deleted on purpose, then upload the rest.</p>
        <div id="local-recovery-list" class="local-recovery-list"></div>
        <label class="local-recovery-stock">
          <input type="checkbox" id="local-recovery-add-stock" />
          <span>Also update inventory stock: take away the quantities sold on these bills and add the purchased quantities. Leave this off if the stock was already corrected by hand.</span>
        </label>
        <button id="btn-local-recovery-upload" type="button" class="btn-primary" style="margin: 14px 0 0; width: 100%">Upload Selected to Server</button>
        <button id="btn-local-recovery-later" type="button" class="btn-primary" style="margin: 10px 0 0; background: none; color: var(--text-main); font-weight: 400; width: 100%">Not Now</button>
      </div>`;
    document.body.appendChild(modal);
    modal.querySelector('#btn-local-recovery-upload').addEventListener('click', () => this.upload());
    modal.querySelector('#btn-local-recovery-later').addEventListener('click', () => {
      if (this.found) localStorage.setItem('local_recovery_dismissed', this.fingerprint(this.found));
      this.close();
    });
    return modal;
  }

  show(found) {
    this.found = found;
    const modal = this.ensureModal();
    const list = modal.querySelector('#local-recovery-list');
    const rows = [];
    if (found.bills.length) {
      rows.push(`<div class="local-recovery-group">Customer bills (${found.bills.length})</div>`);
      found.bills.forEach((b, i) => {
        rows.push(`<label class="local-recovery-row">
          <input type="checkbox" data-kind="bill" data-index="${i}" checked />
          <span class="lr-main"><strong>${this.esc(b.customerName || 'Walk-in Customer')}</strong><small>${this.esc(b.date)} · Bill #${this.esc(b.billNumber || '-')} · ${(b.items || []).length} item(s)${Number(b.balanceAmount) > 0 ? ` · due Rs. ${this.fmt(b.balanceAmount)}` : ''}</small></span>
          <span class="lr-amount">Rs. ${this.fmt(b.total)}</span>
        </label>`);
      });
    }
    if (found.collections.length) {
      rows.push(`<div class="local-recovery-group">Payments collected on existing bills (${found.collections.length})</div>`);
      found.collections.forEach((c, i) => {
        // A bill already fully paid on the server may have had this payment
        // entered again there, so it starts unticked.
        const paidOnServer = !(c.serverDue > 0);
        const note = paidOnServer
          ? ' · <span class="lr-warn">bill already fully paid on server</span>'
          : ` · due on server Rs. ${this.fmt(c.serverDue)}`;
        rows.push(`<label class="local-recovery-row">
          <input type="checkbox" data-kind="collection" data-index="${i}" ${paidOnServer ? '' : 'checked'} />
          <span class="lr-main"><strong>${this.esc(c.customerName)}</strong><small>${this.esc(c.date)} · ${this.esc(c.method)} · Bill #${this.esc(c.serverBillNumber)}${note}</small></span>
          <span class="lr-amount">Rs. ${this.fmt(c.amount)}</span>
        </label>`);
      });
    }
    if (found.purchases.length) {
      rows.push(`<div class="local-recovery-group">Purchase bills (${found.purchases.length})</div>`);
      found.purchases.forEach((p, i) => {
        rows.push(`<label class="local-recovery-row">
          <input type="checkbox" data-kind="purchase" data-index="${i}" checked />
          <span class="lr-main"><strong>${this.esc(p.supplierName)}</strong><small>${this.esc(p.date)} · #${this.esc(p.invoiceNumber || '-')} · ${(p.items || []).length} item(s)</small></span>
          <span class="lr-amount">Rs. ${this.fmt(p.totalAmount)}</span>
        </label>`);
      });
    }
    if (found.payments.length) {
      rows.push(`<div class="local-recovery-group">Supplier payments (${found.payments.length})</div>`);
      found.payments.forEach((p, i) => {
        rows.push(`<label class="local-recovery-row">
          <input type="checkbox" data-kind="payment" data-index="${i}" checked />
          <span class="lr-main"><strong>${this.esc(p.supplierName)}</strong><small>${this.esc(p.date)} · ${this.esc(p.method || 'cash')}${p.reference ? ` · ${this.esc(p.reference)}` : ''}</small></span>
          <span class="lr-amount">Rs. ${this.fmt(p.amount)}</span>
        </label>`);
      });
    }
    list.innerHTML = rows.join('');
    modal.querySelector('#local-recovery-add-stock').checked = false;
    if (window.app) window.app.openModal('local-recovery-modal');
    else modal.classList.add('active');
  }

  close() {
    if (window.app) window.app.closeModal('local-recovery-modal');
    else document.getElementById('local-recovery-modal')?.classList.remove('active');
  }

  async serverSupplierId(name, cache) {
    const key = this.norm(name);
    if (cache.has(key)) return cache.get(key);
    const suppliers = await window.db.getSuppliers();
    let match = (suppliers || []).find((s) => this.norm(s.name) === key);
    if (!match) {
      // The supplier itself exists only on this device: create it on the server.
      const src = this.found.localSupplierByName.get(key) || {};
      const res = await window.db.addSupplier(name, src.phone || '', src.address || '', src.contactPerson || '', src.bankDetails || '', src.openingBalance || 0);
      if (!res || !res.ok) throw new Error((res && res.error) || `Could not add supplier ${name}.`);
      match = { id: res.id, name };
    }
    const entry = { id: Number(match.id), name: match.name };
    cache.set(key, entry);
    return entry;
  }

  async upload() {
    if (this.running || !this.found) return;
    const modal = this.ensureModal();
    const picked = [...modal.querySelectorAll('#local-recovery-list input[type="checkbox"]:checked')];
    if (!picked.length) {
      alert('Nothing is selected.');
      return;
    }
    const addStock = modal.querySelector('#local-recovery-add-stock').checked;
    this.running = true;
    const done = { bills: 0, collections: 0, purchases: 0, payments: 0 };
    const renumbered = [];
    const failed = [];
    const cache = new Map();

    const run = async () => {
      // Oldest first: bills, then purchases, then payments, so payments land on the right balance.
      const bills = picked.filter((el) => el.dataset.kind === 'bill').map((el) => this.found.bills[Number(el.dataset.index)]).reverse();
      for (const b of bills) {
        try {
          const { id: localId, logs, ...billData } = b;
          const items = billData.items || [];
          const stockDeltas = (addStock && window.billing && typeof window.billing.buildStockDelta === 'function')
            ? window.billing.buildStockDelta([], items)
            : [];
          const collectionLog = (logs || []).map(({ id, billId, billNumber, ...log }) => log);
          const saved = await window.db.saveBillWithStockAndCollectionLog({
            bill: { ...billData, recoveredFromDevice: true, originalBillNumber: billData.billNumber },
            stockDeltas,
            collectionLog,
            keepTimestamp: true,
            auditLog: {
              action: 'bill_recovered_from_device',
              entity: 'bill',
              details: { customerName: billData.customerName, total: billData.total, originalBillNumber: billData.billNumber }
            }
          });
          if (!saved) throw new Error('Save failed');
          if (String(saved.billNumber) !== String(billData.billNumber)) {
            renumbered.push(`#${billData.billNumber} (${billData.customerName || 'Walk-in'}, ${billData.date}) is now #${saved.billNumber}`);
          }
          const name = String(billData.customerName || '').trim();
          if (name && name.toLowerCase() !== 'walk-in customer') {
            const advanceUsed = (billData.payments || []).reduce((sum, p) => (
              String(p.method || '').toLowerCase() === 'advance' ? sum + (Number(p.amount) || 0) : sum
            ), 0);
            const creditAdjustment = this.money((Number(billData.advanceCredited) || 0) - advanceUsed);
            await window.db.upsertCustomerByName(name, billData.customerPhone || '', billData.customerAddress || '', undefined, creditAdjustment);
          }
          done.bills += 1;
        } catch (err) {
          failed.push(`Bill #${b.billNumber || '-'} ${b.customerName || ''} (${b.date}): ${err.message || err}`);
        }
      }

      const collections = picked.filter((el) => el.dataset.kind === 'collection').map((el) => this.found.collections[Number(el.dataset.index)]).reverse();
      for (const c of collections) {
        try {
          const row = { ...c.row, date: c.row.date || c.date };
          const chequeDetails = c.method === 'cheque'
            ? { chequeNumber: row.chequeNumber || '', chequeDate: row.chequeDate || '', chequeBank: row.chequeBank || '', chequeImage: row.chequeImage || '' }
            : {};
          const bankDetails = c.method === 'bank'
            ? { bankDate: row.bankDate || '', bankName: row.bankName || row.bank || '', receiptImage: row.receiptImage || '' }
            : {};
          await window.db.collectBillPaymentAtomic({
            billId: c.serverBillId,
            amount: c.amount,
            method: c.method,
            chequeDetails,
            bankDetails,
            payment: row,
            auditLog: {
              action: 'bill_payment_recovered_from_device',
              entity: 'bill',
              details: { customerName: c.customerName, amount: c.amount, method: c.method, date: row.date }
            }
          });
          done.collections += 1;
        } catch (err) {
          failed.push(`Payment Rs. ${this.fmt(c.amount)} on Bill #${c.serverBillNumber} (${c.date}): ${err.message || err}`);
        }
      }

      const purchases = picked.filter((el) => el.dataset.kind === 'purchase').map((el) => this.found.purchases[Number(el.dataset.index)]).reverse();
      const payments = picked.filter((el) => el.dataset.kind === 'payment').map((el) => this.found.payments[Number(el.dataset.index)]).reverse();

      for (const p of purchases) {
        try {
          const supplier = await this.serverSupplierId(p.supplierName, cache);
          const notes = String(p.notes || '').trim();
          const res = await window.db.addPurchase({
            invoiceNumber: p.invoiceNumber,
            supplierId: supplier.id,
            supplierName: supplier.name,
            date: p.date,
            timestamp: p.timestamp,
            items: p.items || [],
            totalAmount: p.totalAmount,
            paidAmount: p.paidAmount,
            paymentMethod: p.paymentMethod,
            notes: notes ? `${notes} [Recovered from device]` : '[Recovered from device]',
            autoUpdateStock: addStock
          });
          if (!res || !res.ok) throw new Error((res && res.error) || 'Save failed');
          done.purchases += 1;
        } catch (err) {
          failed.push(`${p.supplierName} #${p.invoiceNumber || '-'} (${p.date}): ${err.message || err}`);
        }
      }

      for (const p of payments) {
        try {
          const supplier = await this.serverSupplierId(p.supplierName, cache);
          const chequeDetails = p.method === 'cheque'
            ? { chequeNo: p.chequeNo || '', chequeDate: p.chequeDate || '', bank: p.bank || '' }
            : {};
          const res = await window.db.addSupplierPayment({
            supplierId: supplier.id,
            amount: p.amount,
            method: p.method || 'cash',
            chequeDetails,
            reference: p.reference ? `${p.reference} [Recovered]` : '[Recovered from device]',
            date: p.date
          });
          if (!res || !res.ok) throw new Error((res && res.error) || 'Save failed');
          done.payments += 1;
        } catch (err) {
          failed.push(`Payment ${p.supplierName} ${p.date} Rs. ${this.fmt(p.amount)}: ${err.message || err}`);
        }
      }

      if (done.purchases || done.payments) {
        await window.db.recalculateSupplierBalances().catch(() => {});
      }
      if (done.bills || done.collections || done.purchases || done.payments) {
        await window.db.addAuditLog({
          action: 'device_records_recovered',
          entity: 'supplier',
          details: { bills: done.bills, collections: done.collections, purchases: done.purchases, payments: done.payments, addStock, failed: failed.length }
        }).catch(() => {});
      }
    };

    try {
      if (window.app) await window.app.withLoading(run, 'Uploading records...', 'Saving to the server');
      else await run();
    } finally {
      this.running = false;
    }

    this.close();
    localStorage.removeItem('local_recovery_dismissed');
    for (const view of [window.suppliersPage, window.historyView, window.customersPage, window.collectionPage, window.inventory, window.homePage]) {
      if (view && typeof view.render === 'function') {
        try { await view.render(); } catch (err) { console.warn(err); }
      }
    }
    if (window.billing && typeof window.billing.loadOutstandingDirectory === 'function') {
      try { await window.billing.loadCustomerDirectory(); await window.billing.loadOutstandingDirectory(); } catch (err) { console.warn(err); }
    }
    let message = `Uploaded ${done.bills} customer bill(s), ${done.collections} payment(s) on existing bills, ${done.purchases} purchase bill(s) and ${done.payments} supplier payment(s) to the server.`;
    if (renumbered.length) message += `\n\nThese bill numbers were already used on the server, so the bills got new numbers:\n${renumbered.join('\n')}`;
    if (failed.length) message += `\n\nThese could not be uploaded:\n${failed.join('\n')}`;
    alert(message);
  }
}

window.localRecovery = new LocalRecovery();
