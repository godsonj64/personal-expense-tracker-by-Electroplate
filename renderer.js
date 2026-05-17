document.addEventListener('DOMContentLoaded', async () => {
  // ---- Platform detection for custom title bar ----
  document.body.dataset.platform = navigator.platform.includes('Mac') ? 'darwin' : 'win32';

  // State
  let currentView = 'expenses';
  let currentRole = 'owner';
  let isCompact = false;
  let searchTimeout = null;
  let sidebarCollapsed = false;

  const api = window.electronAPI;

  // UI refs
  const content = document.getElementById('content');
  const sidebar = document.getElementById('sidebar');
  const navItems = document.querySelectorAll('.nav-item');
  const globalSearch = document.getElementById('global-search');
  const toastContainer = document.getElementById('toast-container');
  const roleBadge = document.getElementById('role-badge');
  const appTitle = document.getElementById('app-title');
  const sidebarToggle = document.getElementById('sidebar-toggle');

  // Edit modal reference (created once per expenses view render)
  let editModal = null;

  // Collapsible sidebar
  sidebarToggle.addEventListener('click', () => {
    sidebarCollapsed = !sidebarCollapsed;
    sidebar.classList.toggle('collapsed', sidebarCollapsed);
  });

  // Window control buttons – only visible on non-macOS (frameless windows)
  const minimizeBtn = document.getElementById('minimize-btn');
  const maximizeBtn = document.getElementById('maximize-btn');
  const closeBtn = document.getElementById('close-btn');

  if (minimizeBtn) {
    minimizeBtn.addEventListener('click', () => api.minimizeWindow());
  }
  if (maximizeBtn) {
    maximizeBtn.addEventListener('click', () => api.maximizeWindow());
  }
  if (closeBtn) {
    closeBtn.addEventListener('click', () => api.closeWindow());
  }

  // Helper functions
  function showToast(message, type = 'info', duration = 3000) {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, duration);
  }

  function formatCurrency(amount) {
    return '$' + Number(amount).toFixed(2);
  }

  function formatDate(dateStr) {
    const d = new Date(dateStr);
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  // Navigation
  navItems.forEach(item => {
    item.addEventListener('click', () => {
      navItems.forEach(n => n.classList.remove('active'));
      item.classList.add('active');
      currentView = item.dataset.view;
      loadView(currentView);
      globalSearch.disabled = currentView !== 'expenses';
      if (currentView !== 'expenses') globalSearch.value = '';
    });
  });

  // Keyboard shortcuts (keys) – Ctrl/Cmd + 1..5
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key >= '1' && e.key <= '5') {
      e.preventDefault();
      const index = parseInt(e.key) - 1;
      const target = navItems[index];
      if (target) target.click();
    }
  });

  // Global search
  globalSearch.addEventListener('input', () => {
    clearTimeout(searchTimeout);
    searchTimeout = setTimeout(() => {
      if (currentView === 'expenses') renderExpenses(globalSearch.value);
    }, 300);
  });

  // Header action buttons
  document.getElementById('import-btn').addEventListener('click', async () => {
    if (currentRole === 'readonly') { showToast('Import not allowed for read-only users', 'error'); return; }
    const result = await api.importCSV();
    if (result.success) {
      showToast(`Imported ${result.imported} expenses${result.errors.length ? ` (${result.errors.length} errors)` : ''}`, 'success');
      if (currentView === 'expenses') renderExpenses();
    } else {
      showToast(result.message || 'Import failed', 'error');
    }
  });

  document.getElementById('export-btn').addEventListener('click', async () => {
    if (currentRole === 'readonly') { showToast('Export not allowed for read-only users', 'error'); return; }
    const result = await api.exportCSV({});
    if (result.success) {
      showToast(`Exported ${result.count} expenses`, 'success');
    } else {
      showToast(result.message || 'Export failed', 'error');
    }
  });

  document.getElementById('backup-btn').addEventListener('click', async () => {
    if (currentRole !== 'owner') { showToast('Only owner can backup', 'error'); return; }
    const result = await api.backup();
    if (result.success) {
      showToast('Backup saved', 'success');
    } else {
      showToast(result.message || 'Backup failed', 'error');
    }
  });

  document.getElementById('restore-btn').addEventListener('click', async () => {
    if (currentRole !== 'owner') { showToast('Only owner can restore', 'error'); return; }
    const result = await api.restore();
    if (result.success) {
      showToast('Data restored successfully', 'success');
      const settings = await api.getSettings();
      updateRole(settings.role);
      loadView(currentView);
    } else {
      showToast(result.message || 'Restore failed', 'error');
    }
  });

  // Update role based on settings
  async function updateRole(role) {
    currentRole = role;
    roleBadge.textContent = role.charAt(0).toUpperCase() + role.slice(1);
    roleBadge.style.background = role === 'owner' ? '#007aff' : role === 'staff' ? '#ff9500' : '#86868b';
    document.getElementById('import-btn').disabled = role === 'readonly';
    document.getElementById('export-btn').disabled = role === 'readonly';
    document.getElementById('backup-btn').disabled = role !== 'owner';
    document.getElementById('restore-btn').disabled = role !== 'owner';
  }

  // View loaders
  async function loadView(view) {
    switch (view) {
      case 'expenses': renderExpenses(); break;
      case 'reports': renderReports(); break;
      case 'categories': renderCategories(); break;
      case 'audit': renderAudit(); break;
      case 'settings': renderSettings(); break;
    }
  }

  // ---- Edit Modal Functions ----
  function showEditModal(expense) {
    // Create modal if it doesn't exist
    if (!editModal) {
      editModal = document.createElement('div');
      editModal.className = 'edit-modal-overlay';
      editModal.innerHTML = `
        <div class="edit-modal">
          <h3>Edit Expense</h3>
          <form id="edit-expense-form">
            <input type="number" id="edit-amount" step="0.01" min="0" required />
            <select id="edit-category"></select>
            <input type="date" id="edit-date" required />
            <input type="text" id="edit-note" placeholder="Note (optional)" />
            <div class="edit-modal-actions">
              <button type="submit" class="primary">Save</button>
              <button type="button" id="edit-cancel-btn" class="secondary">Cancel</button>
            </div>
          </form>
        </div>
      `;
      document.body.appendChild(editModal);

      // Cancel button
      editModal.querySelector('#edit-cancel-btn').addEventListener('click', () => {
        editModal.classList.remove('visible');
      });

      // Click outside to close
      editModal.addEventListener('click', (e) => {
        if (e.target === editModal) {
          editModal.classList.remove('visible');
        }
      });

      // Form submit
      editModal.querySelector('#edit-expense-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const id = editModal.dataset.editId;
        const amount = document.getElementById('edit-amount').value;
        const category = document.getElementById('edit-category').value;
        const date = document.getElementById('edit-date').value;
        const note = document.getElementById('edit-note').value;
        try {
          await api.updateExpense(id, { amount: parseFloat(amount), category, date, note });
          showToast('Expense updated', 'success');
          editModal.classList.remove('visible');
          renderExpenses(globalSearch.value);
        } catch (err) {
          showToast(err.message || 'Failed to update expense', 'error');
        }
      });
    }

    // Populate fields
    editModal.dataset.editId = expense.id;
    document.getElementById('edit-amount').value = expense.amount;
    document.getElementById('edit-date').value = expense.date;
    document.getElementById('edit-note').value = expense.note || '';

    // Populate categories
    const categorySelect = document.getElementById('edit-category');
    // Fetch latest categories
    api.getCategories().then(cats => {
      categorySelect.innerHTML = cats.map(c => `<option value="${c}" ${c === expense.category ? 'selected' : ''}>${c}</option>`).join('');
    });

    editModal.classList.add('visible');
  }
  // -----------------------------------------

  // Expenses view
  async function renderExpenses(search = '') {
    // Remove any previous edit modal from DOM (to avoid stale state)
    if (editModal) {
      editModal.remove();
      editModal = null;
    }

    const expenses = await api.getExpenses({ search });
    const categories = await api.getCategories();
    const html = `
      <div class="view active" id="expenses-view">
        <form class="add-expense-form" id="add-expense-form">
          <input type="number" id="expense-amount" placeholder="Amount" step="0.01" min="0" required />
          <select id="expense-category">
            ${categories.map(c => `<option value="${c}">${c}</option>`).join('')}
          </select>
          <input type="date" id="expense-date" required />
          <input type="text" id="expense-note" placeholder="Note (optional)" />
          <button id="add-expense-btn" type="submit">Add Expense</button>
        </form>
        <div class="expense-list" id="expense-list">
          ${expenses.length === 0 ? '<div class="empty-state"><p>No expenses yet.</p><p>Add your first expense above.</p></div>' : ''}
          ${expenses.map(e => `
            <div class="expense-item" data-id="${e.id}" style="animation-delay:${Math.random() * 0.2}s">
              <div class="expense-info">
                <div class="expense-amount">${formatCurrency(e.amount)}</div>
                <div class="expense-details">${e.category} · ${formatDate(e.date)}${e.note ? ` · ${e.note}` : ''}</div>
              </div>
              <div class="expense-actions">
                <button class="edit" data-id="${e.id}">Edit</button>
                <button class="delete" data-id="${e.id}">Delete</button>
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `;
    content.innerHTML = html;

    // Wire add expense via form submit AND direct button click (fallback)
    async function addExpenseFromForm() {
      const amount = document.getElementById('expense-amount').value;
      const category = document.getElementById('expense-category').value;
      const date = document.getElementById('expense-date').value;
      const note = document.getElementById('expense-note').value;
      try {
        const result = await api.addExpense({ amount, category, date, note });
        showToast('Expense added', 'success');
        document.getElementById('expense-amount').value = '';
        document.getElementById('expense-date').value = '';
        document.getElementById('expense-note').value = '';
        renderExpenses(globalSearch.value);
      } catch (err) {
        showToast(err.message || 'Failed to add expense', 'error');
      }
    }

    if (currentRole !== 'readonly') {
      // Form submit
      document.getElementById('add-expense-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        await addExpenseFromForm();
      });
      // Fallback: direct button click (some environments block form submit)
      document.getElementById('add-expense-btn').addEventListener('click', async (e) => {
        // If form submit already handled, this will still fire; prevent duplicate
        if (e.defaultPrevented) return;
        e.preventDefault();
        await addExpenseFromForm();
      });
    } else {
      document.getElementById('add-expense-btn').disabled = true;
    }

    // Wire delete
    document.querySelectorAll('.delete').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (currentRole === 'readonly') { showToast('Delete not allowed', 'error'); return; }
        if (!confirm('Delete this expense?')) return;
        try {
          await api.deleteExpense(btn.dataset.id);
          showToast('Expense deleted', 'success');
          renderExpenses(globalSearch.value);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    // Wire edit – now opens modal instead of prompts
    document.querySelectorAll('.edit').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (currentRole === 'readonly') { showToast('Edit not allowed', 'error'); return; }
        const id = btn.dataset.id;
        try {
          const expenses = await api.getExpenses({});
          const expense = expenses.find(e => e.id === id);
          if (!expense) {
            showToast('Expense not found', 'error');
            return;
          }
          showEditModal(expense);
        } catch (err) {
          showToast(err.message || 'Failed to load expense for editing', 'error');
        }
      });
    });
  }

  // Reports view
  async function renderReports() {
    const monthlyTotals = await api.getMonthlyTotals();
    const categoryBreakdown = await api.getCategoryBreakdown();
    const expenses = await api.getExpenses({});
    const totalAllTime = expenses.reduce((sum, e) => sum + e.amount, 0);
    const currentMonth = new Date().toISOString().slice(0, 7);
    const currentMonthTotal = expenses.filter(e => e.date.startsWith(currentMonth)).reduce((sum, e) => sum + e.amount, 0);
    const avgPerDay = currentMonthTotal / new Date().getDate();

    const html = `
      <div class="view active" id="reports-view">
        <div class="report-cards">
          <div class="report-card" style="animation-delay:0s">
            <h3>This Month Total</h3>
            <div class="value">${formatCurrency(currentMonthTotal)}</div>
          </div>
          <div class="report-card" style="animation-delay:0.05s">
            <h3>Avg Per Day</h3>
            <div class="value">${formatCurrency(avgPerDay)}</div>
          </div>
          <div class="report-card" style="animation-delay:0.1s">
            <h3>All Time Total</h3>
            <div class="value">${formatCurrency(totalAllTime)}</div>
          </div>
        </div>
        <div class="chart-container" style="animation-delay:0.15s">
          <h2>Monthly Totals</h2>
          <canvas id="monthly-chart"></canvas>
        </div>
        <div class="chart-container" style="animation-delay:0.2s">
          <h2>Category Breakdown</h2>
          <canvas id="category-chart"></canvas>
        </div>
        <div class="chart-container" style="animation-delay:0.25s">
          <h2>Spending Trend</h2>
          <canvas id="trend-chart"></canvas>
        </div>
        <div class="chart-container" style="animation-delay:0.3s">
          <h2>Spending by Day of Week</h2>
          <canvas id="dayofweek-chart"></canvas>
        </div>
      </div>
    `;
    content.innerHTML = html;

    setTimeout(() => {
      drawMonthlyChart(monthlyTotals);
      drawCategoryChart(categoryBreakdown);
      drawTrendChart(monthlyTotals);
      drawDayOfWeekChart(expenses);
    }, 50);
  }

  // ---- Chart drawing functions ----

  function getCanvasContext(id) {
    const canvas = document.getElementById(id);
    if (!canvas) return null;
    const ctx = canvas.getContext('2d');
    const width = canvas.parentElement.clientWidth;
    canvas.width = width * 2;
    canvas.style.width = width + 'px';
    canvas.height = 300 * 2;
    ctx.scale(2, 2);
    return { ctx, width, height: 300 };
  }

  function drawMonthlyChart(monthlyTotals) {
    const result = getCanvasContext('monthly-chart');
    if (!result) return;
    const { ctx, width, height } = result;
    const padding = 50; // increased padding for labels
    const chartW = width - 2 * padding;
    const chartH = height - 2 * padding;
    const w = width;
    const h = height;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#f5f5f7';
    ctx.fillRect(0, 0, w, h);

    if (monthlyTotals.length === 0) {
      ctx.fillStyle = '#86868b';
      ctx.font = '14px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('No data yet', w/2, h/2);
      return;
    }

    const maxVal = Math.max(...monthlyTotals.map(d => d.total));
    const barWidth = Math.min(40, (chartW / monthlyTotals.length) - 10);
    const step = maxVal > 0 ? chartH / maxVal : 1;

    ctx.fillStyle = '#007aff';
    monthlyTotals.forEach((d, i) => {
      const barH = d.total * step;
      const x = padding + i * (barWidth + 10) + 5;
      const y = padding + chartH - barH;
      ctx.fillRect(x, y, barWidth, barH);
      ctx.fillStyle = '#1d1d1f';
      ctx.font = '10px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(d.month.slice(5), x + barWidth/2, padding + chartH + 14);
      ctx.fillStyle = '#86868b';
      ctx.fillText(formatCurrency(d.total), x + barWidth/2, y - 4);
      ctx.fillStyle = '#007aff';
    });
  }

  function drawCategoryChart(categoryBreakdown) {
    const result = getCanvasContext('category-chart');
    if (!result) return;
    const { ctx, width, height } = result;
    const padding = 50;
    const w = width;
    const h = height;
    const radius = Math.min(w/2 - padding, h/2 - padding) - 20;
    const centerX = w/2;
    const centerY = h/2;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#f5f5f7';
    ctx.fillRect(0, 0, w, h);

    if (categoryBreakdown.length === 0) {
      ctx.fillStyle = '#86868b';
      ctx.font = '14px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('No data yet', w/2, h/2);
      return;
    }

    const total = categoryBreakdown.reduce((s, d) => s + d.total, 0);
    const colors = ['#007aff', '#34c759', '#ff9500', '#ff3b30', '#af52de', '#5ac8fa', '#ff2d55', '#5856d6'];
    let startAngle = -Math.PI/2;
    categoryBreakdown.forEach((d, i) => {
      const sliceAngle = (d.total / total) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(centerX, centerY);
      ctx.arc(centerX, centerY, radius, startAngle, startAngle + sliceAngle);
      ctx.closePath();
      ctx.fillStyle = colors[i % colors.length];
      ctx.fill();
      const midAngle = startAngle + sliceAngle / 2;
      const labelRadius = radius + 25; // more space for labels
      const labelX = centerX + Math.cos(midAngle) * labelRadius;
      const labelY = centerY + Math.sin(midAngle) * labelRadius;
      ctx.fillStyle = '#1d1d1f';
      ctx.font = '11px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`${d.name} (${formatCurrency(d.total)})`, labelX, labelY);
      startAngle += sliceAngle;
    });
  }

  function drawTrendChart(monthlyTotals) {
    const result = getCanvasContext('trend-chart');
    if (!result) return;
    const { ctx, width, height } = result;
    const padding = 50;
    const w = width;
    const h = height;
    const chartW = w - 2 * padding;
    const chartH = h - 2 * padding;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#f5f5f7';
    ctx.fillRect(0, 0, w, h);

    if (monthlyTotals.length < 2) {
      ctx.fillStyle = '#86868b';
      ctx.font = '14px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Not enough data for trend line', w/2, h/2);
      return;
    }

    const maxVal = Math.max(...monthlyTotals.map(d => d.total));
    const step = maxVal > 0 ? chartH / maxVal : 1;
    const xStep = chartW / (monthlyTotals.length - 1);

    // Draw line
    ctx.beginPath();
    ctx.strokeStyle = '#007aff';
    ctx.lineWidth = 2;
    ctx.fillStyle = '#007aff';
    monthlyTotals.forEach((d, i) => {
      const x = padding + i * xStep;
      const y = padding + chartH - d.total * step;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Draw points and labels
    monthlyTotals.forEach((d, i) => {
      const x = padding + i * xStep;
      const y = padding + chartH - d.total * step;
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#007aff';
      ctx.fill();
      ctx.fillStyle = '#1d1d1f';
      ctx.font = '10px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(d.month.slice(5), x, padding + chartH + 14);
      ctx.fillStyle = '#86868b';
      ctx.fillText(formatCurrency(d.total), x, y - 8);
    });
  }

  function drawDayOfWeekChart(expenses) {
    const result = getCanvasContext('dayofweek-chart');
    if (!result) return;
    const { ctx, width, height } = result;
    const padding = 50;
    const w = width;
    const h = height;
    const chartW = w - 2 * padding;
    const chartH = h - 2 * padding;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#f5f5f7';
    ctx.fillRect(0, 0, w, h);

    if (expenses.length === 0) {
      ctx.fillStyle = '#86868b';
      ctx.font = '14px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('No data yet', w/2, h/2);
      return;
    }

    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const dayTotals = [0, 0, 0, 0, 0, 0, 0];
    expenses.forEach(e => {
      const day = new Date(e.date).getDay();
      dayTotals[day] += e.amount;
    });

    const maxVal = Math.max(...dayTotals, 1);
    const barWidth = (chartW / 7) - 10;
    const step = chartH / maxVal;

    dayTotals.forEach((total, i) => {
      const barH = total * step;
      const x = padding + i * (chartW / 7) + 5;
      const y = padding + chartH - barH;
      ctx.fillStyle = '#007aff';
      ctx.fillRect(x, y, barWidth, barH);
      ctx.fillStyle = '#1d1d1f';
      ctx.font = '10px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(dayNames[i], x + barWidth/2, padding + chartH + 14);
      if (total > 0) {
        ctx.fillStyle = '#86868b';
        ctx.fillText(formatCurrency(total), x + barWidth/2, y - 4);
      }
    });
  }

  // Categories view
  async function renderCategories() {
    const categories = await api.getCategories();
    const html = `
      <div class="view active" id="categories-view">
        <h2 style="margin-bottom:12px;">Manage Categories</h2>
        <div class="add-category-form">
          <input type="text" id="new-category-name" placeholder="New category name" />
          <button id="add-category-btn">Add</button>
        </div>
        <div class="category-list">
          ${categories.map(c => `
            <div class="category-item">
              <span>${c}</span>
              <button class="delete-category" data-name="${c}">Delete</button>
            </div>
          `).join('')}
        </div>
      </div>
    `;
    content.innerHTML = html;

    if (currentRole !== 'readonly') {
      document.getElementById('add-category-btn').addEventListener('click', async () => {
        const name = document.getElementById('new-category-name').value.trim();
        if (!name) return;
        try {
          await api.addCategory(name);
          showToast('Category added', 'success');
          renderCategories();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
      document.querySelectorAll('.delete-category').forEach(btn => {
        btn.addEventListener('click', async () => {
          if (!confirm(`Delete category "${btn.dataset.name}"?`)) return;
          try {
            await api.deleteCategory(btn.dataset.name);
            showToast('Category deleted', 'success');
            renderCategories();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      });
    } else {
      document.getElementById('add-category-btn').disabled = true;
      document.querySelectorAll('.delete-category').forEach(btn => btn.disabled = true);
    }
  }

  // Audit log
  async function renderAudit() {
    const logs = await api.getAuditLog();
    const html = `
      <div class="view active" id="audit-view">
        <h2 style="margin-bottom:12px;">Audit Log</h2>
        ${currentRole === 'owner' ? '<button id="clear-audit-btn" style="margin-bottom:12px;">Clear Log</button>' : ''}
        <table class="audit-table">
          <thead>
            <tr><th>Date</th><th>Action</th><th>Details</th></tr>
          </thead>
          <tbody>
            ${logs.length === 0 ? '<tr><td colspan="3" style="text-align:center;color:#86868b;">No entries</td></tr>' : 
              logs.map(l => `<tr><td>${formatDate(l.timestamp)}</td><td>${l.action}</td><td>${l.details}</td></tr>`).join('')}
          </tbody>
        </table>
      </div>
    `;
    content.innerHTML = html;
    if (currentRole === 'owner') {
      document.getElementById('clear-audit-btn')?.addEventListener('click', async () => {
        if (!confirm('Clear entire audit log?')) return;
        try {
          const count = await api.clearAuditLog();
          showToast(`Cleared ${count} entries`, 'success');
          renderAudit();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }
  }

  // Settings view
  async function renderSettings() {
    const settings = await api.getSettings();
    const html = `
      <div class="view active" id="settings-view">
        <div class="settings-section">
          <h2>General</h2>
          <div class="settings-form">
            <label>Business Name</label>
            <input type="text" id="set-business-name" value="${settings.businessName}" />
            <label>Default Role</label>
            <select id="set-role">
              <option value="owner" ${settings.role === 'owner' ? 'selected' : ''}>Owner</option>
              <option value="staff" ${settings.role === 'staff' ? 'selected' : ''}>Staff</option>
              <option value="readonly" ${settings.role === 'readonly' ? 'selected' : ''}>Read Only</option>
            </select>
            <label>Theme Density</label>
            <select id="set-density">
              <option value="normal" ${settings.themeDensity === 'normal' ? 'selected' : ''}>Normal</option>
              <option value="compact" ${settings.themeDensity === 'compact' ? 'selected' : ''}>Compact</option>
            </select>
            <button id="save-settings-btn">Save Settings</button>
          </div>
        </div>
        <div class="settings-section">
          <h2>Data Management</h2>
          <button id="generate-sample-btn">Generate Sample Data</button>
        </div>
      </div>
    `;
    content.innerHTML = html;

    if (currentRole === 'owner') {
      document.getElementById('save-settings-btn').addEventListener('click', async () => {
        const businessName = document.getElementById('set-business-name').value.trim();
        const role = document.getElementById('set-role').value;
        const themeDensity = document.getElementById('set-density').value;
        try {
          const newSettings = await api.updateSettings({ businessName, role, themeDensity });
          appTitle.textContent = newSettings.businessName || 'Expense Tracker';
          updateRole(newSettings.role);
          showToast('Settings saved', 'success');
        } catch (err) {
          showToast(err.message, 'error');
        }
      });

      document.getElementById('generate-sample-btn').addEventListener('click', async () => {
        if (!confirm('This will add sample expenses to your data. Continue?')) return;
        try {
          const count = await api.generateSampleData();
          showToast(`Generated ${count} sample expenses`, 'success');
          if (currentView === 'expenses') renderExpenses();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    } else {
      document.getElementById('save-settings-btn').disabled = true;
      document.getElementById('generate-sample-btn').disabled = true;
    }
  }

  // Initialize app
  async function init() {
    const isFirstRun = await api.isFirstRun();
    const settings = await api.getSettings();
    appTitle.textContent = settings.businessName || 'Expense Tracker';
    updateRole(settings.role);

    if (isFirstRun) {
      const overlay = document.createElement('div');
      overlay.id = 'onboarding-overlay';
      overlay.innerHTML = `
        <div class="onboarding-card">
          <h2>Welcome to Expense Tracker</h2>
          <p>Track your personal expenses with ease. Add transactions, view monthly totals, analyze spending by category, and generate reports.</p>
          <p>Start with sample data to see how it works, or jump right in.</p>
          <div>
            <button id="onboarding-sample">Load Sample Data</button>
            <button id="onboarding-start" class="secondary">Start Fresh</button>
          </div>
        </div>
      `;
      document.body.appendChild(overlay);

      document.getElementById('onboarding-sample').addEventListener('click', async () => {
        try {
          await api.generateSampleData();
          showToast('Sample data loaded', 'success');
        } catch (err) {
          showToast(err.message, 'error');
        }
        overlay.remove();
        loadView('expenses');
      });

      document.getElementById('onboarding-start').addEventListener('click', () => {
        overlay.remove();
        loadView('expenses');
      });
    } else {
      loadView('expenses');
    }
  }

  init();
});
