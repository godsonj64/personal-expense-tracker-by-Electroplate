# Expense Tracker

A personal expense tracker built with Electron. Add expenses with category, date, and note. View monthly totals, category breakdown, and simple charts. Includes enterprise-grade features: audit log, role-based access, CSV import/export, backup/restore, and settings.

## Features

- **Expenses**: Add, edit, delete expenses with amount, category, date, and note. Search and filter.
- **Reports**: Monthly totals bar chart, category breakdown pie chart, key performance indicators (current month total, average per day, all-time total).
- **Categories**: Manage custom categories.
- **Audit Log**: Track all changes with timestamps.
- **Settings**: Configure business name, user role (owner, staff, read-only), theme density.
- **Data Management**: Import/export CSV, backup/restore JSON, generate sample data.

## Run Instructions

```bash
npm install
npm start
```

## Usage

- First run shows a welcome screen with option to load sample data or start fresh.
- Use the sidebar to navigate between views.
- Use the search bar to filter expenses.
- Header buttons provide import, export, backup, and restore.
- Role-based restrictions: owner can do everything, staff can add/edit/delete but not access settings, read-only can only view.

## Data Storage

Data is stored locally in a JSON file at `app.getPath('userData')/data.json`. Backup creates a copy of this file.

## System Requirements

- Node.js 20+
- Electron ^33.0.0 (included in devDependencies)
