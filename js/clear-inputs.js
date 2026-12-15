class ClearInputsManager {
  constructor() {
    this.bound = false;
    this.observer = null;
  }

  isEligibleInput(el) {
    if (!el || el.tagName !== 'INPUT') return false;
    if (!el.classList.contains('input-field')) return false;
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    if (['hidden', 'checkbox', 'radio', 'file', 'date', 'datetime-local', 'time', 'month'].includes(type)) return false;
    return true;
  }

  setBtnVisibility(input, btn) {
    const hasValue = String(input.value || '').length > 0;
    const canEdit = !input.disabled && !input.readOnly;
    const focused = document.activeElement === input;
    // Small fields (e.g. Qty) have no room for the button without hiding the value.
    const roomy = input.clientWidth >= 110;
    const show = hasValue && canEdit && focused && roomy;
    btn.classList.toggle('visible', show);
    // Reserve space for the button only while it is shown, so it never covers text.
    input.classList.toggle('has-clear', show);
  }

  enhanceInput(input) {
    if (!this.isEligibleInput(input)) return;
    if (input.dataset.clearEnhanced === '1') return;

    if (input.placeholder === '0' || input.placeholder === '0.00') {
      input.placeholder = '';
    }
    const type = (input.getAttribute('type') || 'text').toLowerCase();
    if (type === 'number' && (input.value === '0' || input.value === '0.00')) {
      input.value = '';
    }

    const wrapper = document.createElement('div');
    wrapper.className = 'clearable-wrap';
    input.parentNode.insertBefore(wrapper, input);
    wrapper.appendChild(input);

    input.classList.add('clearable-input');

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'clear-input-btn';
    btn.setAttribute('aria-label', 'Clear input');
    btn.textContent = '×';
    wrapper.appendChild(btn);

    const sync = () => this.setBtnVisibility(input, btn);
    input.addEventListener('input', sync);
    input.addEventListener('change', sync);
    input.addEventListener('focus', sync);
    input.addEventListener('blur', () => {
      setTimeout(sync, 100);
    });

    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
    });

    btn.addEventListener('click', () => {
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      input.focus();
      sync();
    });

    input.dataset.clearEnhanced = '1';
    sync();
  }

  scan(root = document) {
    const inputs = root.querySelectorAll ? root.querySelectorAll('input.input-field') : [];
    inputs.forEach((input) => this.enhanceInput(input));
  }

  initObserver() {
    if (this.observer) return;
    this.observer = new MutationObserver((mutations) => {
      mutations.forEach((m) => {
        m.addedNodes.forEach((node) => {
          if (!(node instanceof Element)) return;
          if (node.matches && node.matches('input.input-field')) {
            this.enhanceInput(node);
          }
          this.scan(node);
        });
      });
    });
    this.observer.observe(document.body, { childList: true, subtree: true });
  }

  init() {
    if (this.bound) return;
    this.scan(document);
    this.initObserver();

    // Remove default 0 on focus so the user never has to delete 0 before entering a number
    document.addEventListener('focusin', (e) => {
      const input = e.target;
      if (!input || input.tagName !== 'INPUT') return;
      const type = (input.getAttribute('type') || '').toLowerCase();
      if (['number', 'text', 'tel'].includes(type)) {
        const val = String(input.value || '').trim();
        if (val === '0' || val === '0.00' || val === '0.0') {
          input.value = '';
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
    });

    this.bound = true;
  }
}

window.clearInputs = new ClearInputsManager();
