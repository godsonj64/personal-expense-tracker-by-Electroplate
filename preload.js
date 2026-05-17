const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  // Expenses
  getExpenses: (filters) => ipcRenderer.invoke('get-expenses', filters),
  addExpense: (expense) => ipcRenderer.invoke('add-expense', expense),
  updateExpense: (id, updates) => ipcRenderer.invoke('update-expense', id, updates),
  deleteExpense: (id) => ipcRenderer.invoke('delete-expense', id),

  // Categories
  getCategories: () => ipcRenderer.invoke('get-categories'),
  addCategory: (name) => ipcRenderer.invoke('add-category', name),
  deleteCategory: (name) => ipcRenderer.invoke('delete-category', name),

  // Reports
  getMonthlyTotals: () => ipcRenderer.invoke('get-monthly-totals'),
  getCategoryBreakdown: () => ipcRenderer.invoke('get-category-breakdown'),

  // Settings
  getSettings: () => ipcRenderer.invoke('get-settings'),
  updateSettings: (updates) => ipcRenderer.invoke('update-settings', updates),

  // Audit
  getAuditLog: () => ipcRenderer.invoke('get-audit-log'),
  clearAuditLog: () => ipcRenderer.invoke('clear-audit-log'),

  // Import/Export
  importCSV: () => ipcRenderer.invoke('import-csv'),
  exportCSV: (filters) => ipcRenderer.invoke('export-csv', filters),

  // Backup
  backup: () => ipcRenderer.invoke('backup'),
  restore: () => ipcRenderer.invoke('restore'),

  // First run
  isFirstRun: () => ipcRenderer.invoke('is-first-run'),
  generateSampleData: () => ipcRenderer.invoke('generate-sample-data'),

  // Window controls
  minimizeWindow: () => ipcRenderer.invoke('minimize-window'),
  maximizeWindow: () => ipcRenderer.invoke('maximize-window'),
  closeWindow: () => ipcRenderer.invoke('close-window'),
});
