/* ================================================
   PINK CUTESY BUDGET TRACKER - app.js
   Multi-User SQLite Auth + Per-User Budget Data
================================================ */

/* ================================================
   CONSTANTS
================================================ */
const DEFAULT_ACCOUNTS = {
    'cash': { name: 'Cash on Hand', balance: 0 },
    'bank1': { name: 'Bank 1', balance: 0 },
    'bank2': { name: 'Bank 2', balance: 0 },
    'mobile1': { name: 'Mobile Bank 1', balance: 0 },
    'mobile2': { name: 'Mobile Bank 2', balance: 0 }
};

const DEFAULT_CATEGORIES = {
    expense: ['Fixed', 'Variable'],
    expense_kind: ['Bills', 'Shopping', 'Food', 'Transportation'],
    income: ['Full-time Income', 'Part-time Income', 'Freelance', 'Extra Income'],
    savings: ['Individual Savings', 'Joint Savings', 'For Soleil'],
    debt: ['New Liability'],
    debt_payment: ['Debt Repayment'],
    transfer: ['Internal Transfer']
};

const CATEGORY_LABELS = {
    expense: '💸 Expense Type (Fixed / Variable)',
    expense_kind: '🛒 Expense Kind (Bills, Food, etc.)',
    income: '💰 Income Sources',
    savings: '🐷 Savings Types',
    debt: '📋 Debt Types',
    debt_payment: '💳 Debt Payment Types',
    transfer: '🔄 Transfer Types'
};

const PIE_COLORS = [
    '#ff69b4', '#d84b90', '#ffb6c1', '#fbcfe8', '#f9a8d4', '#f472b6', '#ec4899',
    '#c084fc', '#a78bfa', '#818cf8', '#60a5fa'
];

/* ================================================
   PASSWORD HASHING — Web Crypto API (SHA-256)
================================================ */
async function hashPassword(password) {
    const encoder = new TextEncoder();
    const data = encoder.encode(password);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

/* ================================================
   SHARED DATABASE — Auth + All User Data
   One IndexedDB key: 'shared_sqlite'
================================================ */
class SharedDB {
    constructor() {
        this.db = null;
    }

    async init() {
        const SQL = await initSqlJs({
            locateFile: file => `https://sql.js.org/dist/${file}`
        });
        const savedData = await this.loadFromIndexedDB('shared_sqlite');
        if (savedData) {
            this.db = new SQL.Database(new Uint8Array(savedData));
        } else {
            this.db = new SQL.Database();
            this.createTables();
        }
    }

    createTables() {
        // AUTH table — stores users
        this.db.run(`
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL UNIQUE COLLATE NOCASE,
                display_name TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                created_at TEXT DEFAULT (datetime('now'))
            );
        `);

        // ACCOUNTS per user
        this.db.run(`
            CREATE TABLE IF NOT EXISTS accounts (
                id TEXT NOT NULL,
                user_id INTEGER NOT NULL,
                name TEXT NOT NULL,
                balance REAL DEFAULT 0,
                PRIMARY KEY (id, user_id)
            );
        `);

        // BUDGETS per user
        this.db.run(`
            CREATE TABLE IF NOT EXISTS budgets (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                category TEXT NOT NULL,
                amount REAL NOT NULL,
                UNIQUE(user_id, category)
            );
        `);

        // TRANSACTIONS per user
        this.db.run(`
            CREATE TABLE IF NOT EXISTS transactions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                type TEXT NOT NULL,
                category TEXT,
                amount REAL NOT NULL,
                date TEXT NOT NULL,
                note TEXT,
                month INTEGER,
                year INTEGER,
                account_id TEXT,
                from_id TEXT,
                to_id TEXT
            );
        `);

        // CATEGORIES per user
        this.db.run(`
            CREATE TABLE IF NOT EXISTS categories (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                type TEXT NOT NULL,
                name TEXT NOT NULL
            );
        `);
    }

    async persist() {
        const data = this.db.export();
        await this.saveToIndexedDB('shared_sqlite', data);
    }

    /* --- IndexedDB helpers --- */
    openIDB() {
        return new Promise((resolve, reject) => {
            const req = indexedDB.open('MyMelodyBudgetDB', 2);
            req.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains('db')) {
                    db.createObjectStore('db');
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    }

    async saveToIndexedDB(key, data) {
        const idb = await this.openIDB();
        return new Promise((resolve, reject) => {
            const tx = idb.transaction('db', 'readwrite');
            tx.objectStore('db').put(data, key);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
    }

    async loadFromIndexedDB(key) {
        try {
            const idb = await this.openIDB();
            return new Promise((resolve) => {
                const tx = idb.transaction('db', 'readonly');
                const req = tx.objectStore('db').get(key);
                req.onsuccess = () => resolve(req.result || null);
                req.onerror = () => resolve(null);
            });
        } catch { return null; }
    }

    /* ---- AUTH METHODS ---- */
    async registerUser(username, displayName, password) {
        // Check if username exists
        const exists = this.db.exec(
            "SELECT id FROM users WHERE username = ? COLLATE NOCASE",
            [username]
        );
        if (exists.length && exists[0].values.length) {
            throw new Error('Username already taken!');
        }
        const hash = await hashPassword(password);
        this.db.run(
            "INSERT INTO users (username, display_name, password_hash) VALUES (?, ?, ?)",
            [username, displayName, hash]
        );
        await this.persist();
        // Return the new user
        return this.getUserByUsername(username);
    }

    async loginUser(username, password) {
        const rows = this.db.exec(
            "SELECT id, username, display_name, password_hash FROM users WHERE username = ? COLLATE NOCASE",
            [username]
        );
        if (!rows.length || !rows[0].values.length) {
            throw new Error('Username not found!');
        }
        const [id, uname, displayName, storedHash] = rows[0].values[0];
        const inputHash = await hashPassword(password);
        if (inputHash !== storedHash) {
            throw new Error('Incorrect password!');
        }
        return { id, username: uname, displayName };
    }

    getUserByUsername(username) {
        const rows = this.db.exec(
            "SELECT id, username, display_name FROM users WHERE username = ? COLLATE NOCASE",
            [username]
        );
        if (!rows.length || !rows[0].values.length) return null;
        const [id, uname, displayName] = rows[0].values[0];
        return { id, username: uname, displayName };
    }

    /* ---- ACCOUNT METHODS ---- */
    getAccounts(userId) {
        const rows = this.db.exec(
            "SELECT id, name, balance FROM accounts WHERE user_id = ? ORDER BY rowid",
            [userId]
        );
        if (!rows.length) return {};
        const result = {};
        rows[0].values.forEach(([id, name, balance]) => {
            result[id] = { name, balance };
        });
        return result;
    }

    seedDefaultsForUser(userId) {
        // Seed accounts
        Object.entries(DEFAULT_ACCOUNTS).forEach(([id, acc]) => {
            this.db.run(
                "INSERT OR IGNORE INTO accounts (id, user_id, name, balance) VALUES (?, ?, ?, ?)",
                [id, userId, acc.name, acc.balance]
            );
        });
        // Seed categories
        Object.entries(DEFAULT_CATEGORIES).forEach(([type, cats]) => {
            cats.forEach(name => {
                this.db.run(
                    "INSERT INTO categories (user_id, type, name) VALUES (?, ?, ?)",
                    [userId, type, name]
                );
            });
        });
    }

    hasUserData(userId) {
        const rows = this.db.exec(
            "SELECT COUNT(*) FROM accounts WHERE user_id = ?",
            [userId]
        );
        return rows.length && rows[0].values[0][0] > 0;
    }

    updateAccountBalance(userId, id, balance) {
        this.db.run("UPDATE accounts SET balance = ? WHERE id = ? AND user_id = ?", [balance, id, userId]);
    }

    updateAccountName(userId, id, name) {
        this.db.run("UPDATE accounts SET name = ? WHERE id = ? AND user_id = ?", [name, id, userId]);
    }

    addAccount(userId, id, name, balance) {
        this.db.run("INSERT INTO accounts (id, user_id, name, balance) VALUES (?, ?, ?, ?)", [id, userId, name, balance]);
    }

    deleteAccount(userId, id) {
        this.db.run("DELETE FROM accounts WHERE id = ? AND user_id = ?", [id, userId]);
    }

    getAccountCount(userId) {
        const r = this.db.exec("SELECT COUNT(*) FROM accounts WHERE user_id = ?", [userId]);
        return r[0].values[0][0];
    }

    /* ---- BUDGET METHODS ---- */
    getBudgets(userId) {
        const rows = this.db.exec(
            "SELECT category, amount FROM budgets WHERE user_id = ? ORDER BY rowid",
            [userId]
        );
        if (!rows.length) return [];
        return rows[0].values.map(([category, amount]) => ({ category, amount }));
    }

    upsertBudget(userId, category, amount) {
        const existing = this.db.exec(
            "SELECT id FROM budgets WHERE user_id = ? AND LOWER(category) = LOWER(?)",
            [userId, category]
        );
        if (existing.length && existing[0].values.length) {
            this.db.run("UPDATE budgets SET amount = ? WHERE user_id = ? AND LOWER(category) = LOWER(?)", [amount, userId, category]);
        } else {
            this.db.run("INSERT INTO budgets (user_id, category, amount) VALUES (?, ?, ?)", [userId, category, amount]);
        }
    }

    deleteBudget(userId, category) {
        this.db.run("DELETE FROM budgets WHERE user_id = ? AND category = ?", [userId, category]);
    }

    /* ---- TRANSACTION METHODS ---- */
    addTransaction(userId, tx) {
        this.db.run(
            "INSERT INTO transactions (user_id, type, category, amount, date, note, month, year, account_id, from_id, to_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [userId, tx.type, tx.category, tx.amount, tx.date, tx.note, tx.month, tx.year, tx.accountId || null, tx.fromId || null, tx.toId || null]
        );
    }

    getTransactions(userId) {
        const rows = this.db.exec(
            "SELECT id, type, category, amount, date, note, month, year, account_id, from_id, to_id FROM transactions WHERE user_id = ? ORDER BY date DESC",
            [userId]
        );
        if (!rows.length) return [];
        return rows[0].values.map(([id, type, category, amount, date, note, month, year, account_id, from_id, to_id]) => ({
            id, type, category, amount, date, note, month, year, accountId: account_id, fromId: from_id, toId: to_id
        }));
    }

    /* ---- CATEGORY METHODS ---- */
    getCategories(userId, type) {
        const rows = this.db.exec(
            "SELECT name FROM categories WHERE user_id = ? AND type = ? ORDER BY rowid",
            [userId, type]
        );
        if (!rows.length) return [];
        return rows[0].values.map(r => r[0]);
    }

    addCategory(userId, type, name) {
        this.db.run("INSERT INTO categories (user_id, type, name) VALUES (?, ?, ?)", [userId, type, name]);
    }

    renameCategory(userId, type, oldName, newName) {
        this.db.run("UPDATE categories SET name = ? WHERE user_id = ? AND type = ? AND name = ?", [newName, userId, type, oldName]);
    }

    deleteCategoryByName(userId, type, name) {
        this.db.run("DELETE FROM categories WHERE user_id = ? AND type = ? AND name = ?", [userId, type, name]);
    }
}

/* ================================================
   CUSTOM MODAL SYSTEM
================================================ */
class CuteModal {
    static show({ title, message, inputLabel, inputValue, showInput, confirmText, cancelText }) {
        const existing = document.getElementById('cute-modal-overlay');
        if (existing) existing.remove();

        const overlay = document.createElement('div');
        overlay.id = 'cute-modal-overlay';
        overlay.className = 'cute-modal-overlay';

        const inputHtml = showInput ? `
            <div class="cute-modal-input-group">
                <label>${inputLabel || ''}</label>
                <input type="text" id="cute-modal-input" class="cute-modal-input" value="${inputValue || ''}" autofocus>
            </div>
        ` : '';

        overlay.innerHTML = `
            <div class="cute-modal-box bounce-in">
                <div class="cute-modal-ribbon">🎀</div>
                <h3 class="cute-modal-title">${title || 'Hey!'}</h3>
                <p class="cute-modal-message">${message || ''}</p>
                ${inputHtml}
                <div class="cute-modal-buttons">
                    ${cancelText !== false ? `<button class="cute-modal-btn cancel" id="cute-modal-cancel">${cancelText || 'Cancel'}</button>` : ''}
                    <button class="cute-modal-btn confirm" id="cute-modal-confirm">${confirmText || 'OK'}</button>
                </div>
            </div>
        `;

        document.body.appendChild(overlay);

        const inputEl = document.getElementById('cute-modal-input');
        if (inputEl) { setTimeout(() => inputEl.focus(), 100); }

        return new Promise(resolve => {
            const confirmBtn = document.getElementById('cute-modal-confirm');
            const cancelBtn = document.getElementById('cute-modal-cancel');

            const close = (result) => {
                overlay.querySelector('.cute-modal-box').classList.add('bounce-out');
                setTimeout(() => { overlay.remove(); resolve(result); }, 300);
            };

            confirmBtn.addEventListener('click', () => {
                close(showInput ? inputEl.value : true);
            });
            if (cancelBtn) cancelBtn.addEventListener('click', () => close(null));
            overlay.addEventListener('click', (e) => { if (e.target === overlay) close(null); });
            if (inputEl) {
                inputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') close(inputEl.value); });
            }
        });
    }

    static async prompt(title, message, currentValue) {
        return this.show({ title, message, showInput: true, inputValue: currentValue, confirmText: 'Save 💕', cancelText: 'Cancel' });
    }

    static async confirm(title, message) {
        return this.show({ title, message, showInput: false, confirmText: 'Yes 💕', cancelText: 'No' });
    }

    static async alert(title, message) {
        return this.show({ title, message, showInput: false, confirmText: 'OK 🎀', cancelText: false });
    }
}

/* ================================================
   FLOATING PIXEL HEARTS (Super Mario glitch style)
================================================ */
class PixelHearts {
    constructor() {
        this.canvas = document.createElement('canvas');
        this.canvas.id = 'pixel-hearts-canvas';
        this.ctx = this.canvas.getContext('2d');
        document.body.appendChild(this.canvas);
        this.hearts = [];
        this.resize();
        window.addEventListener('resize', () => this.resize());
        this.spawnInterval = setInterval(() => this.spawnHeart(), 800);
        this.animate();
    }

    resize() {
        this.canvas.width = window.innerWidth;
        this.canvas.height = window.innerHeight;
    }

    spawnHeart() {
        if (this.hearts.length > 25) return;
        const size = 8 + Math.random() * 10;
        this.hearts.push({
            x: Math.random() * this.canvas.width,
            y: this.canvas.height + size,
            size,
            speed: 0.5 + Math.random() * 1.5,
            wobble: Math.random() * Math.PI * 2,
            wobbleSpeed: 0.02 + Math.random() * 0.03,
            opacity: 0.3 + Math.random() * 0.5,
            glitchTimer: 0,
            glitchOffset: 0,
            color: ['#ff69b4', '#ffb6c1', '#d84b90', '#f472b6', '#ff1493'][Math.floor(Math.random() * 5)]
        });
    }

    drawPixelHeart(x, y, size, color, opacity, glitchOffset) {
        this.ctx.save();
        this.ctx.globalAlpha = opacity;
        this.ctx.fillStyle = color;
        const pattern = [
            [0, 1, 1, 0, 0, 1, 1, 0],
            [1, 1, 1, 1, 1, 1, 1, 1],
            [1, 1, 1, 1, 1, 1, 1, 1],
            [1, 1, 1, 1, 1, 1, 1, 1],
            [0, 1, 1, 1, 1, 1, 1, 0],
            [0, 0, 1, 1, 1, 1, 0, 0],
            [0, 0, 0, 1, 1, 0, 0, 0]
        ];
        const px = size / 8;
        for (let row = 0; row < pattern.length; row++) {
            for (let col = 0; col < pattern[row].length; col++) {
                if (pattern[row][col]) {
                    let gx = 0;
                    if (glitchOffset !== 0 && (row === 1 || row === 3 || row === 5)) gx = glitchOffset;
                    this.ctx.fillRect(x + col * px + gx, y + row * px, px + 0.5, px + 0.5);
                }
            }
        }
        this.ctx.restore();
    }

    animate() {
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        this.hearts.forEach(h => {
            h.y -= h.speed;
            h.wobble += h.wobbleSpeed;
            const wx = Math.sin(h.wobble) * 20;
            h.glitchTimer++;
            if (h.glitchTimer > 60 + Math.random() * 120) {
                h.glitchOffset = (Math.random() - 0.5) * h.size * 0.4;
                h.glitchTimer = 0;
                setTimeout(() => { h.glitchOffset = 0; }, 100 + Math.random() * 150);
            }
            this.drawPixelHeart(h.x + wx, h.y, h.size, h.color, h.opacity, h.glitchOffset);
        });
        this.hearts = this.hearts.filter(h => h.y > -h.size * 2);
        requestAnimationFrame(() => this.animate());
    }
}

/* ================================================
   SESSION (in-memory only, cleared on page close)
================================================ */
const Session = {
    user: null,
    set(user) { this.user = user; },
    get() { return this.user; },
    clear() { this.user = null; }
};

/* ================================================
   KIKAY PHRASE SYSTEM — Budget-Aware Messages
================================================ */
function getKikayPhrase(type, amount, budgetPercent) {
    const pick = arr => arr[Math.floor(Math.random() * arr.length)];

    if (type === 'income') {
        return pick([
            'Yay, more money! Cash in na! 💰✨',
            'Slay, breadwinner! 🍞💖',
            'Cha-ching! Kikay funds loading~ 💅💸',
            'Money coming in, love that for you! 🌸💰',
            'Earning queen energy! 👑💕',
            'Padami pa yan, babe! 🎀💎'
        ]);
    }

    if (type === 'savings') {
        return pick([
            'Future you will thank you! 🌟💖',
            'Saving queen energy! 👑🐷',
            'Smart and kikay! Saving for the glow-up~ ✨',
            'Ipon muna, ganda later! 💕🏦',
            'Responsable AND maganda! 💅🌸',
            'Invest in your future self, queen! 👸💎'
        ]);
    }

    if (type === 'debt' || type === 'debt_payment') {
        return pick([
            'Paying off debts = glow up era! 🌟💪',
            'One step closer to debt-free, babe! 🎀',
            'Responsible queen tingz~ 👑✨',
            'Keep going, almost there! 💕'
        ]);
    }

    if (type === 'transfer') {
        return pick([
            'Moving money like a boss babe! 💼💖',
            'Organized finances = organized life! ✨🎀',
            'Smart money moves, queen! 👑'
        ]);
    }

    // Expense — depends on budget status
    if (type === 'expense') {
        if (budgetPercent === null || budgetPercent === undefined) {
            // No budget set for this category
            return pick([
                'Noted, babe! Maybe set a budget for this? 📝💕',
                'Transaction recorded! 🌸',
                'Got it! Keep an eye on spending~ 💖'
            ]);
        }
        if (budgetPercent <= 40) {
            return pick([
                'Smart spending, queen! 👑💕',
                'Love that for you! Within budget pa! 🌸',
                'Kikay AND kuripot? We love to see it! 💅✨',
                'Budget-friendly queen! You\'re doing amazing! 🎀',
                'Still lots of room, go treat yourself a bit! 🧁💖'
            ]);
        }
        if (budgetPercent <= 65) {
            return pick([
                'Looking good! Halfway through your budget~ 🌷',
                'Balanced spending, love it babe! 💕',
                'You\'re doing great, keep it up! 🌸✨',
                'Moderate lang, queen! Nice! 💖'
            ]);
        }
        if (budgetPercent <= 85) {
            return pick([
                'Careful, babe! Budget\'s getting tight~ 💸🌸',
                'Hmm, let\'s slow down a bit? 🌷💕',
                'Almost there, babe! Watch the gastos! 👀💖',
                'Budget alert! Maybe chill muna? 🧘‍♀️✨',
                'Kikay tip: save some for emergencies! 💅⚠️'
            ]);
        }
        if (budgetPercent <= 100) {
            return pick([
                'Bestie, we\'re almost over budget! 🚨💖',
                'Girl, watch those expenses! 😱🌸',
                'ALERT: Budget is super tight na! 💸😰',
                'Babe, konting tiis na lang! 🎀⚠️',
                'Last stretch of your budget, be careful! 🌺💔'
            ]);
        }
        // Over budget
        return pick([
            'Over budget na, babe! 😭💸',
            'Gastos queen alert! Time to slow down! 🚫💖',
            'Budget: left the chat 😅 Let\'s recover next month!',
            'Uh-oh! Over na! No more shopping muna~ 🛍️🚫',
            'Emergency mode! Tighten up, queen! 👑😰',
            'Babe, sobra na! Ipon muna tayo, ha? 🌸💔'
        ]);
    }

    return 'Transaction recorded! 🌸';
}

/* ================================================
   AUTH UI HANDLERS (global functions for HTML)
================================================ */
function switchAuthTab(tab) {
    document.getElementById('login-form').classList.toggle('hidden', tab !== 'login');
    document.getElementById('register-form').classList.toggle('hidden', tab !== 'register');
    document.getElementById('tab-login').classList.toggle('active', tab === 'login');
    document.getElementById('tab-register').classList.toggle('active', tab === 'register');
    document.getElementById('login-error').classList.add('hidden');
    document.getElementById('reg-error').classList.add('hidden');
}

function togglePw(inputId, btn) {
    const input = document.getElementById(inputId);
    if (input.type === 'password') {
        input.type = 'text';
        btn.textContent = '🙈';
    } else {
        input.type = 'password';
        btn.textContent = '👁';
    }
}

async function handleLogin(e) {
    e.preventDefault();
    const username = document.getElementById('login-username').value.trim();
    const password = document.getElementById('login-password').value;
    const errEl = document.getElementById('login-error');
    errEl.classList.add('hidden');
    try {
        const user = await sharedDB.loginUser(username, password);
        Session.set(user);
        await bootApp(user);
    } catch (err) {
        errEl.textContent = '❌ ' + err.message;
        errEl.classList.remove('hidden');
    }
}

async function handleRegister(e) {
    e.preventDefault();
    const name = document.getElementById('reg-name').value.trim();
    const username = document.getElementById('reg-username').value.trim();
    const password = document.getElementById('reg-password').value;
    const confirm = document.getElementById('reg-confirm').value;
    const errEl = document.getElementById('reg-error');
    errEl.classList.add('hidden');

    if (password !== confirm) {
        errEl.textContent = '❌ Passwords do not match!';
        errEl.classList.remove('hidden');
        return;
    }
    if (username.length < 3) {
        errEl.textContent = '❌ Username must be at least 3 characters!';
        errEl.classList.remove('hidden');
        return;
    }
    try {
        const user = await sharedDB.registerUser(username, name, password);
        // Seed default data for new user
        sharedDB.seedDefaultsForUser(user.id);
        await sharedDB.persist();
        Session.set(user);
        await bootApp(user);
    } catch (err) {
        errEl.textContent = '❌ ' + err.message;
        errEl.classList.remove('hidden');
    }
}

async function handleLogout() {
    const ok = await CuteModal.confirm('Logout 🎀', 'Are you sure you want to logout?');
    if (!ok) return;
    Session.clear();
    if (app) {
        app.destroyCharts();
        app = null;
    }
    document.getElementById('app-wrapper').classList.add('hidden');
    document.getElementById('login-screen').classList.remove('hidden');
    // Clear form fields
    document.getElementById('login-username').value = '';
    document.getElementById('login-password').value = '';
    switchAuthTab('login');
}

async function bootApp(user) {
    // Ensure user has data seeded
    if (!sharedDB.hasUserData(user.id)) {
        sharedDB.seedDefaultsForUser(user.id);
        await sharedDB.persist();
    }

    document.getElementById('login-screen').classList.add('hidden');
    document.getElementById('app-wrapper').classList.remove('hidden');
    document.getElementById('header-greeting').textContent = `Hey, ${user.displayName}!`;

    app = new BudgetApp(user.id);
    app.start();
}

/* ================================================
   MAIN APP CLASS
================================================ */
class BudgetApp {
    constructor(userId) {
        this.userId = userId;
        this.charts = { monthlyPie: null, annualHist: null };
    }

    destroyCharts() {
        if (this.charts.monthlyPie) { this.charts.monthlyPie.destroy(); this.charts.monthlyPie = null; }
        if (this.charts.annualHist) { this.charts.annualHist.destroy(); this.charts.annualHist = null; }
    }

    start() {
        document.getElementById('transaction-date').valueAsDate = new Date();
        this.updateTransactionFormContext();
        this.renderBalances();
        this.renderBudgets();
        this.renderDashboard();
        this.populateAccountDropdowns();
        lucide.createIcons();
        // Navigate to main menu
        this.navigateTo('main-menu');
    }

    accounts() { return sharedDB.getAccounts(this.userId); }
    budgets() { return sharedDB.getBudgets(this.userId); }
    transactions() { return sharedDB.getTransactions(this.userId); }

    async save() {
        await sharedDB.persist();
        this.renderBalances();
    }

    navigateTo(viewId) {
        document.querySelectorAll('.view-section, .menu-grid').forEach(el => {
            el.classList.add('hidden');
            el.classList.remove('active-view');
        });
        const target = document.getElementById(viewId);
        target.classList.remove('hidden');
        target.classList.add('active-view');

        if (viewId === 'view-budget-actual') this.renderDashboard();
        else if (viewId === 'view-record-transaction') {
            this.populateAccountDropdowns();
            this.updateTransactionFormContext();
        } else if (viewId === 'view-set-balances') this.renderBalanceInputs();
        else if (viewId === 'view-manage-settings') {
            this.renderAccountManager();
            this.renderCategoryManager();
        }
        lucide.createIcons();
    }

    /* ================================================
       TRANSACTION FORM CONTEXT
    ================================================ */
    updateTransactionFormContext() {
        const type = document.getElementById('transaction-type').value;
        const subTypeDropdown = document.getElementById('transaction-sub-type');
        const fromGroup = document.getElementById('group-account-from');
        const toGroup = document.getElementById('group-account-to');
        const subTypeGroup = document.getElementById('group-sub-type');
        const expenseKindGroup = document.getElementById('group-expense-kind');
        const expenseKindDropdown = document.getElementById('expense-kind');

        subTypeDropdown.innerHTML = '';
        const cats = sharedDB.getCategories(this.userId, type);
        if (cats.length > 0) {
            cats.forEach(name => {
                const opt = document.createElement('option');
                opt.value = name; opt.textContent = name;
                subTypeDropdown.appendChild(opt);
            });
            subTypeGroup.classList.remove('hidden');
        } else {
            subTypeGroup.classList.add('hidden');
        }

        if (type === 'expense') {
            subTypeGroup.querySelector('label').textContent = 'Fixed or Variable?';
            expenseKindDropdown.innerHTML = '';
            const kinds = sharedDB.getCategories(this.userId, 'expense_kind');
            kinds.forEach(name => {
                const opt = document.createElement('option');
                opt.value = name; opt.textContent = name;
                expenseKindDropdown.appendChild(opt);
            });
            this.budgets().forEach(b => {
                const opt = document.createElement('option');
                opt.value = b.category; opt.textContent = b.category;
                expenseKindDropdown.appendChild(opt);
            });
            expenseKindGroup.classList.remove('hidden');
        } else {
            subTypeGroup.querySelector('label').textContent = 'Category / Source';
            expenseKindGroup.classList.add('hidden');
        }

        const accountFromLabel = fromGroup.querySelector('label');
        toGroup.classList.add('hidden');
        fromGroup.classList.remove('hidden');
        document.getElementById('account-from').required = true;
        document.getElementById('account-to').required = false;

        if (type === 'expense' || type === 'debt_payment') accountFromLabel.textContent = 'Paid From Account';
        else if (type === 'income') accountFromLabel.textContent = 'Deposit To Account';
        else if (type === 'savings') accountFromLabel.textContent = 'Withdraw From Account';
        else if (type === 'transfer') {
            accountFromLabel.textContent = 'Transfer From';
            toGroup.classList.remove('hidden');
            document.getElementById('account-to').required = true;
        } else if (type === 'debt') {
            fromGroup.classList.add('hidden');
            document.getElementById('account-from').required = false;
        }
    }

    populateAccountDropdowns() {
        const accounts = this.accounts();
        ['account-from', 'account-to'].forEach(id => {
            const el = document.getElementById(id);
            if (!el) return;
            el.innerHTML = '';
            Object.entries(accounts).forEach(([key, acc]) => {
                const opt = document.createElement('option');
                opt.value = key;
                opt.textContent = `${acc.name} (₱${acc.balance.toFixed(2)})`;
                el.appendChild(opt);
            });
        });
    }

    /* ================================================
       RECORD TRANSACTION
    ================================================ */
    async handleRecordTransaction(e) {
        e.preventDefault();
        const type = document.getElementById('transaction-type').value;
        const subType = document.getElementById('transaction-sub-type').value;
        const amount = parseFloat(document.getElementById('transaction-amount').value);
        const fromAccId = document.getElementById('account-from').value;
        const toAccId = document.getElementById('account-to').value;
        const dateStr = document.getElementById('transaction-date').value;
        const note = document.getElementById('transaction-note').value;
        const date = new Date(dateStr);
        const accounts = this.accounts();

        const tx = {
            type,
            category: type === 'expense' ? document.getElementById('expense-kind').value : subType,
            amount,
            date: date.toISOString(),
            note: (type === 'expense' ? `[${subType}] ` : '') + (note || ''),
            month: date.getMonth(),
            year: date.getFullYear()
        };

        if (type === 'expense' || type === 'debt_payment' || type === 'savings') {
            sharedDB.updateAccountBalance(this.userId, fromAccId, accounts[fromAccId].balance - amount);
            tx.accountId = fromAccId;
        } else if (type === 'income') {
            sharedDB.updateAccountBalance(this.userId, fromAccId, accounts[fromAccId].balance + amount);
            tx.accountId = fromAccId;
        } else if (type === 'transfer') {
            sharedDB.updateAccountBalance(this.userId, fromAccId, accounts[fromAccId].balance - amount);
            sharedDB.updateAccountBalance(this.userId, toAccId, accounts[toAccId].balance + amount);
            tx.fromId = fromAccId;
            tx.toId = toAccId;
        }

        sharedDB.addTransaction(this.userId, tx);
        await this.save();

        // Calculate budget status for kikay phrase
        let budgetPercent = null;
        if (type === 'expense') {
            const category = tx.category;
            const budgets = this.budgets();
            const budgetItem = budgets.find(b => b.category.toLowerCase() === category.toLowerCase());
            if (budgetItem) {
                const now = new Date();
                const currentMonth = now.getMonth();
                const currentYear = now.getFullYear();
                const allTx = this.transactions();
                let totalSpent = 0;
                allTx.forEach(t => {
                    if (t.type === 'expense' && t.category.toLowerCase() === category.toLowerCase()
                        && t.month === currentMonth && t.year === currentYear) {
                        totalSpent += t.amount;
                    }
                });
                budgetPercent = (totalSpent / budgetItem.amount) * 100;
            }
        }
        const kikayMsg = getKikayPhrase(type, amount, budgetPercent);

        e.target.reset();
        document.getElementById('transaction-date').valueAsDate = new Date();
        this.updateTransactionFormContext();
        this.populateAccountDropdowns();
        this.showToast(kikayMsg);
        this.navigateTo('main-menu');
    }

    /* ================================================
       BUDGET CRUD
    ================================================ */
    async handleEditBudget(e) {
        e.preventDefault();
        const category = document.getElementById('budget-category').value.trim();
        const amount = parseFloat(document.getElementById('budget-amount').value);
        if (!category || amount <= 0) return;
        sharedDB.upsertBudget(this.userId, category, amount);
        await this.save();
        e.target.reset();
        this.renderBudgets();
        this.showToast('Budget updated! 🌸');
    }

    async deleteBudget(cat) {
        const ok = await CuteModal.confirm('Delete Budget', `Remove "${cat}" from your budgets?`);
        if (!ok) return;
        sharedDB.deleteBudget(this.userId, cat);
        await this.save();
        this.renderBudgets();
    }

    editBudget(category) {
        const budget = this.budgets().find(b => b.category === category);
        if (!budget) return;
        document.getElementById('budget-category').value = budget.category;
        document.getElementById('budget-amount').value = budget.amount;
        this.navigateTo('view-edit-budget');
    }

    /* ================================================
       BEGINNING BALANCE
    ================================================ */
    renderBalanceInputs() {
        const container = document.getElementById('balance-inputs-container');
        if (!container) return;
        container.innerHTML = '';
        const accounts = this.accounts();
        Object.entries(accounts).forEach(([key, acc]) => {
            container.innerHTML += `
                <div class="form-group">
                    <label for="bal-${key}">${acc.name}</label>
                    <input type="number" id="bal-${key}" step="0.01" min="0" placeholder="0.00" value="${acc.balance.toFixed(2)}">
                </div>
            `;
        });
    }

    async handleSetBalances(e) {
        e.preventDefault();
        const accounts = this.accounts();
        Object.keys(accounts).forEach(key => {
            const input = document.getElementById(`bal-${key}`);
            if (input) sharedDB.updateAccountBalance(this.userId, key, parseFloat(input.value) || 0);
        });
        await this.save();
        this.populateAccountDropdowns();
        this.showToast('Balances updated! 💰');
        this.navigateTo('main-menu');
    }

    /* ================================================
       ACCOUNT MANAGEMENT
    ================================================ */
    renderAccountManager() {
        const container = document.getElementById('account-manager-list');
        if (!container) return;
        container.innerHTML = '';
        const accounts = this.accounts();
        Object.entries(accounts).forEach(([key, acc]) => {
            const safeName = acc.name.replace(/'/g, "\\'");
            container.innerHTML += `
                <li class="item-row">
                    <div class="item-details">
                        <strong>${acc.name}</strong>
                        <span>₱${acc.balance.toFixed(2)}</span>
                    </div>
                    <div class="item-actions">
                        <button class="item-action edit-action" onclick="app.promptEditAccount('${key}', '${safeName}')">
                            <i data-lucide="pencil"></i>
                        </button>
                        <button class="item-action" onclick="app.deleteAccount('${key}')">
                            <i data-lucide="trash-2"></i>
                        </button>
                    </div>
                </li>
            `;
        });
        lucide.createIcons();
    }

    async handleAddAccount(e) {
        e.preventDefault();
        const nameInput = document.getElementById('new-account-name');
        const balInput = document.getElementById('new-account-balance');
        const name = nameInput.value.trim();
        const balance = parseFloat(balInput.value) || 0;
        if (!name) return;
        const key = 'acc_' + Date.now();
        sharedDB.addAccount(this.userId, key, name, balance);
        await this.save();
        nameInput.value = ''; balInput.value = '';
        this.renderAccountManager();
        this.showToast('Account added! 🏦');
    }

    async promptEditAccount(key, currentName) {
        const newName = await CuteModal.prompt('Rename Account 🏦', 'Enter new account name:', currentName);
        if (newName && newName.trim()) {
            sharedDB.updateAccountName(this.userId, key, newName.trim());
            await this.save();
            this.renderAccountManager();
            this.showToast('Account renamed! ✏️');
        }
    }

    async deleteAccount(key) {
        if (sharedDB.getAccountCount(this.userId) <= 1) {
            await CuteModal.alert('Oops! 🎀', 'You need at least one account!');
            return;
        }
        const accounts = this.accounts();
        const ok = await CuteModal.confirm('Delete Account 🗑️', `Delete "${accounts[key].name}"? This cannot be undone.`);
        if (ok) {
            sharedDB.deleteAccount(this.userId, key);
            await this.save();
            this.renderAccountManager();
            this.showToast('Account deleted! 🗑️');
        }
    }

    /* ================================================
       CATEGORY MANAGEMENT
    ================================================ */
    renderCategoryManager() {
        const container = document.getElementById('category-manager-container');
        if (!container) return;
        container.innerHTML = '';
        const editableTypes = ['expense', 'expense_kind', 'income', 'savings', 'debt', 'debt_payment'];
        editableTypes.forEach(type => {
            const label = CATEGORY_LABELS[type] || type;
            const items = sharedDB.getCategories(this.userId, type);
            let itemsHtml = '';
            items.forEach(cat => {
                const safeCat = cat.replace(/'/g, "\\'");
                itemsHtml += `
                    <li class="item-row compact-row">
                        <span>${cat}</span>
                        <div class="item-actions">
                            <button class="item-action edit-action" onclick="app.promptEditCategory('${type}', '${safeCat}')">
                                <i data-lucide="pencil"></i>
                            </button>
                            <button class="item-action" onclick="app.deleteCategory('${type}', '${safeCat}')">
                                <i data-lucide="trash-2"></i>
                            </button>
                        </div>
                    </li>
                `;
            });
            container.innerHTML += `
                <div class="card category-card">
                    <h3>${label}</h3>
                    <ul class="item-list">${itemsHtml}</ul>
                    <div class="add-cat-row">
                        <input type="text" id="add-cat-${type}" placeholder="New category name..." class="inline-input">
                        <button class="add-btn" onclick="app.addCategory('${type}')">
                            <i data-lucide="plus"></i>
                        </button>
                    </div>
                </div>
            `;
        });
        lucide.createIcons();
    }

    async addCategory(type) {
        const input = document.getElementById(`add-cat-${type}`);
        const name = input.value.trim();
        if (!name) return;
        const existing = sharedDB.getCategories(this.userId, type);
        if (existing.includes(name)) {
            await CuteModal.alert('Oops! 🎀', 'That category already exists!');
            return;
        }
        sharedDB.addCategory(this.userId, type, name);
        await this.save();
        input.value = '';
        this.renderCategoryManager();
        this.showToast('Category added! 🌸');
    }

    async promptEditCategory(type, oldName) {
        const newName = await CuteModal.prompt('Rename Category ✏️', 'Enter new category name:', oldName);
        if (newName && newName.trim()) {
            sharedDB.renameCategory(this.userId, type, oldName, newName.trim());
            await this.save();
            this.renderCategoryManager();
            this.showToast('Category renamed! ✏️');
        }
    }

    async deleteCategory(type, name) {
        const ok = await CuteModal.confirm('Delete Category 🗑️', `Remove "${name}"?`);
        if (ok) {
            sharedDB.deleteCategoryByName(this.userId, type, name);
            await this.save();
            this.renderCategoryManager();
            this.showToast('Category removed! 🗑️');
        }
    }

    /* ================================================
       RENDERING
    ================================================ */
    renderBalances() {
        const grid = document.getElementById('account-balances-grid');
        if (!grid) return;
        grid.innerHTML = '';
        Object.values(this.accounts()).forEach(acc => {
            grid.innerHTML += `
                <div class="balance-item">
                    <div class="balance-name">${acc.name}</div>
                    <div class="balance-amount">₱${acc.balance.toFixed(2)}</div>
                </div>
            `;
        });
    }

    renderBudgets() {
        const list = document.getElementById('budget-list');
        if (!list) return;
        list.innerHTML = '';
        this.budgets().forEach(b => {
            const safeCategory = b.category.replace(/'/g, "\\'");
            list.innerHTML += `
                <li class="item-row">
                    <div class="item-details">
                        <strong>${b.category}</strong>
                        <span>₱${b.amount.toFixed(2)} / month</span>
                    </div>
                    <div class="item-actions">
                        <button class="item-action edit-action" onclick="app.editBudget('${safeCategory}')">
                            <i data-lucide="pencil"></i>
                        </button>
                        <button class="item-action" onclick="app.deleteBudget('${safeCategory}')">
                            <i data-lucide="trash-2"></i>
                        </button>
                    </div>
                </li>
            `;
        });
        lucide.createIcons();
    }

    renderDashboard() {
        const now = new Date();
        const currentMonth = now.getMonth();
        const currentYear = now.getFullYear();
        const allTx = this.transactions();
        const budgets = this.budgets();

        const categorySpending = {};
        allTx.forEach(tx => {
            if (tx.year === currentYear && tx.month === currentMonth && tx.type === 'expense') {
                if (!categorySpending[tx.category]) categorySpending[tx.category] = 0;
                categorySpending[tx.category] += tx.amount;
            }
        });

        // Progress Bars
        const progressContainer = document.getElementById('category-progress-container');
        if (progressContainer) {
            progressContainer.innerHTML = '';
            if (budgets.length === 0) {
                progressContainer.innerHTML = '<p style="color: var(--text-light); text-align: center; font-size: 0.9rem;">No budgets set yet. Add some in Edit Budget!</p>';
            }
            budgets.forEach(b => {
                const spent = categorySpending[b.category] || 0;
                let percent = Math.min((spent / b.amount) * 100, 100);
                const isOver = spent > b.amount;
                progressContainer.innerHTML += `
                    <div class="progress-item">
                        <div class="progress-labels">
                            <span class="progress-category">${b.category}</span>
                            <span class="progress-amounts">₱${spent.toFixed(2)} / ₱${b.amount.toFixed(2)}</span>
                        </div>
                        <div class="progress-bar-bg">
                            <div class="progress-bar-fill ${isOver ? 'over-budget' : ''}" style="width: ${percent}%"></div>
                        </div>
                    </div>
                `;
            });
        }

        // Pie Chart
        const pieCtx = document.getElementById('monthlyPieChart');
        if (pieCtx) {
            const labels = Object.keys(categorySpending);
            const data = Object.values(categorySpending);
            if (this.charts.monthlyPie) this.charts.monthlyPie.destroy();
            if (data.length > 0) {
                this.charts.monthlyPie = new Chart(pieCtx, {
                    type: 'doughnut',
                    data: {
                        labels,
                        datasets: [{ data, backgroundColor: PIE_COLORS.slice(0, data.length), borderWidth: 0, cutout: '70%' }]
                    },
                    options: {
                        responsive: true, maintainAspectRatio: false,
                        plugins: { legend: { position: 'right', labels: { font: { family: 'Nunito' } } } }
                    }
                });
            }
        }

        // Annual Bar Chart
        const histCtx = document.getElementById('annualHistogram');
        if (histCtx) {
            const monthlyInc = Array(12).fill(0);
            const monthlyExp = Array(12).fill(0);
            allTx.forEach(tx => {
                if (tx.year === currentYear) {
                    if (['expense', 'debt_payment', 'savings'].includes(tx.type)) monthlyExp[tx.month] += tx.amount;
                    else if (tx.type === 'income') monthlyInc[tx.month] += tx.amount;
                }
            });
            if (this.charts.annualHist) this.charts.annualHist.destroy();
            this.charts.annualHist = new Chart(histCtx, {
                type: 'bar',
                data: {
                    labels: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
                    datasets: [
                        { label: 'Income', data: monthlyInc, backgroundColor: '#4ade80' },
                        { label: 'Outflow (Exp/Sav)', data: monthlyExp, backgroundColor: '#ff69b4' }
                    ]
                },
                options: {
                    responsive: true, maintainAspectRatio: false,
                    scales: { y: { beginAtZero: true } },
                    plugins: { legend: { position: 'top' } }
                }
            });
        }
    }

    /* ================================================
       EXPORT TO EXCEL
    ================================================ */
    async exportData() {
        this.showToast('Generating Excel... ⏳');
        const wb = new ExcelJS.Workbook();
        const pinkFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFF69B4' } };
        const lightPinkFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF0F5' } };
        const whiteFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
        const headerFont = { name: 'Calibri', size: 12, bold: true, color: { argb: 'FFFFFFFF' } };
        const titleFont = { name: 'Calibri', size: 16, bold: true, color: { argb: 'FFFF69B4' } };
        const normalFont = { name: 'Calibri', size: 11, color: { argb: 'FF5A4B4F' } };
        const boldFont = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF5A4B4F' } };
        const thinBorder = {
            top: { style: 'thin', color: { argb: 'FFFFB6C1' } },
            left: { style: 'thin', color: { argb: 'FFFFB6C1' } },
            bottom: { style: 'thin', color: { argb: 'FFFFB6C1' } },
            right: { style: 'thin', color: { argb: 'FFFFB6C1' } }
        };
        const applyHeaderRow = (sheet, row) => {
            row.eachCell(cell => { cell.fill = pinkFill; cell.font = headerFont; cell.border = thinBorder; cell.alignment = { vertical: 'middle', horizontal: 'center' }; });
            row.height = 28;
        };
        const applyDataRow = (sheet, row, idx) => {
            row.eachCell(cell => { cell.font = normalFont; cell.border = thinBorder; cell.fill = idx % 2 === 0 ? lightPinkFill : whiteFill; cell.alignment = { vertical: 'middle' }; });
        };

        const accounts = this.accounts();
        const budgets = this.budgets();
        const allTx = this.transactions();
        const now = new Date();
        const currentMonth = now.getMonth();
        const currentYear = now.getFullYear();

        const s1 = wb.addWorksheet('Summary', { properties: { tabColor: { argb: 'FFFF69B4' } } });
        s1.mergeCells('A1:D1');
        s1.getCell('A1').value = '🎀 Pink Cutesy Budget Tracker - Summary';
        s1.getCell('A1').font = titleFont;
        s1.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
        s1.getRow(1).height = 36;
        let r = 4;
        s1.mergeCells(`A${r}:D${r}`);
        s1.getCell(`A${r}`).value = '🏦 Account Balances';
        s1.getCell(`A${r}`).font = { ...boldFont, size: 13, color: { argb: 'FFFF69B4' } }; r++;
        const ah = s1.getRow(r); ah.values = ['Account', 'Balance (₱)']; applyHeaderRow(s1, ah); r++;
        let ai = 0;
        Object.values(accounts).forEach(acc => {
            const row = s1.getRow(r);
            row.values = [acc.name, acc.balance]; row.getCell(2).numFmt = '#,##0.00';
            applyDataRow(s1, row, ai); r++; ai++;
        });
        s1.columns = [{ width: 25 }, { width: 18 }, { width: 18 }, { width: 18 }];

        const s2 = wb.addWorksheet('Transactions', { properties: { tabColor: { argb: 'FFD84B90' } } });
        s2.mergeCells('A1:G1');
        s2.getCell('A1').value = '🎀 All Transactions'; s2.getCell('A1').font = titleFont;
        s2.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' }; s2.getRow(1).height = 36;
        const th = s2.getRow(2); th.values = ['Date', 'Type', 'Category', 'Amount (₱)', 'Account', 'Note', 'Effect'];
        applyHeaderRow(s2, th);
        allTx.forEach((tx, idx) => {
            const d = new Date(tx.date);
            const dateStr = d.toLocaleDateString('en-PH', { year: 'numeric', month: 'long', day: 'numeric' });
            let accName = '';
            if (tx.accountId && accounts[tx.accountId]) accName = accounts[tx.accountId].name;
            else if (tx.fromId && tx.toId) accName = `${accounts[tx.fromId]?.name || tx.fromId} → ${accounts[tx.toId]?.name || tx.toId}`;
            let effect = '';
            if (['expense', 'debt_payment', 'savings'].includes(tx.type)) effect = 'Deducted';
            else if (tx.type === 'income') effect = 'Added';
            else if (tx.type === 'transfer') effect = 'Transfer';
            else if (tx.type === 'debt') effect = 'No effect';
            const row = s2.getRow(idx + 3);
            row.values = [dateStr, tx.type.replace('_', ' ').replace(/\b\w/g, l => l.toUpperCase()), tx.category, tx.amount, accName, tx.note || '', effect];
            row.getCell(4).numFmt = '#,##0.00'; applyDataRow(s2, row, idx);
        });
        s2.columns = [{ width: 22 }, { width: 16 }, { width: 22 }, { width: 16 }, { width: 25 }, { width: 30 }, { width: 14 }];

        const buffer = await wb.xlsx.writeBuffer();
        const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = `PinkCutesy_Budget_${currentYear}_${String(currentMonth + 1).padStart(2, '0')}.xlsx`;
        a.click(); URL.revokeObjectURL(url);
        this.showToast('Excel exported! 📊💕');
    }

    showToast(msg) {
        const toast = document.getElementById('toast');
        toast.textContent = msg;
        toast.classList.remove('hidden');
        setTimeout(() => toast.classList.add('hidden'), 3000);
    }
}

/* ================================================
   BOOT — Initialize shared DB, then show login
================================================ */
let sharedDB;
let app = null;

document.addEventListener('DOMContentLoaded', async () => {
    sharedDB = new SharedDB();
    await sharedDB.init();
    new PixelHearts();
    lucide.createIcons();
    // Always start at login screen
    document.getElementById('login-screen').classList.remove('hidden');
    document.getElementById('app-wrapper').classList.add('hidden');
});
