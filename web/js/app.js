class App {
  constructor() {
    this.currentPage = 'login';
    this.isReady = false;
    this._readyPromise = null;
    this.theme = localStorage.getItem('lynkbay_theme') || 'light';
    this.applyTheme(this.theme);
    this._loadingCount = 0;
    this._loadingTimeout = null;
    this._buttonsBound = false;
  }

  showLoading(text = 'Loading...', subtext = 'Please wait...') {
    this._loadingCount = (this._loadingCount || 0) + 1;
    const overlay = document.getElementById('global-loading-screen');
    const textEl = document.getElementById('global-loading-text');
    const subtextEl = document.getElementById('global-loading-subtext');

    if (textEl && text) textEl.textContent = text;
    if (subtextEl) {
      subtextEl.textContent = subtext || '';
      subtextEl.style.display = subtext ? 'block' : 'none';
    }

    if (overlay) {
      overlay.classList.remove('hidden');
      requestAnimationFrame(() => {
        overlay.classList.add('show');
      });
    }

    if (this._loadingTimeout) clearTimeout(this._loadingTimeout);
    this._loadingTimeout = setTimeout(() => {
      this.forceHideLoading();
    }, 25000);
  }

  hideLoading() {
    this._loadingCount = Math.max(0, (this._loadingCount || 1) - 1);
    if (this._loadingCount === 0) {
      if (this._loadingTimeout) clearTimeout(this._loadingTimeout);
      const overlay = document.getElementById('global-loading-screen');
      if (overlay) {
        overlay.classList.remove('show');
        setTimeout(() => {
          if (this._loadingCount === 0) {
            overlay.classList.add('hidden');
          }
        }, 210);
      }
    }
  }

  forceHideLoading() {
    this._loadingCount = 0;
    if (this._loadingTimeout) clearTimeout(this._loadingTimeout);
    const overlay = document.getElementById('global-loading-screen');
    if (overlay) {
      overlay.classList.remove('show');
      overlay.classList.add('hidden');
    }
  }

  async withLoading(task, text = 'Loading...', subtext = 'Please wait...') {
    this.showLoading(text, subtext);
    try {
      if (typeof task === 'function') {
        return await task();
      }
      return await task;
    } finally {
      this.hideLoading();
    }
  }

  bindGlobalButtonFeedback() {
    if (this._buttonsBound) return;
    this._buttonsBound = true;

    document.addEventListener('click', (e) => {
      const btn = e.target.closest('button, .btn-primary, .btn-secondary, .btn-tool, .nav-item, .icon-btn, .logout-btn, [role="button"], input[type="button"], input[type="submit"]');
      if (!btn) return;

      if (
        btn.hasAttribute('data-no-loading') ||
        btn.classList.contains('modal-handle') ||
        btn.classList.contains('clear-input-btn') ||
        btn.classList.contains('date-picker-btn') ||
        btn.classList.contains('theme-toggle') ||
        btn.id === 'theme-toggle'
      ) {
        return;
      }

      if (this._loadingCount > 0) return;

      let text = btn.getAttribute('data-loading-text');
      if (!text) {
        const rawText = (btn.textContent || btn.value || '').trim().replace(/\s+/g, ' ');
        if (rawText && rawText.length > 0 && rawText.length < 28 && !/^[0-9+-\s]*$/.test(rawText)) {
          const lower = rawText.toLowerCase();
          if (lower === 'collect') text = 'Recording collection...';
          else if (lower === 'edit' || lower.includes('edit')) text = 'Loading editor...';
          else if (lower === 'save' || lower.includes('save')) text = 'Saving changes...';
          else if (lower === 'delete' || lower.includes('delete')) text = 'Deleting...';
          else if (lower === 'cancel' || lower.includes('cancel')) text = 'Processing...';
          else if (lower === 'print' || lower.includes('print')) text = 'Preparing print...';
          else if (lower.includes('pdf')) text = 'Generating PDF...';
          else if (lower.includes('backup')) text = 'Processing backup...';
          else if (lower.includes('restore')) text = 'Restoring data...';
          else text = `${rawText}...`;
        } else {
          text = 'Loading...';
        }
      }

      const timer = setTimeout(() => {
        if (this._loadingCount === 0) {
          this.showLoading(text, 'Please wait...');
          setTimeout(() => {
            if (this._loadingCount > 0) {
              this.hideLoading();
            }
          }, 450);
        }
      }, 60);

      requestAnimationFrame(() => {
        if (this._loadingCount === 0) {
          clearTimeout(timer);
        }
      });
    }, true);
  }

  bindGlobalDatePicker() {
    if (this._datePickerBound) return;
    this._datePickerBound = true;

    document.addEventListener('click', (e) => {
      const pickerBtn = e.target.closest ? e.target.closest('.date-picker-btn') : null;
      if (pickerBtn && pickerBtn.dataset.pickerFor) {
        e.preventDefault();
        const input = document.getElementById(pickerBtn.dataset.pickerFor);
        if (input) {
          input.focus();
          if (typeof input.showPicker === 'function') {
            try { input.showPicker(); return; } catch (_) {}
          }
        }
        return;
      }

      const dateWrap = e.target.closest ? e.target.closest('.date-picker-wrap') : null;
      if (dateWrap) {
        const input = dateWrap.querySelector('input[type="date"]');
        if (input && typeof input.showPicker === 'function' && e.target !== input) {
          try { input.showPicker(); } catch (_) {}
        }
      }
    });
  }

  async init() {
    this.bindGlobalButtonFeedback();
    this.bindGlobalDatePicker();
    this.bindThemeToggle();
    this.updateThemeToggle();

    // 1. Immediately activate login screen and init auth for instant 0ms startup
    if (window.auth) {
      window.auth.init();
      window.auth.setReadyState(true);
    }
    if (!window.auth?.isAuthenticated) {
      document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
      const loginEl = document.getElementById('login-page');
      if (loginEl) loginEl.classList.add('active');
    }

    // 2. Start background initialization of database and views without blocking login screen
    this._readyPromise = this.initDataAndViews();
    return this._readyPromise;
  }

  async ensureReady() {
    if (this.isReady) return;
    // Always wait for the data connection itself (it may be waiting for a
    // sleeping server to wake); only the page set-up after it is time-limited.
    if (this._dbInitPromise) {
      const sub = document.getElementById('global-loading-subtext');
      const onWaking = () => {
        if (sub) { sub.textContent = 'Waking up the server…'; sub.style.display = 'block'; }
      };
      window.addEventListener('lynkbay:server-waking', onWaking);
      try {
        await this._dbInitPromise.catch(() => {});
      } finally {
        window.removeEventListener('lynkbay:server-waking', onWaking);
      }
    }
    if (this._readyPromise) {
      await Promise.race([
        this._readyPromise,
        new Promise(resolve => setTimeout(resolve, 3000))
      ]);
    }
    this.isReady = true;
  }

  async initDataAndViews() {
    try {
      this._dbInitPromise = window.db.init();
      await this._dbInitPromise;
    } catch (e) {
      console.error('DB Init error', e);
      alert('App failed to start database. Please refresh and try again.');
      return;
    }

    try {
      if (window.homePage) window.homePage.init();
      if (window.billing) await window.billing.init();
      if (window.historyView) window.historyView.init();
      if (window.inventory) await window.inventory.init();
      if (window.customersPage) window.customersPage.init();
      if (window.suppliersPage) window.suppliersPage.init();
      if (window.collectionPage) window.collectionPage.init();
      if (window.reportsView) window.reportsView.init();
      if (window.expensesPage) window.expensesPage.init();
      if (window.clearInputs) window.clearInputs.init();
    } catch (err) {
      console.warn('Module init error:', err);
    }

    this.bindBackupButtons();
    this.updateBackupReminder();
    this.isReady = true;

    if (this.restoreReceiptNavigation()) {
      return;
    }

    if (!window.auth?.isAuthenticated) {
      const loginEl = document.getElementById('login-page');
      if (loginEl && !loginEl.classList.contains('active')) {
        this.navigate('login');
      }
    }
  }

  applyTheme(theme) {
    const nextTheme = theme === 'dark' ? 'dark' : 'light';
    this.theme = nextTheme;
    document.documentElement.setAttribute('data-theme', nextTheme);
    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) themeColor.setAttribute('content', nextTheme === 'dark' ? '#0f1411' : '#ffffff');
  }

  setTheme(theme) {
    this.applyTheme(theme);
    localStorage.setItem('lynkbay_theme', this.theme);
    this.updateThemeToggle();
  }

  toggleTheme() {
    this.setTheme(this.theme === 'dark' ? 'light' : 'dark');
  }

  bindThemeToggle() {
    const toggle = document.getElementById('theme-toggle');
    if (!toggle || toggle.dataset.themeBound === '1') return;
    toggle.dataset.themeBound = '1';
    toggle.addEventListener('click', () => this.toggleTheme());
  }

  updateThemeToggle() {
    const isDark = this.theme === 'dark';
    const toggle = document.getElementById('theme-toggle');
    if (toggle) {
      toggle.setAttribute('aria-label', isDark ? 'Switch to light mode' : 'Switch to dark mode');
      const icon = toggle.querySelector('.theme-toggle-icon');
      const text = toggle.querySelector('.theme-toggle-text');
      if (icon) icon.textContent = isDark ? '☀' : '☾';
      if (text) text.textContent = isDark ? 'Light Mode' : 'Dark Mode';
    }
    const settingsToggle = document.getElementById('settings-theme-label');
    if (settingsToggle) {
      settingsToggle.textContent = isDark ? '☀ Light Mode' : '☾ Dark Mode';
    }
  }

  restoreReceiptNavigation() {
    const intentKey = 'receipt-nav-intent';
    let intent = null;

    try {
      intent = JSON.parse(localStorage.getItem(intentKey) || 'null');
    } catch (e) {
      intent = null;
    }

    localStorage.removeItem(intentKey);

    if (!intent || Date.now() - Number(intent.createdAt || 0) > 10 * 60 * 1000) {
      return false;
    }

    if (!localStorage.getItem('billing_user')) {
      return false;
    }

    if (window.auth) {
      window.auth.isAuthenticated = true;
    }

    if (intent.action === 'edit' && intent.bill && window.billing) {
      window.billing.setEditMode(intent.bill);
      return true;
    }

    this.navigate(intent.page || 'billing');
    return true;
  }

  async navigate(pageId) {
    if (pageId !== 'login' && window.auth && !window.auth.isAuthenticated) {
      pageId = 'login';
    }

    if (this.currentPage && this.currentPage !== pageId && this.currentPage !== 'login') {
      this.previousPage = this.currentPage;
    }

    const pageNames = {
      home: 'Home',
      billing: 'Billing',
      inventory: 'Inventory',
      customers: 'Customers',
      suppliers: 'Suppliers',
      collection: 'Collection',
      expenses: 'Expenses',
      reports: 'Reports',
      history: 'History',
      settings: 'Settings',
      login: 'Login'
    };
    const title = pageNames[pageId] || 'Page';

    const result = await this.withLoading(async () => {
      document.querySelectorAll('.page').forEach(page => {
        page.classList.remove('active');
      });
      const page = document.getElementById(`${pageId}-page`);
      if (page) {
        page.classList.add('active');
        this.currentPage = pageId;

        const navBottom = document.getElementById('nav-bottom');
        if (navBottom) {
          navBottom.classList.toggle('hidden', pageId === 'login');
        }
        
        // Sync bottom nav
        document.querySelectorAll('.nav-item').forEach(item => {
          item.classList.remove('active');
        });
        const navItem = document.getElementById(`nav-${pageId}`);
        if (navItem) navItem.classList.add('active');

        if (pageId === 'home' && window.homePage) {
          await window.homePage.render();
        }
        if (pageId === 'history' && window.historyView) {
          await window.historyView.render();
        }
        if (pageId === 'inventory' && window.inventory) {
          await window.inventory.render();
        }
        if (pageId === 'customers' && window.customersPage) {
          await window.customersPage.render();
        }
        if (pageId === 'suppliers' && window.suppliersPage) {
          await window.suppliersPage.render();
        }
        if (pageId === 'collection' && window.collectionPage) {
          await window.collectionPage.render();
        }
        if (pageId === 'reports' && window.reportsView) {
          await window.reportsView.render();
        }
        if (pageId === 'expenses' && window.expensesPage) {
          await window.expensesPage.render();
        }
        if (pageId === 'billing') {
          this.updateBackupReminder();
          if (window.billing) {
            await window.billing.refreshProducts();
            await window.billing.loadCustomerDirectory();
            await window.billing.loadOutstandingDirectory();
          }
        }
        if (pageId === 'settings') {
          this.renderSettings();
        }
      }
    }, `Loading ${title}...`, 'Rendering data');
    // After the first page past login, bring back any unsaved work from before a reload.
    if (pageId !== 'login' && window.drafts && !window.drafts.restored) {
      setTimeout(() => window.drafts.restoreAll(), 0);
    }
    return result;
  }

  bindBackupButtons() {
    ['btn-quick-backup', 'btn-reminder-backup'].forEach((id) => {
      const btn = document.getElementById(id);
      if (!btn || btn.dataset.backupBound === '1') return;
      btn.dataset.backupBound = '1';
      btn.addEventListener('click', () => this.exportBackup('manual'));
    });

    const cloudBackupButton = document.getElementById('btn-cloud-backup');
    if (cloudBackupButton && cloudBackupButton.dataset.bound !== '1') {
      cloudBackupButton.dataset.bound = '1';
      cloudBackupButton.addEventListener('click', () => this.createCloudBackup());
    }

    const cloudRestoreButton = document.getElementById('btn-cloud-restore');
    if (cloudRestoreButton && cloudRestoreButton.dataset.bound !== '1') {
      cloudRestoreButton.dataset.bound = '1';
      cloudRestoreButton.addEventListener('click', () => this.restoreCloudBackup());
    }

    this.updateCloudBackupStatus();
  }

  isCloudBackupConfigured() {
    return Boolean(window.db && window.db.cloud && typeof window.db.cloud.getCloudState === 'function');
  }

  setCloudBackupStatus(message, isError = false) {
    const status = document.getElementById('cloud-backup-status');
    if (!status) return;
    status.textContent = message;
    status.style.color = isError ? 'var(--danger, #b42318)' : 'var(--text-muted)';
  }

  updateCloudBackupStatus() {
    if (!this.isCloudBackupConfigured()) {
      this.setCloudBackupStatus('Cloud backup is not configured. Set up Supabase first; local file backup still works.');
      return;
    }
    const last = Number(localStorage.getItem('last_cloud_backup_at') || '0') || 0;
    this.setCloudBackupStatus(last
      ? `Cloud backup configured. Last manual backup: ${new Date(last).toLocaleString()}.`
      : 'Cloud backup configured. No manual cloud backup recorded on this device yet.');
  }

  async createCloudBackup() {
    if (!this.isCloudBackupConfigured()) {
      alert('Cloud backup is not configured yet. Follow SUPABASE_SETUP.md, add the Supabase project URL and anon key in js/supabase-config.js, then reload the app.');
      return false;
    }

    const button = document.getElementById('btn-cloud-backup');
    if (button) button.disabled = true;
    this.setCloudBackupStatus('Saving a backup to the cloud…');
    try {
      const cloud = window.db.cloud;
      await cloud.pullLatest();
      await window.db.addAuditLog({
        action: 'cloud_backup_export',
        entity: 'backup',
        details: { reason: 'manual_cloud_backup' }
      });
      await cloud.pullLatest();
      const payload = await window.db.exportAllData();
      const saved = await cloud.saveCloudState(payload, Number(cloud.revision || 0));
      cloud.revision = Number(saved.revision || cloud.revision || 0);
      cloud.lastPullAt = Date.now();
      const savedAt = Date.now();
      localStorage.setItem('last_cloud_backup_at', String(savedAt));
      this.setCloudBackupStatus(`Cloud backup saved at ${new Date(savedAt).toLocaleString()}. Records: ${(payload.data.customers || []).length} customers, ${(payload.data.bills || []).length} bills, ${(payload.data.products || []).length} products.`);
      alert('Cloud backup completed successfully. This stores the latest full data snapshot; it does not create a list of historical cloud versions. Keep periodic offline JSON backups too.');
      return true;
    } catch (err) {
      console.error('Cloud backup failed:', err);
      this.setCloudBackupStatus(`Cloud backup failed: ${err.message || 'Unknown error'}`, true);
      alert(`Cloud backup failed. ${err.message || 'Check your internet connection and Supabase setup.'}`);
      return false;
    } finally {
      if (button) button.disabled = false;
    }
  }

  async restoreCloudBackup() {
    if (!this.isCloudBackupConfigured()) {
      alert('Cloud backup is not configured yet. Follow SUPABASE_SETUP.md and configure Supabase before restoring.');
      return false;
    }

    const button = document.getElementById('btn-cloud-restore');
    if (button) button.disabled = true;
    this.setCloudBackupStatus('Checking the latest cloud snapshot…');
    try {
      const cloud = window.db.cloud;
      const state = await cloud.getCloudState();
      if (!state || !state.payload) {
        this.setCloudBackupStatus('No cloud backup exists yet. Create a cloud backup first.');
        alert('No cloud backup was found. Create a cloud backup first.');
        return false;
      }
      window.db.validateBackupPayload(state.payload);
      const incoming = state.payload.data || {};
      const preview = [
        `Cloud revision: ${state.revision || 0}`,
        `Saved at: ${state.payload.exportedAt || 'Unknown'}`,
        `Customers: ${(incoming.customers || []).length}`,
        `Products: ${(incoming.products || []).length}`,
        `Bills: ${(incoming.bills || []).length}`,
        `Collections: ${(incoming.collectionLogs || []).length}`,
        `Expenses: ${(incoming.expenses || []).length}`,
        '',
        'Restoring replaces the current app data with this cloud snapshot.'
      ].join('\n');
      if (!confirm(`Restore Cloud Backup?\n\n${preview}\n\nContinue only if this is the data you want to restore.`)) return false;

      const currentPayload = await window.db.exportAllData();
      const downloaded = await this.exportBackup('before_cloud_restore');
      if (!downloaded) return false;
      if (!confirm('A safety JSON backup download has started. Confirm that the file was saved before replacing current data. Continue?')) return false;

      await window.db.saveImportRollback(currentPayload);
      await window.db.importAllData(state.payload);
      await window.db.addAuditLog({
        action: 'cloud_backup_restore',
        entity: 'backup',
        details: { cloudRevision: Number(state.revision || 0), exportedAt: state.payload.exportedAt || null }
      });

      if (window.billing) {
        await window.billing.refreshProducts();
        await window.billing.loadCustomerDirectory();
        await window.billing.loadOutstandingDirectory();
        window.billing.renderItems();
      }
      if (window.inventory) await window.inventory.render();
      if (window.customersPage) await window.customersPage.render();
      if (window.collectionPage) await window.collectionPage.render();
      if (window.expensesPage) await window.expensesPage.render();
      if (window.reportsView && this.currentPage === 'reports') await window.reportsView.render();
      if (window.historyView) await window.historyView.render();

      this.setCloudBackupStatus(`Restored cloud snapshot from ${state.payload.exportedAt || 'an unknown date'}.`);
      alert('Cloud backup restored successfully. Current data was replaced; a local safety backup was downloaded first.');
      return true;
    } catch (err) {
      console.error('Cloud restore failed:', err);
      this.setCloudBackupStatus(`Cloud restore failed: ${err.message || 'Unknown error'}`, true);
      alert(`Cloud restore failed. ${err.message || 'Check your internet connection and Supabase setup.'}`);
      return false;
    } finally {
      if (button) button.disabled = false;
    }
  }

  getLastBackupTime() {
    return Number(localStorage.getItem('last_backup_at') || '0') || 0;
  }

  updateBackupReminder() {
    const reminder = document.getElementById('backup-reminder');
    const text = document.getElementById('backup-reminder-text');
    if (!reminder || !text) return;

    const last = this.getLastBackupTime();
    const ageMs = Date.now() - last;
    const due = !last || ageMs > 24 * 60 * 60 * 1000;
    reminder.classList.toggle('hidden', !due);

    if (!last) {
      text.textContent = 'No backup created yet. Create one before using the app heavily.';
      return;
    }

    const lastText = new Date(last).toLocaleString();
    text.textContent = `Last backup: ${lastText}. Create a fresh backup daily.`;
  }

  async exportBackup(reason = 'manual') {
    try {
      const payload = await window.db.exportAllData();
      const json = JSON.stringify(payload, null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const date = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      a.href = url;
      a.download = `billing-backup-${date}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      localStorage.setItem('last_backup_at', String(Date.now()));
      await window.db.addAuditLog({
        action: 'backup_export',
        entity: 'backup',
        details: { reason }
      });
      this.updateBackupReminder();
      return true;
    } catch (err) {
      alert('Backup export failed.');
      console.error(err);
      return false;
    }
  }

  openModal(modalId) {
    document.getElementById(modalId).classList.add('active');
    window.drafts?.onModalOpened(modalId);
  }

  closeModal(modalId) {
    document.getElementById(modalId).classList.remove('active');
    // Closed by Save or Cancel: its unsaved draft is no longer needed.
    window.drafts?.onModalClosed(modalId);
  }

  renderSettings() {
    this.updateThemeToggle();
    let profile = {};
    try {
      profile = JSON.parse(localStorage.getItem('denuwara_shop_profile') || '{}');
    } catch (e) {
      profile = {};
    }

    const bizName = document.getElementById('settings-biz-name');
    if (bizName) bizName.value = profile.businessName || window.share?.businessName || 'DENUWARA TYRE CARE';

    const propName = document.getElementById('settings-prop-name');
    if (propName) propName.value = profile.proprietorName || window.share?.proprietorName || 'ATHULA NANDANA PERERA';

    const bizAddress = document.getElementById('settings-biz-address');
    if (bizAddress) bizAddress.value = profile.businessAddress || window.share?.businessAddress || '54, Dalugama, Kelaniya.';

    const bizPhone = document.getElementById('settings-biz-phone');
    if (bizPhone) bizPhone.value = profile.businessPhone || window.share?.businessPhone || '075 7559975 / 077 8052775';

    const bizReg = document.getElementById('settings-biz-reg');
    if (bizReg) bizReg.value = profile.businessRegNo || window.share?.businessRegNo || '661800380v';

    const userField = document.getElementById('settings-user');
    if (userField) userField.value = localStorage.getItem('billing_user') || 'admin';

    // Put back any unsaved shop details (draft) over the saved values.
    window.drafts?.applySettingsDraft?.();

    const backupInfo = document.getElementById('settings-backup-info');
    if (backupInfo) {
      const last = this.getLastBackupTime();
      const lastText = last ? new Date(last).toLocaleString() : 'Never';
      const cloudBackupAt = localStorage.getItem('last_cloud_backup_at');
      const cloudText = cloudBackupAt ? new Date(Number(cloudBackupAt)).toLocaleString() : 'Never';
      backupInfo.innerHTML = `<strong>Last local backup:</strong> ${lastText} &nbsp;|&nbsp; <strong>Last cloud backup:</strong> ${cloudText}`;
    }
  }

  saveSettingsProfile() {
    const profile = {
      businessName: (document.getElementById('settings-biz-name')?.value || '').trim() || 'DENUWARA TYRE CARE',
      proprietorName: (document.getElementById('settings-prop-name')?.value || '').trim() || 'ATHULA NANDANA PERERA',
      businessAddress: (document.getElementById('settings-biz-address')?.value || '').trim() || '54, Dalugama, Kelaniya.',
      businessPhone: (document.getElementById('settings-biz-phone')?.value || '').trim() || '075 7559975 / 077 8052775',
      businessRegNo: (document.getElementById('settings-biz-reg')?.value || '').trim() || '661800380v'
    };

    localStorage.setItem('denuwara_shop_profile', JSON.stringify(profile));
    window.drafts?.clear('settings');
    if (window.share && typeof window.share.loadBusinessProfile === 'function') {
      window.share.loadBusinessProfile();
    }
    alert('Shop and receipt details saved successfully!');
  }

  async changePassword() {
    const userField = document.getElementById('settings-user');
    const newPassField = document.getElementById('settings-new-pass');
    const confirmPassField = document.getElementById('settings-confirm-pass');

    const username = (userField?.value || '').trim();
    const newPass = newPassField?.value || '';
    const confirmPass = confirmPassField?.value || '';

    if (!username) {
      alert('Please enter a username.');
      return;
    }
    if (!newPass) {
      alert('Please enter a new password.');
      return;
    }
    if (newPass.length < 4) {
      alert('Password must be at least 4 characters.');
      return;
    }
    if (newPass !== confirmPass) {
      alert('Passwords do not match. Please re-enter.');
      return;
    }

    if (window.auth && typeof window.auth.saveCredentials === 'function') {
      await window.auth.saveCredentials(username, newPass);
      if (newPassField) newPassField.value = '';
      if (confirmPassField) confirmPassField.value = '';
      alert('Username and password updated successfully!');
    } else {
      alert('Authentication module not ready.');
    }
  }

  async handleSettingsImport(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (window.historyView && typeof window.historyView.importBackup === 'function') {
      await window.historyView.importBackup(file);
      event.target.value = '';
      this.renderSettings();
    } else {
      alert('History view not ready for import.');
    }
  }

  logout() {
    const confirmed = confirm('Log out now?');
    if (!confirmed) return;

    if (window.auth) {
      window.auth.logout();
    }

    // Keep unsaved work as drafts; they come back after the next login.
    if (window.drafts) {
      window.drafts.flushAll();
      window.drafts.restored = false;
    }

    document.querySelectorAll('.modal-overlay').forEach(modal => {
      modal.classList.remove('active');
    });
    document.getElementById('auth-pass').value = '';
    this.navigate('login');
  }
}

window.app = new App();
window.showLoading = (text, subtext) => window.app?.showLoading(text, subtext);
window.hideLoading = () => window.app?.hideLoading();
window.withLoading = (task, text, subtext) => window.app?.withLoading(task, text, subtext);
window.viewImageModal = (src, title = 'Cheque Photo') => {
  const img = document.getElementById('image-viewer-img');
  const titleEl = document.getElementById('image-viewer-title');
  if (!src) return;
  if (img) img.src = src;
  if (titleEl) titleEl.textContent = title;
  window.app?.openModal('image-viewer-modal');
};

window.compressImageFile = async (file, maxWidth = 1280, maxHeight = 1280, quality = 0.78) => {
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
};

document.addEventListener('DOMContentLoaded', () => {
  window.app.init();
  
  window.drafts?.bind();

  // Close modals when clicking overlay. A form with unsaved changes asks first.
  document.querySelectorAll('.modal-overlay').forEach(modal => {
    modal.addEventListener('click', (e) => {
      if (e.target !== modal) return;
      if (window.drafts?.modalHasDraft(modal.id) && !confirm('Close this form and discard your unsaved changes?')) {
        return;
      }
      window.app.closeModal(modal.id);
    });
  });
});
