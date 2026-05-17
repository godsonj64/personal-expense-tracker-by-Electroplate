const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');

// Secure defaults
const isMac = process.platform === 'darwin';

let mainWindow;
let data = {
  expenses: [],
  categories: ['Groceries', 'Utilities', 'Transport', 'Entertainment', 'Health', 'Other'],
  auditLog: [],
  settings: {
    businessName: 'My Finances',
    role: 'owner', // owner, staff, readonly
    themeDensity: 'normal', // normal, compact
  }
};

const dataFilePath = path.join(app.getPath('userData'), 'data.json');

// ---- Serialization mutex for all data mutations ----
let mutex = Promise.resolve();
async function withMutex(fn) {
  await mutex;
  // Ensure the function's return value is always a promise
  const p = Promise.resolve(fn());
  mutex = p.then(() => {}, () => {});
  return p;
}
// ------------------------------------------------

function loadData() {
  try {
    if (fs.existsSync(dataFilePath)) {
      const raw = fs.readFileSync(dataFilePath, 'utf8');
      const parsed = JSON.parse(raw);
      data = {
        expenses: parsed.expenses || [],
        categories: parsed.categories || data.categories,
        auditLog: parsed.auditLog || [],
        settings: { ...data.settings, ...parsed.settings }
      };
    }
  } catch (err) {
    console.error('Failed to load data:', err);
  }
}

function saveData() {
  try {
    // Atomic write: write to temp then rename
    const tmpPath = dataFilePath + '.tmp';
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, dataFilePath);
  } catch (err) {
    console.error('Failed to save data:', err);
  }
}

function logAudit(action, details) {
  data.auditLog.push({
    id: Date.now() + Math.random().toString(36).substr(2, 5),
    action,
    details,
    timestamp: new Date().toISOString()
  });
  saveData();
}

// ---- CSV parsing helper (handles quoted fields) ----
function parseCSVLine(line) {
  const fields = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        fields.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
  }
  fields.push(current);
  return fields;
}
// ------------------------------------------------

// Validation helpers
function validateExpense(expense) {
  if (!expense.amount || isNaN(expense.amount) || expense.amount <= 0) throw new Error('Amount must be a positive number');
  if (!expense.category || !data.categories.includes(expense.category)) throw new Error('Invalid category');
  // Parse and normalize date to YYYY-MM-DD (local time)
  if (!expense.date) throw new Error('Date is required');
  const d = new Date(expense.date);
  if (isNaN(d.getTime())) throw new Error('Invalid date');
  expense.date = d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  if (expense.note && typeof expense.note !== 'string') throw new Error('Note must be a string');
}

function validateCategory(name) {
  if (!name || typeof name !== 'string' || name.trim().length === 0) throw new Error('Category name must be non-empty');
  if (data.categories.includes(name.trim())) throw new Error('Category already exists');
  return name.trim();
}

// IPC Handlers – all mutations wrapped with withMutex
ipcMain.handle('get-expenses', (event, filters) => {
  // Return a sorted copy, do not mutate the source array
  let expenses = [...data.expenses];
  if (filters) {
    if (filters.search) {
      const s = filters.search.toLowerCase();
      expenses = expenses.filter(e => e.note.toLowerCase().includes(s) || e.category.toLowerCase().includes(s) || e.date.includes(s));
    }
    if (filters.category) {
      expenses = expenses.filter(e => e.category === filters.category);
    }
    if (filters.startDate) {
      expenses = expenses.filter(e => new Date(e.date) >= new Date(filters.startDate));
    }
    if (filters.endDate) {
      expenses = expenses.filter(e => new Date(e.date) <= new Date(filters.endDate));
    }
  }
  return expenses.sort((a, b) => new Date(b.date) - new Date(a.date));
});

ipcMain.handle('add-expense', (event, expense) =>
  withMutex(() => {
    validateExpense(expense);
    const newExpense = {
      id: Date.now() + Math.random().toString(36).substr(2, 5),
      amount: parseFloat(expense.amount),
      category: expense.category,
      date: expense.date,
      note: expense.note || '',
      createdAt: new Date().toISOString()
    };
    data.expenses.push(newExpense);
    logAudit('add-expense', `Added expense ${newExpense.amount} in ${newExpense.category} on ${newExpense.date}`);
    return newExpense;
  })
);

ipcMain.handle('update-expense', (event, id, updates) =>
  withMutex(() => {
    const index = data.expenses.findIndex(e => e.id === id);
    if (index === -1) throw new Error('Expense not found');
    const updated = { ...data.expenses[index], ...updates };
    validateExpense(updated);
    data.expenses[index] = updated;
    logAudit('update-expense', `Updated expense ${id}`);
    return updated;
  })
);

ipcMain.handle('delete-expense', (event, id) =>
  withMutex(() => {
    const index = data.expenses.findIndex(e => e.id === id);
    if (index === -1) throw new Error('Expense not found');
    const deleted = data.expenses.splice(index, 1)[0];
    logAudit('delete-expense', `Deleted expense ${deleted.amount} in ${deleted.category}`);
    return true;
  })
);

ipcMain.handle('get-categories', () => data.categories);

ipcMain.handle('add-category', (event, name) =>
  withMutex(() => {
    const cat = validateCategory(name);
    data.categories.push(cat);
    logAudit('add-category', `Added category ${cat}`);
    return cat;
  })
);

ipcMain.handle('delete-category', (event, name) =>
  withMutex(() => {
    const index = data.categories.indexOf(name);
    if (index === -1) throw new Error('Category not found');
    if (data.expenses.some(e => e.category === name)) throw new Error('Cannot delete category with associated expenses');
    data.categories.splice(index, 1);
    logAudit('delete-category', `Deleted category ${name}`);
    return true;
  })
);

ipcMain.handle('get-monthly-totals', () => {
  const totals = {};
  data.expenses.forEach(e => {
    const month = e.date.substring(0, 7); // YYYY-MM
    totals[month] = (totals[month] || 0) + e.amount;
  });
  return Object.entries(totals).sort().map(([month, total]) => ({ month, total }));
});

ipcMain.handle('get-category-breakdown', () => {
  const breakdown = {};
  data.expenses.forEach(e => {
    breakdown[e.category] = (breakdown[e.category] || 0) + e.amount;
  });
  return Object.entries(breakdown).map(([name, total]) => ({ name, total }));
});

ipcMain.handle('get-settings', () => data.settings);

ipcMain.handle('update-settings', (event, updates) =>
  withMutex(() => {
    // Validate role
    if (updates.role && !['owner', 'staff', 'readonly'].includes(updates.role)) throw new Error('Invalid role');
    Object.assign(data.settings, updates);
    logAudit('update-settings', `Settings updated: ${JSON.stringify(updates)}`);
    return data.settings;
  })
);

ipcMain.handle('get-audit-log', () => data.auditLog.slice().reverse());

ipcMain.handle('clear-audit-log', () =>
  withMutex(() => {
    if (data.settings.role !== 'owner') throw new Error('Only owner can clear audit log');
    const count = data.auditLog.length;
    data.auditLog = [];
    logAudit('clear-audit-log', `Cleared ${count} entries`);
    return count;
  })
);

ipcMain.handle('import-csv', async (event) => {
  const result = await dialog.showOpenDialog(mainWindow, {
    filters: [{ name: 'CSV Files', extensions: ['csv'] }],
    properties: ['openFile']
  });
  if (result.canceled) return { success: false, message: 'Import cancelled' };
  const filePath = result.filePaths[0];
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const lines = raw.split('\n').filter(line => line.trim() !== '');
    if (lines.length < 2) throw new Error('CSV must have header and at least one row');
    const headers = parseCSVLine(lines[0]).map(h => h.trim().toLowerCase());
    const required = ['amount', 'category', 'date'];
    for (const r of required) {
      if (!headers.includes(r)) throw new Error(`Missing required column: ${r}`);
    }
    // use mutex for the actual data mutation
    return await withMutex(() => {
      const imported = [];
      const errors = [];
      for (let i = 1; i < lines.length; i++) {
        const values = parseCSVLine(lines[i]).map(v => v.trim());
        if (values.length !== headers.length) {
          errors.push(`Row ${i+1}: incorrect column count`);
          continue;
        }
        const row = {};
        headers.forEach((h, idx) => { row[h] = values[idx]; });
        try {
          const expense = {
            amount: parseFloat(row.amount),
            category: row.category,
            date: row.date,
            note: row.note || ''
          };
          validateExpense(expense);
          expense.id = Date.now() + Math.random().toString(36).substr(2, 5) + '-' + i;
          expense.createdAt = new Date().toISOString();
          imported.push(expense);
        } catch (err) {
          errors.push(`Row ${i+1}: ${err.message}`);
        }
      }
      if (imported.length > 0) {
        data.expenses.push(...imported);
        logAudit('import-csv', `Imported ${imported.length} expenses from ${path.basename(filePath)}`);
      }
      return { success: true, imported: imported.length, errors };
    });
  } catch (err) {
    return { success: false, message: err.message };
  }
});

ipcMain.handle('export-csv', async (event, filters) => {
  const result = await dialog.showSaveDialog(mainWindow, {
    defaultPath: `expenses_${new Date().toISOString().slice(0,10)}.csv`,
    filters: [{ name: 'CSV Files', extensions: ['csv'] }]
  });
  if (result.canceled) return { success: false, message: 'Export cancelled' };
  let expenses = [...data.expenses];
  if (filters) {
    if (filters.startDate) {
      expenses = expenses.filter(e => new Date(e.date) >= new Date(filters.startDate));
    }
    if (filters.endDate) {
      expenses = expenses.filter(e => new Date(e.date) <= new Date(filters.endDate));
    }
  }
  const csvLines = ['amount,category,date,note'];
  expenses.forEach(e => {
    csvLines.push(`${e.amount},${e.category},${e.date},"${(e.note || '').replace(/"/g, '""')}"`);
  });
  fs.writeFileSync(result.filePath, csvLines.join('\n'), 'utf8');
  logAudit('export-csv', `Exported ${expenses.length} expenses to ${path.basename(result.filePath)}`);
  return { success: true, count: expenses.length };
});

ipcMain.handle('backup', async () => {
  const result = await dialog.showSaveDialog(mainWindow, {
    defaultPath: `expense_backup_${new Date().toISOString().slice(0,10)}.json`,
    filters: [{ name: 'JSON Backup', extensions: ['json'] }]
  });
  if (result.canceled) return { success: false, message: 'Backup cancelled' };
  try {
    fs.writeFileSync(result.filePath, JSON.stringify(data, null, 2), 'utf8');
    logAudit('backup', `Backup saved to ${path.basename(result.filePath)}`);
    return { success: true };
  } catch (err) {
    return { success: false, message: err.message };
  }
});

ipcMain.handle('restore', () =>
  withMutex(async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      filters: [{ name: 'JSON Backup', extensions: ['json'] }],
      properties: ['openFile']
    });
    if (result.canceled) return { success: false, message: 'Restore cancelled' };
    try {
      const raw = fs.readFileSync(result.filePaths[0], 'utf8');
      const restored = JSON.parse(raw);
      if (!restored.expenses || !restored.categories || !restored.settings) {
        throw new Error('Invalid backup file');
      }
      data.expenses = restored.expenses;
      data.categories = restored.categories;
      data.auditLog = restored.auditLog || [];
      data.settings = { ...data.settings, ...restored.settings };
      logAudit('restore', `Restored from ${path.basename(result.filePaths[0])}`);
      return { success: true };
    } catch (err) {
      return { success: false, message: err.message };
    }
  })
);

// First-run check
ipcMain.handle('is-first-run', () => {
  return data.expenses.length === 0 && data.auditLog.length === 0;
});

ipcMain.handle('generate-sample-data', () =>
  withMutex(() => {
    const sampleExpenses = [
      // 2024 data (spread across months)
      { amount: 85.20, category: 'Groceries', date: '2024-01-12', note: 'Weekly groceries' },
      { amount: 150.00, category: 'Utilities', date: '2024-01-15', note: 'Electric bill' },
      { amount: 40.00, category: 'Transport', date: '2024-01-18', note: 'Gas' },
      { amount: 22.50, category: 'Entertainment', date: '2024-01-22', note: 'Movie tickets' },
      { amount: 65.00, category: 'Health', date: '2024-01-25', note: 'Pharmacy' },
      { amount: 95.00, category: 'Groceries', date: '2024-02-05', note: 'Monthly stock up' },
      { amount: 130.00, category: 'Utilities', date: '2024-02-10', note: 'Water bill' },
      { amount: 50.00, category: 'Transport', date: '2024-02-14', note: 'Bus pass renewal' },
      { amount: 35.00, category: 'Entertainment', date: '2024-02-20', note: 'Concert ticket' },
      { amount: 200.00, category: 'Other', date: '2024-02-28', note: 'Gift' },
      { amount: 110.00, category: 'Groceries', date: '2024-03-08', note: 'Weekly groceries' },
      { amount: 140.00, category: 'Utilities', date: '2024-03-12', note: 'Internet and phone' },
      { amount: 30.00, category: 'Transport', date: '2024-03-16', note: 'Taxi fare' },
      { amount: 75.00, category: 'Health', date: '2024-03-22', note: 'Dentist copay' },
      { amount: 55.00, category: 'Entertainment', date: '2024-03-30', note: 'Streaming service' },
      { amount: 88.00, category: 'Groceries', date: '2024-04-02', note: 'Weekly groceries' },
      { amount: 160.00, category: 'Utilities', date: '2024-04-08', note: 'Gas bill' },
      { amount: 45.00, category: 'Transport', date: '2024-04-15', note: 'Uber ride' },
      { amount: 120.00, category: 'Entertainment', date: '2024-04-18', note: 'Amusement park tickets' },
      { amount: 70.00, category: 'Other', date: '2024-04-25', note: 'Donation' },
      { amount: 105.00, category: 'Groceries', date: '2024-05-06', note: 'Weekly groceries' },
      { amount: 135.00, category: 'Utilities', date: '2024-05-10', note: 'Electric bill' },
      { amount: 60.00, category: 'Transport', date: '2024-05-14', note: 'Car wash and gas' },
      { amount: 42.00, category: 'Health', date: '2024-05-20', note: 'Vitamin supplements' },
      { amount: 90.00, category: 'Entertainment', date: '2024-05-28', note: 'Theater play' },
      { amount: 112.00, category: 'Groceries', date: '2024-06-03', note: 'Weekly groceries' },
      { amount: 145.00, category: 'Utilities', date: '2024-06-07', note: 'Water bill' },
      { amount: 55.00, category: 'Transport', date: '2024-06-12', note: 'Train ticket' },
      { amount: 33.00, category: 'Entertainment', date: '2024-06-18', note: 'Mini golf' },
      { amount: 80.00, category: 'Other', date: '2024-06-25', note: 'Charity' },
      { amount: 98.00, category: 'Groceries', date: '2024-07-01', note: 'Weekly groceries' },
      { amount: 155.00, category: 'Utilities', date: '2024-07-05', note: 'Electric bill' },
      { amount: 70.00, category: 'Transport', date: '2024-07-10', note: 'Gas' },
      { amount: 25.00, category: 'Health', date: '2024-07-15', note: 'First aid kit' },
      { amount: 68.00, category: 'Entertainment', date: '2024-07-22', note: 'Bowling' },
      { amount: 120.00, category: 'Groceries', date: '2024-08-08', note: 'Monthly groceries' },
      { amount: 170.00, category: 'Utilities', date: '2024-08-12', note: 'Gas and water' },
      { amount: 48.00, category: 'Transport', date: '2024-08-16', note: 'Bus pass' },
      { amount: 90.00, category: 'Entertainment', date: '2024-08-25', note: 'Concert tickets' },
      // 2025 data (more recent, includes current months)
      { amount: 75.00, category: 'Groceries', date: '2025-01-04', note: 'New year shopping' },
      { amount: 165.00, category: 'Utilities', date: '2025-01-08', note: 'Electric bill' },
      { amount: 35.00, category: 'Transport', date: '2025-01-14', note: 'Gas' },
      { amount: 52.00, category: 'Health', date: '2025-01-20', note: 'Prescription' },
      { amount: 100.00, category: 'Entertainment', date: '2025-01-25', note: 'Gaming subscription' },
      { amount: 110.00, category: 'Groceries', date: '2025-02-02', note: 'Weekly groceries' },
      { amount: 145.00, category: 'Utilities', date: '2025-02-06', note: 'Internet and phone' },
      { amount: 40.00, category: 'Transport', date: '2025-02-12', note: 'Uber' },
      { amount: 85.00, category: 'Other', date: '2025-02-18', note: 'Gift for friend' },
      { amount: 65.00, category: 'Entertainment', date: '2025-02-22', note: 'Movie night' },
      { amount: 95.00, category: 'Groceries', date: '2025-03-03', note: 'Weekly groceries' },
      { amount: 155.00, category: 'Utilities', date: '2025-03-07', note: 'Gas bill' },
      { amount: 50.00, category: 'Transport', date: '2025-03-11', note: 'Train ticket' },
      { amount: 30.00, category: 'Health', date: '2025-03-15', note: 'Hand sanitizer' },
      { amount: 77.00, category: 'Entertainment', date: '2025-03-20', note: 'Arcade' },
      { amount: 135.00, category: 'Groceries', date: '2025-03-25', note: 'Monthly stock up' },
      { amount: 200.00, category: 'Utilities', date: '2025-03-29', note: 'Electric and water' },
      { amount: 45.00, category: 'Transport', date: '2025-04-02', note: 'Gas' },
      { amount: 20.00, category: 'Entertainment', date: '2025-04-06', note: 'Streaming' },
      { amount: 88.00, category: 'Other', date: '2025-04-10', note: 'Donation' },
      // Additional current month (April 2025) to ensure recent data
      { amount: 120.00, category: 'Groceries', date: '2025-04-12', note: 'Weekly groceries' },
      { amount: 180.00, category: 'Utilities', date: '2025-04-15', note: 'Internet bill' },
      { amount: 55.00, category: 'Transport', date: '2025-04-18', note: 'Bus pass' },
      { amount: 40.00, category: 'Health', date: '2025-04-22', note: 'Pharmacy' },
    ];
    sampleExpenses.forEach(e => {
      e.id = Date.now() + Math.random().toString(36).substr(2, 5);
      e.createdAt = new Date().toISOString();
      data.expenses.push(e);
    });
    logAudit('generate-sample-data', `Generated ${sampleExpenses.length} sample expenses`);
    return sampleExpenses.length;
  })
);

// ---- Window control IPC handlers ----
ipcMain.handle('minimize-window', () => {
  if (mainWindow) mainWindow.minimize();
});

ipcMain.handle('maximize-window', () => {
  if (mainWindow) {
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
  }
});

ipcMain.handle('close-window', () => {
  if (mainWindow) mainWindow.close();
});

// ---------------------------------------

function createWindow() {
  const isMac = process.platform === 'darwin';

  const winOptions = {
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    },
    show: false,
    backgroundColor: '#667eea' // match gradient start
  };

  if (isMac) {
    // On macOS: hide the title bar and show traffic lights over content
    winOptions.titleBarStyle = 'hiddenInset';
    winOptions.trafficLightPosition = { x: 10, y: 10 };
    winOptions.frame = true; // keep native window frame (hiddenInset)
  } else {
    // On Windows/Linux: frameless, custom window controls in header
    winOptions.frame = false;
    // No titleBarOverlay – we use custom buttons in the header
  }

  mainWindow = new BrowserWindow(winOptions);

  mainWindow.loadFile(path.join(__dirname, 'index.html'));

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  loadData();
  createWindow();
});

app.on('window-all-closed', () => {
  if (!isMac) app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
