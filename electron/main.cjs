const { app, BrowserWindow, ipcMain, shell, dialog, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');

// Handle Windows Taskbar app grouping and icon issues
app.setAppUserModelId('com.hotelmauliguesthouse.app');

const isDev = !app.isPackaged;

// ============================================================
// PATHS & LOGGING SETUP
// ============================================================
const DATA_DIR = path.join(app.getPath('appData'), 'hotel-mauli-guest-house');
const DB_PATH = path.join(DATA_DIR, 'hotel_mauli.db');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const BILLING_DIR = path.join(DATA_DIR, 'Billing');
const LOGS_DIR = path.join(DATA_DIR, 'logs');
const UPDATER_LOG_PATH = path.join(LOGS_DIR, 'updater.log');
const STORE_KEY = 'mauli-guest-house-storage';

// Initialize Encrypted Local Vault
const vault = require('./vault.cjs');
vault.initVault(DATA_DIR);

// Ensure all application directories exist
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });
if (!fs.existsSync(BILLING_DIR)) fs.mkdirSync(BILLING_DIR, { recursive: true });
if (!fs.existsSync(LOGS_DIR)) fs.mkdirSync(LOGS_DIR, { recursive: true });

// Setup electron-log for updater & application events
const log = require('electron-log');
log.transports.file.resolvePathFn = () => UPDATER_LOG_PATH;
log.transports.file.level = 'info';
log.transports.file.format = '[{y}-{m}-{d} {h}:{i}:{s}.{ms}] [{level}] {text}';
log.transports.file.maxSize = 10 * 1024 * 1024; // 10 MB rotate limit
log.transports.console.level = 'info';

log.info('============================================================');
log.info(`[App] HOTEL MAULI GUEST HOUSE starting (v${app.getVersion()})`);
log.info(`[App] Environment: isPackaged=${app.isPackaged}, isDev=${isDev}`);
log.info(`[App] Data Directory: ${DATA_DIR}`);
log.info(`[App] Updater Log: ${UPDATER_LOG_PATH}`);
log.info('============================================================');

// ============================================================
// AUTO-UPDATER (electron-updater)
// ============================================================
let mainWindow = null; // Reference to send IPC events to renderer
let isManualCheck = false; // Track whether the current check was manual
let updateCheckInterval = null;
let isUpdateDownloaded = false;
let downloadedUpdateInfo = null;

function setupAutoUpdater() {
  log.info(`[Updater] setupAutoUpdater called. App version: ${app.getVersion()}, isPackaged: ${app.isPackaged}`);

  // Only run auto-updater in production (packaged) builds
  if (isDev) {
    log.info('[Updater] Running in development mode (unpackaged). Skipping auto-updater.');
    return;
  }

  let autoUpdater;
  try {
    autoUpdater = require('electron-updater').autoUpdater;
  } catch (err) {
    log.error('[Updater] Failed to load electron-updater:', err);
    return;
  }

  // Configuration
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = false; // Controlled quit & install
  autoUpdater.allowDowngrade = false;
  autoUpdater.logger = log;

  // --- Event Handlers ---
  autoUpdater.on('checking-for-update', () => {
    log.info('[Updater] Checking for updates on GitHub Releases...');
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('update-checking');
    }
  });

  autoUpdater.on('update-available', (info) => {
    log.info(`[Updater] Update available: v${info.version} (current installed: v${app.getVersion()}). Downloading automatically...`);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('update-available', {
        version: info.version,
        releaseDate: info.releaseDate,
      });
    }
  });

  autoUpdater.on('update-not-available', (info) => {
    log.info(`[Updater] Update not available. Already on latest version: v${info.version}`);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('update-not-available', {
        version: info.version,
      });
    }
  });

  autoUpdater.on('download-progress', (progress) => {
    const pct = Math.round(progress.percent);
    log.info(`[Updater] Download progress: ${pct}% (${Math.round((progress.bytesPerSecond || 0) / 1024)} KB/s - ${Math.round((progress.transferred || 0) / (1024 * 1024))}MB / ${Math.round((progress.total || 0) / (1024 * 1024))}MB)`);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('update-download-progress', {
        percent: pct,
        bytesPerSecond: progress.bytesPerSecond,
        transferred: progress.transferred,
        total: progress.total,
      });
    }
  });

  autoUpdater.on('update-downloaded', (info) => {
    isUpdateDownloaded = true;
    downloadedUpdateInfo = info;
    log.info(`[Updater] Update v${info.version} downloaded successfully! Ready to apply.`);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('update-downloaded', {
        version: info.version,
        releaseDate: info.releaseDate,
      });
    }
  });

  autoUpdater.on('error', (err) => {
    log.error('[Updater] Error during update process:', err?.stack || err?.message || err);
    if (isManualCheck && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('update-error', {
        message: 'Unable to check for updates. Please try again later.',
      });
    }
    isManualCheck = false;
  });

  // --- IPC Handlers ---
  ipcMain.handle('update:check', async () => {
    try {
      isManualCheck = true;
      log.info('[Updater] Manual update check triggered from user interface.');
      const result = await autoUpdater.checkForUpdates();
      return { success: true, version: result?.updateInfo?.version };
    } catch (err) {
      isManualCheck = false;
      log.error('[Updater] Manual check error:', err?.message || err);
      return { success: false, error: 'Unable to check for updates. Please try again later.' };
    }
  });

  ipcMain.handle('update:install', () => {
    log.info('[Updater] update:install invoked. Saving SQLite and applying update with silent restart...');
    prepareForQuitAndInstall();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.destroy();
    }
    // silent install (true), relaunch after (true)
    autoUpdater.quitAndInstall(true, true);
  });

  // --- Automatic check schedule ---
  // On launch: check immediately (500ms after window creation)
  setTimeout(() => {
    log.info('[Updater] Initial on-launch update check starting...');
    isManualCheck = false;
    autoUpdater.checkForUpdates().catch((err) => {
      log.warn('[Updater] Initial on-launch check failed (silent):', err?.message);
    });
  }, 500);

  // Periodic check: every 4 hours
  const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;
  updateCheckInterval = setInterval(() => {
    log.info('[Updater] Running periodic update check...');
    isManualCheck = false;
    autoUpdater.checkForUpdates().catch((err) => {
      log.warn('[Updater] Periodic check failed (silent):', err?.message);
    });
  }, FOUR_HOURS_MS);
}

function prepareForQuitAndInstall() {
  log.info('[DB] prepareForQuitAndInstall: flushing database and closing resources...');
  if (saveInterval) {
    clearInterval(saveInterval);
    saveInterval = null;
  }
  if (updateCheckInterval) {
    clearInterval(updateCheckInterval);
    updateCheckInterval = null;
  }
  saveDatabase();
  if (database) {
    try {
      database.close();
      database = null;
      log.info('[DB] SQLite closed cleanly before update install.');
    } catch (err) {
      log.error('[DB] Error closing SQLite before update:', err);
    }
  }
}

// ============================================================
// SQLITE DATABASE (sql.js — WASM-based, no native build)
// ============================================================
let database = null;

async function openDatabase() {
  try {
    const initSqlJs = require('sql.js');
    const SQL = await initSqlJs();

    // Load existing database file or create new one
    if (fs.existsSync(DB_PATH)) {
      const fileBuffer = fs.readFileSync(DB_PATH);
      database = new SQL.Database(fileBuffer);
      console.log('[DB] SQLite loaded from:', DB_PATH);
    } else {
      database = new SQL.Database();
      console.log('[DB] New SQLite database created.');
    }

    initSchema();
    saveDatabase(); // Persist to disk immediately after schema init
    return true;
  } catch (err) {
    console.error('[DB] Failed to open SQLite:', err);
    return false;
  }
}

function saveDatabase() {
  if (!database) return;
  try {
    const data = database.export();
    const buffer = Buffer.from(data);
    fs.writeFileSync(DB_PATH, buffer);
  } catch (err) {
    console.error('[DB] Failed to save database to disk:', err);
  }
}

// Auto-save every 10 seconds to prevent data loss on crash
let saveInterval = null;
function startAutoSave() {
  if (saveInterval) clearInterval(saveInterval);
  saveInterval = setInterval(() => {
    saveDatabase();
  }, 10000);
}

function initSchema() {
  if (!database) return;

  // Key-Value store for Zustand state persistence (replaces electron-store)
  database.run(`
    CREATE TABLE IF NOT EXISTS state_kv (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT DEFAULT (datetime('now'))
    );
  `);

  // Persistent synchronization queue
  database.run(`
    CREATE TABLE IF NOT EXISTS sync_queue (
      operation_id TEXT PRIMARY KEY,
      module TEXT NOT NULL,
      record_id TEXT NOT NULL,
      operation_type TEXT NOT NULL,
      payload TEXT,
      timestamp TEXT NOT NULL,
      retry_count INTEGER DEFAULT 0,
      max_retries INTEGER DEFAULT 10,
      status TEXT NOT NULL DEFAULT 'Pending',
      device TEXT DEFAULT 'desktop',
      checksum TEXT,
      error_message TEXT
    );
  `);

  // Synchronization logs (rotated automatically)
  database.run(`
    CREATE TABLE IF NOT EXISTS sync_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp TEXT NOT NULL,
      module TEXT,
      record_id TEXT,
      operation TEXT,
      source_device TEXT,
      destination TEXT,
      result TEXT,
      retry_count INTEGER DEFAULT 0,
      duration_ms INTEGER,
      error_message TEXT
    );
  `);

  // Indexes for queue processing
  database.run(`CREATE INDEX IF NOT EXISTS idx_sync_queue_status ON sync_queue(status);`);
  database.run(`CREATE INDEX IF NOT EXISTS idx_sync_logs_timestamp ON sync_logs(timestamp);`);

  // Uploads queued by old versions sent the raw booking (signature and ID
  // images included), which the cloud rejected ("no 'advance' column"). They
  // are Failed and never retried; the bookings themselves are in the app's
  // state and are re-sent by the current mapping. Drop the stale copies so
  // the images are not kept in the queue.
  database.run(
    `DELETE FROM sync_queue WHERE status = 'Failed' AND (payload LIKE '%"digitalSignature"%' OR payload LIKE '%"identityProof"%')`
  );

  console.log('[DB] Schema initialized.');
}

// ============================================================
// DATABASE BACKUP ENGINE
// ============================================================
function createPrelaunchBackup() {
  if (!fs.existsSync(DB_PATH)) return;
  try {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const ts = `${now.getFullYear()}_${pad(now.getMonth() + 1)}_${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const backupName = `hotel_mauli_prelaunch_${ts}.db`;
    const backupPath = path.join(BACKUP_DIR, backupName);
    fs.copyFileSync(DB_PATH, backupPath);
    log.info(`[Backup] Pre-launch timestamped backup saved prior to database load: ${backupName}`);
  } catch (err) {
    log.error('[Backup] Failed to create pre-launch backup:', err);
  }
}

function createBackup(reason = 'scheduled') {
  if (!fs.existsSync(DB_PATH)) return null;

  try {
    // Save current state to disk first
    saveDatabase();

    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const ts = `${now.getFullYear()}_${pad(now.getMonth() + 1)}_${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const backupName = `hotel_mauli_${ts}.db`;
    const backupPath = path.join(BACKUP_DIR, backupName);

    // Copy database file to backup
    fs.copyFileSync(DB_PATH, backupPath);

    // Verify backup integrity
    const stat = fs.statSync(backupPath);
    if (stat.size === 0) {
      fs.unlinkSync(backupPath);
      console.error('[Backup] Backup file is empty, removed:', backupPath);
      return null;
    }

    // Also archive the local encrypted vault directory along with the database backup
    const vaultDir = vault.getVaultDir();
    if (fs.existsSync(vaultDir)) {
      const vaultBackupDir = path.join(BACKUP_DIR, `vault_${ts}`);
      fs.mkdirSync(vaultBackupDir, { recursive: true });
      for (const f of fs.readdirSync(vaultDir)) {
        try {
          fs.copyFileSync(path.join(vaultDir, f), path.join(vaultBackupDir, f));
        } catch (copyErr) {
          console.warn('[Backup] Failed to copy vault file:', f, copyErr);
        }
      }
    }

    console.log(`[Backup] Created (${reason}): ${backupName} (${(stat.size / 1024).toFixed(1)} KB)`);
    return backupPath;
  } catch (err) {
    console.error('[Backup] Failed to create backup:', err);
    return null;
  }
}

function rotateBackups() {
  try {
    const files = fs.readdirSync(BACKUP_DIR)
      .filter(f => f.startsWith('hotel_mauli_') && f.endsWith('.db'))
      .map(f => ({
        name: f,
        path: path.join(BACKUP_DIR, f),
        time: fs.statSync(path.join(BACKUP_DIR, f)).mtime.getTime(),
      }))
      .sort((a, b) => b.time - a.time); // newest first

    if (files.length <= 7) return; // Keep at least 7

    const now = Date.now();
    const DAY = 86400000;
    const WEEK = 7 * DAY;
    const MONTH = 30 * DAY;

    const kept = new Set();

    // Keep daily backups for 7 days
    const dailyCutoff = now - 7 * DAY;
    for (const f of files) {
      if (f.time >= dailyCutoff) kept.add(f.name);
    }

    // Keep weekly backups for 4 weeks
    for (let w = 0; w < 4; w++) {
      const weekStart = now - (w + 1) * WEEK;
      const weekEnd = now - w * WEEK;
      const weekFile = files.find(f => f.time >= weekStart && f.time < weekEnd && !kept.has(f.name));
      if (weekFile) kept.add(weekFile.name);
    }

    // Keep monthly backups for 12 months
    for (let m = 0; m < 12; m++) {
      const monthStart = now - (m + 1) * MONTH;
      const monthEnd = now - m * MONTH;
      const monthFile = files.find(f => f.time >= monthStart && f.time < monthEnd && !kept.has(f.name));
      if (monthFile) kept.add(monthFile.name);
    }

    // Always keep the newest backup
    if (files.length > 0) kept.add(files[0].name);

    // Delete files not in the kept set
    for (const f of files) {
      if (!kept.has(f.name)) {
        try {
          fs.unlinkSync(f.path);
          console.log('[Backup] Rotated out:', f.name);
        } catch (e) {}
      }
    }
  } catch (err) {
    console.error('[Backup] Rotation failed:', err);
  }
}

// ============================================================
// LEGACY DATA MIGRATION (from electron-store JSON to SQLite)
// ============================================================
function migrateLegacyDataIfNeeded() {
  if (!database) return;

  // Check if we already have data in SQLite
  const existingRows = database.exec('SELECT value FROM state_kv WHERE key = ?', [STORE_KEY]);
  if (existingRows.length > 0 && existingRows[0].values.length > 0) {
    console.log('[Migration] SQLite already has state data. Skipping legacy migration.');
    return;
  }

  // Try to load from electron-store JSON files
  let currentData = {};
  let currentState = {};
  let migrationHappened = false;

  // Try electron-store first
  try {
    const Store = require('electron-store');
    const store = new Store();
    currentData = store.get(STORE_KEY) || store.get('lodge-manager-storage') || {};
    currentState = currentData.state || {};
  } catch (e) {
    console.warn('[Migration] electron-store not available:', e.message);
  }

  const legacyPaths = [
    path.join(app.getPath('appData'), 'lodge-manager', 'config.json'),
    path.join(app.getPath('appData'), 'vite_react_shadcn_ts', 'config.json'),
  ];

  // Merge from legacy JSON files
  for (const legacyPath of legacyPaths) {
    if (fs.existsSync(legacyPath)) {
      try {
        const raw = fs.readFileSync(legacyPath, 'utf8');
        const parsed = JSON.parse(raw);
        const legacyState = parsed[STORE_KEY]?.state || parsed['lodge-manager-storage']?.state || parsed.state || parsed;

        if (legacyState && typeof legacyState === 'object') {
          for (const key of ['rooms', 'bookings', 'history', 'staff', 'staffLogs']) {
            if (Array.isArray(legacyState[key])) {
              const existing = currentState[key] || [];
              const existingIds = new Set(existing.map(item => item.id || item.roomNo || item.name));
              for (const item of legacyState[key]) {
                const itemId = item.id || item.roomNo || item.name;
                if (itemId && !existingIds.has(itemId)) {
                  existing.push(item);
                  existingIds.add(itemId);
                  migrationHappened = true;
                }
              }
              currentState[key] = existing;
            }
          }

          if (legacyState.roomStatus && typeof legacyState.roomStatus === 'object') {
            currentState.roomStatus = { ...legacyState.roomStatus, ...(currentState.roomStatus || {}) };
            migrationHappened = true;
          }
          if (legacyState.invoiceSettings && !currentState.invoiceSettings) {
            currentState.invoiceSettings = legacyState.invoiceSettings;
            migrationHappened = true;
          }
        }
      } catch (err) {
        console.error(`[Migration] Failed to read legacy file ${legacyPath}:`, err);
      }
    }
  }

  // If we have any data, migrate it to SQLite
  if (Object.keys(currentState).length > 0 || Object.keys(currentData).length > 0) {
    const payload = JSON.stringify({ state: currentState, version: currentData.version || 0 });
    database.run('INSERT OR REPLACE INTO state_kv (key, value, updated_at) VALUES (?, ?, datetime(\'now\'))', [STORE_KEY, payload]);
    saveDatabase();
    console.log(`[Migration] Migrated state to SQLite (${(payload.length / 1024).toFixed(1)} KB). Legacy merge: ${migrationHappened}`);
  }
}

// ============================================================
// IPC HANDLERS
// ============================================================
// Windows/Electron: after a native alert()/confirm() closes (or a child window
// closes), Chromium can leave the page without keyboard focus — text can't be
// typed or selected until the window is re-activated. Blur + focus restores it.
function restoreWindowFocus(win) {
  if (!win || win.isDestroyed()) return;
  win.blur();
  win.focus();
  win.webContents.focus();
}

function registerIpcHandlers() {

  // --- Window focus restore (called by renderer after native dialogs) ---
  ipcMain.on('window:refocus', (event) => {
    restoreWindowFocus(BrowserWindow.fromWebContents(event.sender));
  });

  // --- State Key-Value Storage (Zustand persistence) ---
  ipcMain.handle('db:get', (_event, key) => {
    if (!database) return null;
    try {
      const result = database.exec('SELECT value FROM state_kv WHERE key = ?', [key]);
      if (result.length > 0 && result[0].values.length > 0) {
        return JSON.parse(result[0].values[0][0]);
      }
      return null;
    } catch (err) {
      console.error('[IPC db:get] Error:', err);
      return null;
    }
  });

  ipcMain.handle('db:set', (_event, key, value) => {
    if (!database) return false;
    try {
      const json = JSON.stringify(value);
      database.run('INSERT OR REPLACE INTO state_kv (key, value, updated_at) VALUES (?, ?, datetime(\'now\'))', [key, json]);
      // Don't saveDatabase() here on every write — let auto-save handle it for performance
      return true;
    } catch (err) {
      console.error('[IPC db:set] Error:', err);
      return false;
    }
  });

  ipcMain.handle('db:delete', (_event, key) => {
    if (!database) return false;
    try {
      database.run('DELETE FROM state_kv WHERE key = ?', [key]);
      return true;
    } catch (err) {
      console.error('[IPC db:delete] Error:', err);
      return false;
    }
  });

  ipcMain.handle('db:migrate', () => {
    migrateLegacyDataIfNeeded();
    return true;
  });

  // --- Sync Queue IPC ---
  // A change that was being sent when the app closed stayed 'Uploading' and was
  // never picked up again. Older ones are left alone: newer data has gone since.
  try {
    if (database) {
      database.run("UPDATE sync_queue SET status = 'Pending' WHERE status = 'Uploading' AND timestamp > ?", [new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()]);
      database.run("UPDATE sync_queue SET status = 'Failed', error_message = 'Interrupted while sending' WHERE status = 'Uploading'");
    }
  } catch (err) {
    console.error('[SyncQueue] Could not reset interrupted uploads:', err);
  }

  ipcMain.handle('sync:enqueue', (_event, operation) => {
    if (!database) return false;
    try {
      database.run(`
        INSERT OR REPLACE INTO sync_queue (operation_id, module, record_id, operation_type, payload, timestamp, retry_count, status, device, checksum)
        VALUES (?, ?, ?, ?, ?, ?, 0, 'Pending', ?, ?)
      `, [
        operation.operation_id,
        operation.module,
        operation.record_id,
        operation.operation_type,
        operation.payload ? JSON.stringify(operation.payload) : null,
        operation.timestamp || new Date().toISOString(),
        operation.device || 'desktop',
        operation.checksum || null
      ]);
      return true;
    } catch (err) {
      console.error('[IPC sync:enqueue] Error:', err);
      return false;
    }
  });

  ipcMain.handle('sync:getPending', () => {
    if (!database) return [];
    try {
      const result = database.exec("SELECT operation_id, module, record_id, operation_type, payload, timestamp, retry_count, status, device, checksum, error_message FROM sync_queue WHERE status IN ('Pending', 'Retrying') ORDER BY timestamp ASC LIMIT 50");
      if (result.length === 0) return [];
      const cols = result[0].columns;
      return result[0].values.map(row => {
        const obj = {};
        cols.forEach((col, i) => { obj[col] = row[i]; });
        if (obj.payload) {
          try { obj.payload = JSON.parse(obj.payload); } catch (e) {}
        }
        return obj;
      });
    } catch (err) {
      console.error('[IPC sync:getPending] Error:', err);
      return [];
    }
  });

  ipcMain.handle('sync:updateStatus', (_event, operationId, status, errorMessage) => {
    if (!database) return false;
    try {
      // The sync engine decides what is a real refusal and what is only temporary
      // (no internet, expired sign-in). Guessing again here lost changes for good.
      const finalStatus = status;

      if (finalStatus === 'Completed') {
        database.run('DELETE FROM sync_queue WHERE operation_id = ?', [operationId]);
      } else if (finalStatus === 'Retrying' || finalStatus === 'Failed') {
        database.run(
          'UPDATE sync_queue SET status = ?, retry_count = retry_count + 1, error_message = ? WHERE operation_id = ?',
          [finalStatus, errorMessage || null, operationId]
        );
      } else {
        database.run('UPDATE sync_queue SET status = ? WHERE operation_id = ?', [finalStatus, operationId]);
      }
      return true;
    } catch (err) {
      console.error('[IPC sync:updateStatus] Error:', err);
      return false;
    }
  });

  ipcMain.handle('sync:getQueueSize', () => {
    if (!database) return 0;
    try {
      const result = database.exec("SELECT COUNT(*) as count FROM sync_queue WHERE status IN ('Pending', 'Retrying', 'Uploading')");
      return result.length > 0 ? result[0].values[0][0] : 0;
    } catch (err) {
      return 0;
    }
  });

  ipcMain.handle('sync:clearCompleted', () => {
    if (!database) return false;
    try {
      database.run("DELETE FROM sync_queue WHERE status = 'Completed'");
      return true;
    } catch (err) {
      return false;
    }
  });

  // --- Sync Log IPC ---
  ipcMain.handle('sync:addLog', (_event, log) => {
    if (!database) return false;
    try {
      database.run(`
        INSERT INTO sync_logs (timestamp, module, record_id, operation, source_device, destination, result, retry_count, duration_ms, error_message)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [
        log.timestamp || new Date().toISOString(),
        log.module, log.record_id, log.operation,
        log.source_device || 'desktop', log.destination || 'supabase',
        log.result, log.retry_count || 0, log.duration_ms || 0, log.error_message || null
      ]);
      return true;
    } catch (err) {
      return false;
    }
  });

  ipcMain.handle('sync:rotateLogs', () => {
    if (!database) return false;
    try {
      database.run("DELETE FROM sync_logs WHERE timestamp < datetime('now', '-30 days')");
      return true;
    } catch (err) {
      return false;
    }
  });

  // --- Backup IPC ---
  ipcMain.handle('db:backup', () => {
    return createBackup('manual');
  });

  ipcMain.handle('db:getBackups', () => {
    try {
      return fs.readdirSync(BACKUP_DIR)
        .filter(f => f.startsWith('hotel_mauli_') && f.endsWith('.db'))
        .map(f => ({
          name: f,
          size: fs.statSync(path.join(BACKUP_DIR, f)).size,
          time: fs.statSync(path.join(BACKUP_DIR, f)).mtime.toISOString(),
        }))
        .sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime());
    } catch (err) {
      return [];
    }
  });

  // Safe PDF Path Helper (Prevents Directory Traversal)
  function getSafeBillingPdfPath(filename) {
    if (!filename || typeof filename !== 'string') return null;
    if (filename.includes('..') || filename.includes('/') || filename.includes('\\')) return null;
    const safeName = path.basename(filename);
    if (!safeName || safeName === '.' || safeName === '..') return null;
    const resolvedBillingDir = path.resolve(BILLING_DIR);
    const resolvedPath = path.resolve(BILLING_DIR, safeName);
    if (resolvedPath !== resolvedBillingDir && !resolvedPath.startsWith(resolvedBillingDir + path.sep)) {
      return null;
    }
    return resolvedPath;
  }

  // --- PDF IPC ---
  ipcMain.handle('pdf:generate', async (_event, filename, htmlContent) => {
    try {
      const filePath = getSafeBillingPdfPath(filename);
      if (!filePath) {
        console.error('[IPC pdf:generate] Invalid or traversing path rejected:', filename);
        return false;
      }
      
      // Create a hidden window to render the HTML
      let pdfWin = new BrowserWindow({
        width: 1000,
        height: 1200,
        show: false,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true
        }
      });

      const html = `
        <!DOCTYPE html>
        <html>
          <head>
            <style>
              body { margin: 0; padding: 0; background: white; font-family: sans-serif; }
              .pdf-container { width: 210mm; padding: 0; margin: 0; }
            </style>
          </head>
          <body>
            <div class="pdf-container">
              ${htmlContent}
            </div>
          </body>
        </html>
      `;
      
      await pdfWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      
      const pdfBuffer = await pdfWin.webContents.printToPDF({
        printBackground: true,
        pageSize: 'A4',
        margins: { marginType: 'none' } // No margins, rely on the HTML padding
      });
      
      fs.writeFileSync(filePath, pdfBuffer);
      pdfWin.close();
      
      return true;
    } catch (err) {
      console.error('[IPC pdf:generate] Error:', err);
      return false;
    }
  });

  ipcMain.handle('pdf:save', (_event, filename, base64) => {
    try {
      const filePath = getSafeBillingPdfPath(filename);
      if (!filePath) {
        console.error('[IPC pdf:save] Path traversal rejected:', filename);
        return false;
      }
      const buffer = Buffer.from(base64, 'base64');
      fs.writeFileSync(filePath, buffer);
      return true;
    } catch (err) {
      console.error('[IPC pdf:save] Error:', err);
      return false;
    }
  });

  ipcMain.handle('pdf:exists', (_event, filename) => {
    try {
      const filePath = getSafeBillingPdfPath(filename);
      if (!filePath) return false;
      return fs.existsSync(filePath);
    } catch (err) {
      return false;
    }
  });

  ipcMain.handle('pdf:open', async (_event, filename) => {
    try {
      if (typeof filename !== 'string' || !filename.toLowerCase().endsWith('.pdf')) {
        console.error('[IPC pdf:open] Non-PDF rejected:', filename);
        return false;
      }
      const filePath = getSafeBillingPdfPath(filename);
      if (!filePath) {
        console.error('[IPC pdf:open] Path traversal rejected:', filename);
        return false;
      }
      if (fs.existsSync(filePath)) {
        await shell.openPath(filePath);
        return true;
      }
      return false;
    } catch (err) {
      console.error('[IPC pdf:open] Error:', err);
      return false;
    }
  });

  ipcMain.handle('pdf:saveAs', async (_event, defaultFilename, htmlContent) => {
    try {
      const win = BrowserWindow.getFocusedWindow() || mainWindow;
      const { canceled, filePath } = await dialog.showSaveDialog(win, {
        title: 'Save Salary Slip as PDF',
        defaultPath: defaultFilename || 'Salary_Slip.pdf',
        filters: [
          { name: 'PDF Document', extensions: ['pdf'] }
        ]
      });

      if (canceled || !filePath) {
        return { success: false, canceled: true };
      }

      let pdfWin = new BrowserWindow({
        width: 1000,
        height: 1200,
        show: false,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true
        }
      });

      const html = `
        <!DOCTYPE html>
        <html>
          <head>
            <meta charset="utf-8">
            <style>
              @page {
                size: A4 portrait;
                margin: 12mm 15mm 15mm 15mm;
              }
              body {
                margin: 0;
                padding: 0;
                background: white;
                color: #000;
                font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
                -webkit-print-color-adjust: exact;
                print-color-adjust: exact;
              }
              .pdf-page-container {
                width: 100%;
                margin: 0;
                padding: 0;
              }
            </style>
          </head>
          <body>
            <div class="pdf-page-container">
              ${htmlContent}
            </div>
          </body>
        </html>
      `;

      await pdfWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);

      const pdfBuffer = await pdfWin.webContents.printToPDF({
        printBackground: true,
        pageSize: 'A4',
        margins: { marginType: 'none' }
      });

      fs.writeFileSync(filePath, pdfBuffer);
      pdfWin.close();

      return { success: true, filePath };
    } catch (err) {
      console.error('[IPC pdf:saveAs] Error:', err);
      return { success: false, error: err.message };
    }
  });

  // --- Silent printing for phone print jobs (18 Dec 2026) ---
  // The printers Windows knows, for the "prints for the phones" setting.
  ipcMain.handle('print:list', async () => {
    try {
      const target = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
      if (!target) return [];
      const list = await target.webContents.getPrintersAsync();
      return list.map((p) => ({ name: p.name, displayName: p.displayName || p.name, isDefault: !!p.isDefault }));
    } catch (err) {
      log.warn('[IPC print:list] failed:', err?.message || err);
      return [];
    }
  });

  // Prints an HTML page (A4) on a printer with no dialog. Used for phone print jobs.
  // The page is written to a temp file first: phone PDFs become large images.
  let silentBusy = Promise.resolve();
  ipcMain.handle('print:silent', (_event, args) => {
    const run = async () => {
      const html = typeof args?.html === 'string' ? args.html : '';
      if (!html) return { success: false, error: 'Nothing to print' };
      const copies = Math.min(5, Math.max(1, Number(args?.copies) || 1));
      const tmp = path.join(app.getPath('temp'), `lodge-print-${Date.now()}-${Math.random().toString(36).slice(2)}.html`);
      fs.writeFileSync(tmp, html, 'utf8');
      const win = new BrowserWindow({ show: false, width: 900, height: 1200, webPreferences: { nodeIntegration: false, contextIsolation: true, javascript: false } });
      try {
        await win.loadFile(tmp);
        const printers = await win.webContents.getPrintersAsync();
        let deviceName;
        const wanted = typeof args?.printerName === 'string' ? args.printerName.trim() : '';
        if (wanted) {
          const found = printers.find((p) => p.name.toLowerCase() === wanted.toLowerCase());
          if (!found) return { success: false, error: `Printer "${wanted}" is not connected` };
          deviceName = found.name;
        } else {
          const def = printers.find((p) => p.isDefault);
          if (!def) return { success: false, error: 'No default printer on this PC' };
          deviceName = def.name;
        }
        const result = await new Promise((resolve) => {
          win.webContents.print(
            { silent: true, deviceName, printBackground: true, copies, pageSize: 'A4', margins: { marginType: 'default' } },
            (ok, reason) => resolve(ok ? { success: true, printer: deviceName } : { success: false, error: reason || 'Print failed', printer: deviceName }),
          );
        });
        log.info('[IPC print:silent]', JSON.stringify(result));
        return result;
      } catch (err) {
        log.error('[IPC print:silent] error:', err);
        return { success: false, error: err?.message || String(err) };
      } finally {
        if (!win.isDestroyed()) win.destroy();
        fs.unlink(tmp, () => {});
      }
    };
    // One job at a time, so two phones printing together don't mix pages.
    const next = silentBusy.then(run, run);
    silentBusy = next.then(() => undefined, () => undefined);
    return next;
  });

  let activePrintPreviewWindow = null;

  ipcMain.handle('print:preview', (_event, htmlContent) => {
    // Before creating a new print-preview BrowserWindow, check for and close existing one
    if (activePrintPreviewWindow && !activePrintPreviewWindow.isDestroyed()) {
      try {
        activePrintPreviewWindow.close();
      } catch (err) {
        console.warn('[IPC print:preview] Failed to close previous window:', err);
      }
      activePrintPreviewWindow = null;
    }

    activePrintPreviewWindow = new BrowserWindow({
      width: 1000,
      height: 800,
      title: 'Print Preview',
      autoHideMenuBar: true,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true
      }
    });

    activePrintPreviewWindow.on('closed', () => {
      activePrintPreviewWindow = null;
      restoreWindowFocus(mainWindow);
    });

    const html = `
      <!DOCTYPE html>
      <html>
        <head>
          <style>
            @media print {
              body { margin: 0; padding: 0; background: white !important; }
              .no-print { display: none !important; }
              /* Fit inside the printer's own margins: a fixed 210mm width was cut on both sides (18 Dec 2026). */
              .preview-container { box-shadow: none !important; margin: 0 !important; width: auto !important; min-height: 0 !important; }
            }
            body { margin:0; background: #525659; display: flex; flex-direction: column; align-items: center; padding: 20px; font-family: sans-serif; }
            .preview-container { background: white; width: 210mm; min-height: 297mm; padding: 0; box-shadow: 0 0 10px rgba(0,0,0,0.5); margin-bottom: 20px; }
            .print-btn { position: fixed; top: 20px; right: 20px; padding: 12px 24px; font-size: 16px; cursor: pointer; background: #0ea5e9; color: white; border: none; border-radius: 6px; font-weight: bold; box-shadow: 0 4px 6px rgba(0,0,0,0.1); transition: background 0.2s; }
            .print-btn:hover { background: #0284c7; }
          </style>
        </head>
        <body>
          <div class="preview-container" id="printable-area">
            ${htmlContent}
          </div>
          <button class="no-print print-btn" onclick="window.print()">🖨️ Print</button>
        </body>
      </html>
    `;
    activePrintPreviewWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    return true;
  });

  // --- Secure store (OS-encrypted via safeStorage; cloud session lives here) ---
  const SECURE_PATH = path.join(DATA_DIR, 'secure.json');
  const readSecure = () => {
    try {
      return fs.existsSync(SECURE_PATH) ? JSON.parse(fs.readFileSync(SECURE_PATH, 'utf8')) : {};
    } catch (err) {
      log.warn('[Secure] Unreadable secure.json, starting empty:', err?.message || err);
      return {};
    }
  };
  const writeSecure = (obj) => {
    const tmp = `${SECURE_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj), 'utf8');
    fs.renameSync(tmp, SECURE_PATH);
  };
  const secureAvailable = () => {
    try { return safeStorage.isEncryptionAvailable(); } catch { return false; }
  };
  // Opens a guest's WhatsApp chat (WhatsApp Desktop or web) with a message.
  // Only https://wa.me/<digits>?text=... links are allowed (13 Dec 2026).
  // Shows a saved bill PDF selected in Explorer, so the desk can drag it into a WhatsApp chat (14 Dec 2026).
  ipcMain.handle('pdf:reveal', (_e, filename) => {
    const filePath = getSafeBillingPdfPath(filename);
    if (!filePath || !fs.existsSync(filePath)) return false;
    require('electron').shell.showItemInFolder(filePath);
    return true;
  });

  ipcMain.handle('whatsapp:open', async (_e, url) => {
    if (typeof url !== 'string' || !/^https:\/\/wa\.me\/\d{10,15}(\?text=[^\s]*)?$/.test(url) || url.length > 6000) {
      throw new Error('Not a WhatsApp chat link.');
    }
    await require('electron').shell.openExternal(url);
    return true;
  });

  // Purchase bill photos: plain JPEG files in the app's data folder, not in the
  // database, so start-up stays fast. Fixed folder and strict file names.
  const PHOTO_DIR = path.join(DATA_DIR, 'purchase-photos');
  const photoPath = (name) => {
    if (typeof name !== 'string' || !/^[A-Za-z0-9_-]{1,80}\.jpg$/.test(name)) throw new Error('Bad photo name');
    return path.join(PHOTO_DIR, name);
  };
  const photoCall = (fn) => async (_e, ...args) => {
    try {
      return { success: true, ...(await fn(...args)) };
    } catch (err) {
      return { success: false, error: err?.message || String(err) };
    }
  };
  ipcMain.handle('photo:save', photoCall(async (name, base64) => {
    const p = photoPath(name);
    const buf = Buffer.from(String(base64), 'base64');
    if (!buf.length) throw new Error('Empty photo');
    fs.mkdirSync(PHOTO_DIR, { recursive: true });
    // Written beside it first, so a power cut never leaves half a photo.
    await fs.promises.writeFile(`${p}.tmp`, buf);
    await fs.promises.rename(`${p}.tmp`, p);
  }));
  ipcMain.handle('photo:read', photoCall(async (name) => ({
    dataUrl: 'data:image/jpeg;base64,' + (await fs.promises.readFile(photoPath(name))).toString('base64'),
  })));
  ipcMain.handle('photo:delete', photoCall(async (name) => {
    await fs.promises.rm(photoPath(name), { force: true });
  }));

  // Windows Quick Assist, for remote help (Admin > Developer Tools). Fixed
  // targets only: nothing from the page decides what is opened.
  ipcMain.handle('support:quickAssist', async (_e, action) => {
    if (process.platform !== 'win32') return { success: false, error: 'Quick Assist is only on Windows.' };
    try {
      if (action === 'install') {
        await shell.openExternal('ms-windows-store://pdp/?ProductId=9P7BP5VNWKX5');
        return { success: true };
      }
      if (app.getApplicationNameForProtocol('ms-quick-assist:')) {
        await shell.openExternal('ms-quick-assist:');
        return { success: true };
      }
      // Older Windows 10 has it as a system program.
      const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'quickassist.exe');
      if (fs.existsSync(exe)) {
        const err = await shell.openPath(exe);
        return err ? { success: false, error: err } : { success: true };
      }
      return { success: false, missing: true, error: 'Quick Assist is not installed on this PC.' };
    } catch (err) {
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('secure:available', () => secureAvailable());
  ipcMain.handle('secure:get', (_e, key) => {
    if (!secureAvailable()) return null;
    const enc = readSecure()[key];
    if (!enc) return null;
    try {
      return safeStorage.decryptString(Buffer.from(enc, 'base64'));
    } catch (err) {
      log.warn(`[Secure] Could not decrypt "${key}":`, err?.message || err);
      return null;
    }
  });
  ipcMain.handle('secure:set', (_e, key, value) => {
    if (!secureAvailable()) return false;
    try {
      const all = readSecure();
      all[key] = safeStorage.encryptString(String(value)).toString('base64');
      writeSecure(all);
      return true;
    } catch (err) {
      log.error(`[Secure] Could not save "${key}":`, err?.message || err);
      return false;
    }
  });
  ipcMain.handle('secure:delete', (_e, key) => {
    try {
      const all = readSecure();
      delete all[key];
      writeSecure(all);
      return true;
    } catch {
      return false;
    }
  });

  // --- Local Encrypted Vault (AES-256-GCM) ---
  ipcMain.handle('vault:status', () => vault.getStatus());
  ipcMain.handle('vault:setup', (_e, { password }) => vault.setupVault(password));
  ipcMain.handle('vault:unlock', (_e, { password }) => vault.unlockVault(password));
  ipcMain.handle('vault:lock', () => vault.lockVault());
  ipcMain.handle('vault:save', (_e, { recordId, data }) => vault.saveRecord(recordId, data));
  ipcMain.handle('vault:get', (_e, recordId) => vault.getRecord(recordId));
  ipcMain.handle('vault:delete', (_e, recordId) => vault.deleteRecord(recordId));
}

// ============================================================
// WINDOW CREATION
// ============================================================
function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    // Below this the stat cards and room grids start to squeeze.
    minWidth: 1024,
    minHeight: 680,
    title: 'HOTEL MAULI GUEST HOUSE',
    icon: path.join(__dirname, '../build/icon.ico'),
    autoHideMenuBar: true,
    show: false,
    backgroundColor: '#1a1a2e',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.cjs'),
      // Keep the 30-second sync on time while the window is minimised.
      backgroundThrottling: false,
    },
  });

  // Store reference for auto-updater IPC
  mainWindow = win;

  // Keep the fixed title; old builds' page <title> carried a stale version number.
  win.on('page-title-updated', (e) => e.preventDefault());

  win.once('ready-to-show', () => {
    // Fill the screen (e.g. 1536x864 effective on a 1080p monitor at 125%)
    // instead of a fixed 1200x800 box. Restoring still goes back to 1200x800.
    win.maximize();
    win.show();
  });

  if (isDev) {
    win.loadURL('http://localhost:8080');
    win.webContents.openDevTools();
  } else {
    win.loadFile(path.join(__dirname, '../dist/index.html'));
  }
}

// ============================================================
// APP LIFECYCLE
// ============================================================
app.whenReady().then(async () => {
  // 1. Create pre-launch timestamped backup before touching SQLite
  createPrelaunchBackup();

  // 2. Open SQLite database
  const dbOk = await openDatabase();

  if (dbOk) {
    // 2. Create startup backup
    createBackup('startup');

    // 3. Migrate legacy data (electron-store JSON → SQLite)
    migrateLegacyDataIfNeeded();

    // 4. Rotate old backups
    rotateBackups();

    // 5. Start auto-save timer
    startAutoSave();
  }

  // 6. Register IPC handlers
  registerIpcHandlers();

  // 7. Create the window
  createWindow();

  // 8. Setup auto-updater (checks for updates on launch + periodic)
  setupAutoUpdater();
});

app.on('window-all-closed', () => {
  log.info('[App] window-all-closed event fired.');
  prepareForQuitAndInstall();
  if (process.platform !== 'darwin') app.quit();
});