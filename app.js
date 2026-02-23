/* ================================================
   PINK CUTESY BUDGET TRACKER - app.js
   Multi-User SQLite Auth + Per-User Budget Data
================================================ */

/* Format peso amounts with commas */
function fmtPeso(n) { return '\u20b1' + Number(n).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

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

const DEFAULT_CREDIT_ACCOUNTS = {
    'cc1': { name: 'Credit Card 1', balance: 0 },
    'shopee': { name: 'ShopeePay Later', balance: 0 },
    'tiktok': { name: 'TikTok Pay Later', balance: 0 },
    'billease': { name: 'Billease', balance: 0 },
    'atome': { name: 'Atome', balance: 0 }
};

const DEFAULT_CATEGORIES = {
    expense: ['Fixed', 'Variable'],
    expense_kind: [
        { name: 'Tuition', group: 'Fixed' },
        { name: 'Phone Installment', group: 'Fixed' },
        { name: 'WiFi', group: 'Fixed' },
        { name: 'Water', group: 'Variable' },
        { name: 'Electricity', group: 'Variable' },
        { name: 'Food', group: 'Variable' },
        { name: 'Transportation', group: 'Variable' }
    ],
    income: ['Full-time Income', 'Part-time Income', 'Freelance', 'Extra Income'],
    savings: [
        { name: 'Health', group: 'Personal' },
        { name: 'Fun', group: 'Personal' },
        { name: 'Work', group: 'Personal' },
        { name: 'Home', group: 'Shared' },
        { name: 'Car', group: 'Shared' },
        { name: "Baby's Health", group: 'Not for Me' },
        { name: "Baby's Birthday", group: 'Not for Me' },
        { name: "Baby's Other Needs", group: 'Not for Me' }
    ],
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
        }
        // Always run createTables — it uses CREATE TABLE IF NOT EXISTS
        // and includes ALTER TABLE migrations for schema upgrades
        this.createTables();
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
                account_type TEXT DEFAULT 'money',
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
                to_id TEXT,
                credit_due_date TEXT,
                payment_method TEXT
            );
        `);

        // CATEGORIES per user
        this.db.run(`
            CREATE TABLE IF NOT EXISTS categories (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                type TEXT NOT NULL,
                name TEXT NOT NULL,
                group_name TEXT
            );
        `);

        // Migrations for existing databases
        try { this.db.run(`ALTER TABLE transactions ADD COLUMN credit_due_date TEXT`); } catch (e) { }
        try { this.db.run(`ALTER TABLE transactions ADD COLUMN payment_method TEXT`); } catch (e) { }
        try { this.db.run(`ALTER TABLE categories ADD COLUMN group_name TEXT`); } catch (e) { }
        try { this.db.run(`ALTER TABLE accounts ADD COLUMN account_type TEXT DEFAULT 'money'`); } catch (e) { }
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
    getAccounts(userId, accountType) {
        let sql = "SELECT id, name, balance, account_type FROM accounts WHERE user_id = ?";
        const params = [userId];
        if (accountType) {
            sql += " AND account_type = ?";
            params.push(accountType);
        }
        sql += " ORDER BY rowid";
        const rows = this.db.exec(sql, params);
        if (!rows.length) return {};
        const result = {};
        rows[0].values.forEach(([id, name, balance, atype]) => {
            result[id] = { name, balance, accountType: atype || 'money' };
        });
        return result;
    }

    getMoneyAccounts(userId) {
        return this.getAccounts(userId, 'money');
    }

    getCreditAccounts(userId) {
        return this.getAccounts(userId, 'credit');
    }

    seedDefaultsForUser(userId) {
        // Seed debit accounts
        Object.entries(DEFAULT_ACCOUNTS).forEach(([id, acc]) => {
            this.db.run(
                "INSERT OR IGNORE INTO accounts (id, user_id, name, balance, account_type) VALUES (?, ?, ?, ?, ?)",
                [id, userId, acc.name, acc.balance, 'money']
            );
        });
        // Seed credit accounts
        Object.entries(DEFAULT_CREDIT_ACCOUNTS).forEach(([id, acc]) => {
            this.db.run(
                "INSERT OR IGNORE INTO accounts (id, user_id, name, balance, account_type) VALUES (?, ?, ?, ?, ?)",
                [id, userId, acc.name, acc.balance, 'credit']
            );
        });
        // Seed categories
        Object.entries(DEFAULT_CATEGORIES).forEach(([type, cats]) => {
            cats.forEach(item => {
                if (typeof item === 'object') {
                    this.db.run(
                        "INSERT INTO categories (user_id, type, name, group_name) VALUES (?, ?, ?, ?)",
                        [userId, type, item.name, item.group]
                    );
                } else {
                    this.db.run(
                        "INSERT INTO categories (user_id, type, name) VALUES (?, ?, ?)",
                        [userId, type, item]
                    );
                }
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

    addAccount(userId, id, name, balance, accountType) {
        this.db.run("INSERT INTO accounts (id, user_id, name, balance, account_type) VALUES (?, ?, ?, ?, ?)", [id, userId, name, balance, accountType || 'money']);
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
            "INSERT INTO transactions (user_id, type, category, amount, date, note, month, year, account_id, from_id, to_id, credit_due_date, payment_method) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [userId, tx.type, tx.category, tx.amount, tx.date, tx.note, tx.month, tx.year, tx.accountId || null, tx.fromId || null, tx.toId || null, tx.creditDueDate || null, tx.paymentMethod || null]
        );
    }

    getTransactions(userId) {
        const rows = this.db.exec(
            "SELECT id, type, category, amount, date, note, month, year, account_id, from_id, to_id, credit_due_date, payment_method FROM transactions WHERE user_id = ? ORDER BY date DESC",
            [userId]
        );
        if (!rows.length) return [];
        return rows[0].values.map(([id, type, category, amount, date, note, month, year, account_id, from_id, to_id, credit_due_date, payment_method]) => ({
            id, type, category, amount, date, note, month, year, accountId: account_id, fromId: from_id, toId: to_id, creditDueDate: credit_due_date, paymentMethod: payment_method
        }));
    }

    /* ---- CATEGORY METHODS ---- */
    getCategories(userId, type) {
        const rows = this.db.exec(
            "SELECT name, group_name FROM categories WHERE user_id = ? AND type = ? ORDER BY rowid",
            [userId, type]
        );
        if (!rows.length) return [];
        return rows[0].values.map(r => ({ name: r[0], group: r[1] }));
    }

    getCategoryNames(userId, type) {
        return this.getCategories(userId, type).map(c => c.name);
    }

    addCategory(userId, type, name, groupName) {
        this.db.run("INSERT INTO categories (user_id, type, name, group_name) VALUES (?, ?, ?, ?)", [userId, type, name, groupName || null]);
    }

    renameCategory(userId, type, oldName, newName) {
        this.db.run("UPDATE categories SET name = ? WHERE user_id = ? AND type = ? AND name = ?", [newName, userId, type, oldName]);
    }

    updateCategoryGroup(userId, type, name, groupName) {
        this.db.run("UPDATE categories SET group_name = ? WHERE user_id = ? AND type = ? AND name = ?", [groupName, userId, type, name]);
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

    if (type === 'credit_payment') {
        return pick([
            'Bayad utang queen! Responsible naman pala~ 💳✅',
            'One step closer to zero debt, babe! 🎀💪',
            'Paying off credit like a boss! Proud of you! 💖✨',
            'Credit card? More like credit CLEARED! 💕🌸',
            'Debt repayment era = glow up era! 👑💳',
            'Bye debt! Hello financial freedom~ 🌷💰'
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

    // ---- Welcome Transition ----
    const welcomeMessages = [
        `You're amazing at managing your budget, ${user.displayName}! Keep it up babe~ 💕`,
        `Being mindful of your spending is so attractive, ${user.displayName}! Slay queen~ 👑`,
        `Every peso saved is a step closer to your dreams, ${user.displayName}! 🌸`,
        `Look at you being all financially responsible! So proud of you, ${user.displayName}! 💖`,
        `${user.displayName}, your budgeting game is on point! Let's keep going~ ✨`,
        `Hey ${user.displayName}! Saving money today, slaying goals tomorrow! 🎀`,
        `${user.displayName}, conscious spending = future you thanking present you! 💗`,
        `Smart, cute, and good with money?! That's you, ${user.displayName}! 🌷`,
    ];
    const randomMsg = welcomeMessages[Math.floor(Math.random() * welcomeMessages.length)];

    const overlay = document.getElementById('welcome-overlay');
    document.getElementById('welcome-title').textContent = `Welcome back, ${user.displayName}!`;
    document.getElementById('welcome-message').textContent = randomMsg;

    document.getElementById('login-screen').classList.add('hidden');
    overlay.classList.remove('hidden');

    // After 3 seconds, swipe out and show app
    setTimeout(() => {
        overlay.classList.add('farewell');
        setTimeout(() => {
            overlay.classList.add('hidden');
            overlay.classList.remove('farewell');
            document.getElementById('app-wrapper').classList.remove('hidden');
            document.getElementById('header-greeting').textContent = `Hey, ${user.displayName}!`;

            app = new BudgetApp(user.id);
            app.start();

            // Check for upcoming credit due dates
            setTimeout(() => app.checkCreditDues(), 500);
        }, 800);
    }, 3000);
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
        // Fix existing accounts that have NULL account_type (from before credit update)
        sharedDB.db.run("UPDATE accounts SET account_type = 'money' WHERE account_type IS NULL AND user_id = ?", [this.userId]);

        // Migrate: seed credit accounts for existing users who don't have them
        const creditAccs = this.creditAccounts();
        if (Object.keys(creditAccs).length === 0) {
            Object.entries(DEFAULT_CREDIT_ACCOUNTS).forEach(([id, acc]) => {
                sharedDB.addAccount(this.userId, id, acc.name, acc.balance, 'credit');
            });
        }
        // Persist all migrations
        sharedDB.persist();

        document.getElementById('transaction-date').valueAsDate = new Date();
        this.renderBalances();
        this.renderBudgets();
        this.renderDashboard();
        this.populateAccountDropdowns();
        lucide.createIcons();
        // Navigate to main menu
        this.navigateTo('main-menu');
    }

    accounts() { return sharedDB.getAccounts(this.userId); }
    debitAccounts() { return sharedDB.getMoneyAccounts(this.userId); }
    creditAccounts() { return sharedDB.getCreditAccounts(this.userId); }
    budgets() { return sharedDB.getBudgets(this.userId); }
    transactions() { return sharedDB.getTransactions(this.userId); }

    async save() {
        await sharedDB.persist();
        this.renderBalances();
    }

    navigateTo(viewId) {
        document.querySelectorAll('.view-section, #main-menu').forEach(el => {
            el.classList.add('hidden');
            el.classList.remove('active-view');
        });
        const target = document.getElementById(viewId);
        target.classList.remove('hidden');
        target.classList.add('active-view');

        if (viewId === 'view-budget-actual') this.renderDashboard();
        else if (viewId === 'view-record-transaction') {
            this.populateAccountDropdowns();
            this.resetTxWizard();
        } else if (viewId === 'view-edit-budget') {
            this.resetBudgetWizard();
            this.renderBudgets();
        } else if (viewId === 'view-set-balances') this.renderBalanceInputs();
        else if (viewId === 'view-manage-settings') {
            this.renderAccountManager();
            this.switchSettingsTab('money');
        } else if (viewId === 'view-credit-payment') {
            this.renderCreditPaymentView();
        }
        lucide.createIcons();
    }

    /* ================================================
   STEP WIZARD — Record Transaction
================================================ */
    resetTxWizard() {
        this._txBreadcrumb = [];
        document.getElementById('tx-breadcrumb-card').style.display = 'none';
        document.getElementById('tx-breadcrumb').innerHTML = '';
        document.getElementById('tx-step-type').classList.remove('hidden');
        document.getElementById('tx-step-2').classList.add('hidden');
        document.getElementById('tx-step-3').classList.add('hidden');
        const step4 = document.getElementById('tx-step-4');
        if (step4) step4.classList.add('hidden');
        document.getElementById('tx-step-form').classList.add('hidden');
        document.getElementById('tx-budget-message').style.display = 'none';
        // render balances (split debit/credit)
        const grid = document.getElementById('account-balances-grid');
        if (grid) {
            const debit = this.debitAccounts();
            const credit = this.creditAccounts();
            let html = '<div class="balance-section-label">💵 Debit Accounts</div>';
            html += Object.entries(debit).map(([k, a]) =>
                `<div class="balance-item"><strong>${a.name}</strong><span>${fmtPeso(a.balance)}</span></div>`
            ).join('');
            if (Object.keys(credit).length > 0) {
                html += '<div class="balance-section-label credit-label">💳 Credit (Owed)</div>';
                html += Object.entries(credit).map(([k, a]) =>
                    `<div class="balance-item credit-balance-item"><strong>${a.name}</strong><span>${fmtPeso(a.balance)}</span></div>`
                ).join('');
            }
            grid.innerHTML = html;
        }
    }

    _updateBreadcrumb(crumbs) {
        this._txBreadcrumb = crumbs;
        const bc = document.getElementById('tx-breadcrumb');
        const card = document.getElementById('tx-breadcrumb-card');
        if (crumbs.length === 0) { card.style.display = 'none'; return; }
        card.style.display = '';
        bc.innerHTML = crumbs.map((c, i) => {
            const arrow = i < crumbs.length - 1 ? '<span class="crumb-arrow"> › </span>' : '';
            return `<span class="crumb-item" onclick="app.txGoBack(${i})">${c.label}</span>${arrow}`;
        }).join('');
    }

    txGoBack(index) {
        // Hide all steps
        document.getElementById('tx-step-2').classList.add('hidden');
        document.getElementById('tx-step-3').classList.add('hidden');
        const s4 = document.getElementById('tx-step-4');
        if (s4) s4.classList.add('hidden');
        document.getElementById('tx-step-form').classList.add('hidden');

        if (index === 0) {
            // Go back to type selection
            this.resetTxWizard();
        } else {
            // Replay steps up to the clicked index
            const crumbs = this._txBreadcrumb.slice(0, index);
            const type = crumbs[0].value; // income/expense/savings/transfer

            // Re-trigger from the clicked breadcrumb's parent step
            this._txBreadcrumb = crumbs.slice(0, index);
            this._updateBreadcrumb(this._txBreadcrumb);

            if (index === 1) {
                // Clicked step 2 item → re-show step 2 (e.g. re-show Fixed/Variable)
                this.txChooseType(type, true);
            } else if (index === 2) {
                // Clicked step 3 item → replay step 2 choice to re-show step 3
                const step2Value = crumbs[1].value;
                this._txBreadcrumb = crumbs.slice(0, 1);
                this._updateBreadcrumb(this._txBreadcrumb);
                this.txChooseStep2(type, step2Value);
            } else if (index === 3) {
                // Clicked step 4 item → replay up to step 3
                const step2Value = crumbs[1].value;
                const step3Value = crumbs[2].value;
                this._txBreadcrumb = crumbs.slice(0, 2);
                this._updateBreadcrumb(this._txBreadcrumb);
                if (type === 'expense') {
                    this.txChooseStep3('expense', step2Value, step3Value);
                } else if (type === 'savings') {
                    this.txSavingsGroup(step2Value, step3Value);
                }
            }
        }
    }

    txChooseType(type, skipBreadcrumb) {
        document.getElementById('transaction-type').value = type;
        document.getElementById('tx-step-type').classList.add('hidden');
        document.getElementById('tx-step-2').classList.add('hidden');
        document.getElementById('tx-step-3').classList.add('hidden');
        const s4 = document.getElementById('tx-step-4');
        if (s4) s4.classList.add('hidden');
        document.getElementById('tx-step-form').classList.add('hidden');

        const typeLabels = { income: '💰 Income', expense: '💸 Expense', savings: '🐷 Savings', transfer: '🔄 Transfer' };
        const crumbs = [{ label: typeLabels[type] || type, value: type }];
        this._updateBreadcrumb(crumbs);

        const step2 = document.getElementById('tx-step-2');
        const step2Title = document.getElementById('tx-step-2-title');
        const step2Btns = document.getElementById('tx-step-2-buttons');
        step2.classList.remove('hidden');
        step2Btns.innerHTML = '';

        if (type === 'income') {
            step2Title.textContent = 'Choose income source 💰';
            const sources = sharedDB.getCategoryNames(this.userId, 'income');
            sources.forEach(s => {
                step2Btns.innerHTML += `<button class="step-choice-btn" onclick="app.txChooseStep2('income', '${s.replace(/'/g, "\\'")}')"> ${s}</button>`;
            });
        } else if (type === 'expense') {
            step2Title.textContent = 'Fixed or Variable? 💸';
            step2Btns.innerHTML = `
            <button class="step-choice-btn" onclick="app.txChooseStep2('expense', 'Fixed')">📌 Fixed</button>
            <button class="step-choice-btn" onclick="app.txChooseStep2('expense', 'Variable')">🔄 Variable</button>`;
        } else if (type === 'savings') {
            step2Title.textContent = 'Add or Withdraw? 🐷';
            step2Btns.innerHTML = `
            <button class="step-choice-btn" onclick="app.txChooseStep2('savings', 'add')">➕ Add Savings</button>
            <button class="step-choice-btn" onclick="app.txChooseStep2('savings', 'withdraw')">➖ Withdraw Savings</button>`;
        } else if (type === 'transfer') {
            step2Title.textContent = 'Transfer from which account? 🔄';
            const accounts = this.accounts();
            Object.entries(accounts).forEach(([id, acc]) => {
                step2Btns.innerHTML += `<button class="step-choice-btn" onclick="app.txTransferFrom('${id}')">${acc.name} (${fmtPeso(acc.balance)})</button>`;
            });
        }
        lucide.createIcons();
    }

    // --- Fund Transfer flow ---
    txTransferFrom(fromId) {
        document.getElementById('tx-step-2').classList.add('hidden');
        this._txTransferFromId = fromId;
        const accounts = this.accounts();
        const fromName = accounts[fromId]?.name || fromId;
        const crumbs = [...this._txBreadcrumb, { label: `From: ${fromName}`, value: fromId }];
        this._updateBreadcrumb(crumbs);

        const step3 = document.getElementById('tx-step-3');
        const step3Title = document.getElementById('tx-step-3-title');
        const step3Btns = document.getElementById('tx-step-3-buttons');
        step3.classList.remove('hidden');
        step3Btns.innerHTML = '';
        step3Title.textContent = 'Transfer to which account? 🔄';
        Object.entries(accounts).forEach(([id, acc]) => {
            if (id !== fromId) {
                step3Btns.innerHTML += `<button class="step-choice-btn" onclick="app.txTransferTo('${id}')">${acc.name} (${fmtPeso(acc.balance)})</button>`;
            }
        });
    }

    txTransferTo(toId) {
        document.getElementById('tx-step-3').classList.add('hidden');
        const accounts = this.accounts();
        const toName = accounts[toId]?.name || toId;
        const crumbs = [...this._txBreadcrumb, { label: `To: ${toName}`, value: toId }];
        this._updateBreadcrumb(crumbs);
        this._txTransferToId = toId;
        this._showTxForm('transfer', 'Fund Transfer');
    }

    txChooseStep2(type, choice) {
        document.getElementById('transaction-sub-type').value = choice;
        document.getElementById('tx-step-2').classList.add('hidden');

        const crumbs = [...this._txBreadcrumb, { label: choice, value: choice }];
        this._updateBreadcrumb(crumbs);

        if (type === 'income') {
            // Income: chosen source → show form directly
            document.getElementById('expense-kind').value = choice;
            this._showTxForm('income', choice);
        } else if (type === 'expense') {
            // Expense: chose Fixed/Variable → show categories
            const step3 = document.getElementById('tx-step-3');
            const step3Title = document.getElementById('tx-step-3-title');
            const step3Btns = document.getElementById('tx-step-3-buttons');
            step3.classList.remove('hidden');
            step3Btns.innerHTML = '';
            step3Title.textContent = `Choose ${choice} expense category`;

            // Get expense categories — filter by Fixed/Variable group
            const allKinds = sharedDB.getCategories(this.userId, 'expense_kind');
            const matchingKinds = allKinds.filter(k => k.group === choice).map(k => k.name);
            const budgetCats = this.budgets().map(b => b.category);
            const allCats = [...new Set([...matchingKinds, ...budgetCats.filter(bc => matchingKinds.includes(bc))])];
            if (allCats.length === 0) {
                // Fallback: show all categories if none match the group
                const fallback = allKinds.map(k => k.name);
                [...new Set([...fallback, ...budgetCats])].forEach(c => {
                    step3Btns.innerHTML += `<button class="step-choice-btn" onclick="app.txChooseStep3('expense', '${choice}', '${c.replace(/'/g, "\\'")}')"> ${c}</button>`;
                });
            } else {
                allCats.forEach(c => {
                    step3Btns.innerHTML += `<button class="step-choice-btn" onclick="app.txChooseStep3('expense', '${choice}', '${c.replace(/'/g, "\\'")}')"> ${c}</button>`;
                });
            }
        } else if (type === 'savings') {
            // Savings: chose Add/Withdraw → show groups (Personal/Shared/Not for Me)
            const step3 = document.getElementById('tx-step-3');
            const step3Title = document.getElementById('tx-step-3-title');
            const step3Btns = document.getElementById('tx-step-3-buttons');
            step3.classList.remove('hidden');
            step3Btns.innerHTML = '';
            step3Title.textContent = 'What type of savings? 🐷';
            step3Btns.innerHTML = `
            <button class="step-choice-btn" onclick="app.txSavingsGroup('${choice}', 'Personal')">👤 Personal</button>
            <button class="step-choice-btn" onclick="app.txSavingsGroup('${choice}', 'Shared')">👥 Shared</button>
            <button class="step-choice-btn" onclick="app.txSavingsGroup('${choice}', 'Not for Me')">🎁 Not for Me</button>`;
        }
    }

    // --- Savings group → category ---
    txSavingsGroup(addOrWithdraw, group) {
        document.getElementById('tx-step-3').classList.add('hidden');
        const crumbs = [...this._txBreadcrumb, { label: group, value: group }];
        this._updateBreadcrumb(crumbs);

        const step4 = document.getElementById('tx-step-4');
        const step4Title = document.getElementById('tx-step-4-title');
        const step4Btns = document.getElementById('tx-step-4-buttons');
        step4.classList.remove('hidden');
        step4Btns.innerHTML = '';
        step4Title.textContent = `Choose ${group} savings 🐷`;

        const allSavings = sharedDB.getCategories(this.userId, 'savings');
        const matchingSavings = allSavings.filter(k => k.group === group).map(k => k.name);
        const cats = matchingSavings.length > 0 ? matchingSavings : allSavings.map(k => k.name);
        cats.forEach(s => {
            step4Btns.innerHTML += `<button class="step-choice-btn" onclick="app.txChooseSavingsCategory('${addOrWithdraw}', '${s.replace(/'/g, "\\'")}')"> ${s}</button>`;
        });
    }

    txChooseSavingsCategory(addOrWithdraw, category) {
        const step4 = document.getElementById('tx-step-4');
        if (step4) step4.classList.add('hidden');
        document.getElementById('expense-kind').value = category;
        const crumbs = [...this._txBreadcrumb, { label: category, value: category }];
        this._updateBreadcrumb(crumbs);
        this._showTxForm(addOrWithdraw === 'add' ? 'savings' : 'savings_withdraw', category);
    }

    txChooseStep3(type, subType, category) {
        document.getElementById('tx-step-3').classList.add('hidden');
        document.getElementById('expense-kind').value = category;

        const crumbs = [...this._txBreadcrumb, { label: category, value: category }];
        this._updateBreadcrumb(crumbs);

        if (type === 'expense') {
            // Ask Cash or Credit on step-4
            const step4 = document.getElementById('tx-step-4');
            const step4Title = document.getElementById('tx-step-4-title');
            const step4Btns = document.getElementById('tx-step-4-buttons');
            step4.classList.remove('hidden');
            step4Btns.innerHTML = `
            <button class="step-choice-btn" onclick="app.txChoosePayment('${subType}', '${category.replace(/'/g, "\\'")}'` + `, 'cash')">💵 Paid in Cash</button>
            <button class="step-choice-btn" onclick="app.txChoosePayment('${subType}', '${category.replace(/'/g, "\\'")}'` + `, 'credit')">💳 Paid via Credit</button>`;
            step4Title.textContent = 'How was it paid? 💕';
        }
    }

    txChoosePayment(subType, category, paymentMethod) {
        document.getElementById('tx-payment-method').value = paymentMethod;
        const step4 = document.getElementById('tx-step-4');
        if (step4) step4.classList.add('hidden');

        const crumbs = [...this._txBreadcrumb, { label: paymentMethod === 'cash' ? '💵 Cash' : '💳 Credit', value: paymentMethod }];
        this._updateBreadcrumb(crumbs);

        this._showTxForm('expense', category, subType, paymentMethod);
    }

    _showTxForm(type, category, subType, paymentMethod) {
        // Hide any remaining step elements
        const s4 = document.getElementById('tx-step-4');
        if (s4) s4.classList.add('hidden');
        const form = document.getElementById('tx-step-form');
        form.classList.remove('hidden');
        document.getElementById('transaction-date').valueAsDate = new Date();

        const amountInput = document.getElementById('transaction-amount');
        const amountLabel = document.getElementById('tx-amount-label');
        const accountLabel = document.getElementById('tx-account-label');
        const fromGroup = document.getElementById('group-account-from');
        const toGroup = document.getElementById('group-account-to');
        const creditDueGroup = document.getElementById('group-credit-due');
        const budgetMsg = document.getElementById('tx-budget-message');
        budgetMsg.style.display = 'none';

        fromGroup.classList.remove('hidden');
        toGroup.classList.add('hidden');
        creditDueGroup.classList.add('hidden');
        amountInput.value = '';
        amountInput.placeholder = '0.00';

        if (type === 'income') {
            document.getElementById('transaction-type').value = 'income';
            accountLabel.textContent = 'Debit Account (added to)';
            amountLabel.textContent = 'Amount';
            this.populateAccountDropdowns('debit');
        } else if (type === 'expense') {
            document.getElementById('transaction-type').value = 'expense';
            document.getElementById('transaction-sub-type').value = subType;

            if (paymentMethod === 'credit') {
                accountLabel.textContent = '💳 Credit Account';
                creditDueGroup.classList.remove('hidden');
                this.populateAccountDropdowns('credit');
            } else {
                accountLabel.textContent = 'Debit Account (deducted from)';
                this.populateAccountDropdowns('debit');
            }

            // Pre-fill amount for Fixed expenses
            if (subType === 'Fixed') {
                const budgets = this.budgets();
                const budgetItem = budgets.find(b => b.category.toLowerCase() === category.toLowerCase());
                if (budgetItem) {
                    amountInput.value = budgetItem.amount.toFixed(2);
                    amountLabel.textContent = `Amount (Budget: ${fmtPeso(budgetItem.amount)})`;
                }
            } else {
                amountLabel.textContent = 'Amount';
            }

            // Show budget status message
            const budgets = this.budgets();
            const budgetItem = budgets.find(b => b.category.toLowerCase() === category.toLowerCase());
            if (budgetItem) {
                const now = new Date();
                const allTx = this.transactions();
                let totalSpent = 0;
                allTx.forEach(t => {
                    if (t.type === 'expense' && t.category && t.category.toLowerCase() === category.toLowerCase()
                        && t.month === now.getMonth() && t.year === now.getFullYear()) {
                        totalSpent += t.amount;
                    }
                });
                const pct = (totalSpent / budgetItem.amount) * 100;
                if (pct > 100) {
                    budgetMsg.textContent = `⚠️ Beh, over budget na to! ${Math.round(pct)}% na ng ${fmtPeso(budgetItem.amount)} budget. Higpit na sa gastos ha~`;
                    budgetMsg.style.display = '';
                } else if (pct > 65) {
                    budgetMsg.textContent = `💸 ${Math.round(pct)}% na ng budget for "${category}". ${fmtPeso(budgetItem.amount - totalSpent)} na lang ang natitira babe~`;
                    budgetMsg.style.display = '';
                }
            }
        } else if (type === 'savings') {
            document.getElementById('transaction-type').value = 'savings';
            accountLabel.textContent = 'Debit Account (deducted from)';
            amountLabel.textContent = 'Amount to Save';
            this.populateAccountDropdowns('debit');
        } else if (type === 'savings_withdraw') {
            document.getElementById('transaction-type').value = 'savings_withdraw';
            accountLabel.textContent = 'Debit Account (added to)';
            amountLabel.textContent = 'Amount to Withdraw';
            this.populateAccountDropdowns('debit');
        } else if (type === 'transfer') {
            document.getElementById('transaction-type').value = 'transfer';
            // Transfer uses pre-selected accounts, hide the dropdowns
            fromGroup.classList.add('hidden');
            toGroup.classList.add('hidden');
            amountLabel.textContent = 'Transfer Amount';
            const accounts = this.accounts();
            const fromName = accounts[this._txTransferFromId]?.name || '';
            const toName = accounts[this._txTransferToId]?.name || '';
            budgetMsg.textContent = `\ud83d\udd04 ${fromName} \u2192 ${toName}`;
            budgetMsg.style.display = '';
        }

        lucide.createIcons();
    }

    populateAccountDropdowns(filterType) {
        // filterType: 'debit' (cash/income/savings), 'credit' (credit expenses), 'all' (transfers)
        const filter = filterType || 'all';
        let accounts;
        if (filter === 'debit') {
            accounts = this.debitAccounts();
        } else if (filter === 'credit') {
            accounts = this.creditAccounts();
        } else {
            accounts = this.accounts();
        }
        ['account-from', 'account-to'].forEach(id => {
            const el = document.getElementById(id);
            if (!el) return;
            el.innerHTML = '';
            Object.entries(accounts).forEach(([key, acc]) => {
                const opt = document.createElement('option');
                opt.value = key;
                opt.textContent = `${acc.name} (${fmtPeso(acc.balance)})`;
                el.appendChild(opt);
            });
        });
    }

    /* ================================================
       RECORD TRANSACTION (with budget warnings)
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

        // === PRE-TRANSACTION WARNINGS ===

        // 1) Account balance check (for expense/debt_payment/savings/transfer)
        // Skip balance check for credit expenses (they increase debt, not deduct)
        const payMethod = document.getElementById('tx-payment-method').value;
        const effectiveFromId = type === 'transfer' ? this._txTransferFromId : fromAccId;
        const isCreditExpense = type === 'expense' && payMethod === 'credit';
        if (!isCreditExpense && ['expense', 'debt_payment', 'savings', 'transfer'].includes(type) && effectiveFromId && accounts[effectiveFromId]) {
            if (amount > accounts[effectiveFromId].balance) {
                const ok = await CuteModal.confirm(
                    'Kulang ang Balance! 😱',
                    `Babe, ${fmtPeso(amount)} ang gusto mong i-record pero ${fmtPeso(accounts[effectiveFromId].balance)} lang ang balance ng ${accounts[effectiveFromId].name}!\n\nMay fund transfer ka bang ginawa na hindi pa naka-record? Don\'t forget to record that too! 📝\n\nItuloy pa rin?`
                );
                if (!ok) return;
            }
        }

        // 2) Budget check for expenses
        let budgetPercent = null;
        if (type === 'expense') {
            const category = document.getElementById('expense-kind').value;
            const budgets = this.budgets();
            const budgetItem = budgets.find(b => b.category.toLowerCase() === category.toLowerCase());
            if (budgetItem) {
                const currentMonth = date.getMonth();
                const currentYear = date.getFullYear();
                const allTx = this.transactions();
                let totalSpent = 0;
                allTx.forEach(t => {
                    if (t.type === 'expense' && t.category && t.category.toLowerCase() === category.toLowerCase()
                        && t.month === currentMonth && t.year === currentYear) {
                        totalSpent += t.amount;
                    }
                });
                budgetPercent = ((totalSpent + amount) / budgetItem.amount) * 100;

                // Show warning modals based on budget %
                if (budgetPercent > 100) {
                    const tipid = await CuteModal.confirm(
                        'Over Budget Na! Tipid babe~ 😭',
                        `Beh, above the budget na for "${category}"! 💸 ${Math.round(budgetPercent)}% na ng ${fmtPeso(budgetItem.amount)} budget!\n\nMaging higpit na sa gastos ha~! Ituloy pa rin ang gastos?`
                    );
                    if (!tipid) {
                        const sure = await CuteModal.confirm(
                            'Are you sure you need it? 🤔',
                            `Do you really need this purchase babe?`
                        );
                        if (sure) {
                            // Yes, bawi next month
                            await CuteModal.alert('Okay babe 💖', 'Sige, bawi na lang next month ha~ Wag na ulitin! 🌸');
                        } else {
                            return; // Do not proceed
                        }
                    }
                } else if (budgetPercent > 85) {
                    const ok = await CuteModal.confirm(
                        'Bestie, Almost Over Budget! 🚨',
                        `Konting tiis na lang babe! ${Math.round(budgetPercent)}% na ng budget mo for "${category}"! (${fmtPeso(totalSpent + amount)} / ${fmtPeso(budgetItem.amount)})\n\nSure ka pa?`
                    );
                    if (!ok) return;
                } else if (budgetPercent > 65) {
                    await CuteModal.alert(
                        'Budget Alert 💸',
                        `Beh, malapit na maubos budget mo for "${category}"! ${Math.round(budgetPercent)}% na. Chill lang sa gastos ha~ 🌷`
                    );
                }
            }
        }

        // === SAVE TRANSACTION ===
        const creditDue = document.getElementById('credit-due-date').value;
        const tx = {
            type,
            subType: type === 'expense' ? subType : undefined,
            category: document.getElementById('expense-kind').value || subType,
            amount,
            date: date.toISOString(),
            note: (type === 'expense' ? `[${subType}] ` : '') + (note || ''),
            month: date.getMonth(),
            year: date.getFullYear(),
            paymentMethod: payMethod || undefined,
            creditDueDate: (payMethod === 'credit' && creditDue) ? creditDue : undefined
        };

        if (type === 'expense' && payMethod === 'credit') {
            // Credit expense: INCREASE credit account balance (debt goes up)
            sharedDB.updateAccountBalance(this.userId, fromAccId, accounts[fromAccId].balance + amount);
            tx.accountId = fromAccId;
        } else if (type === 'expense' || type === 'debt_payment' || type === 'savings') {
            sharedDB.updateAccountBalance(this.userId, fromAccId, accounts[fromAccId].balance - amount);
            tx.accountId = fromAccId;
        } else if (type === 'income' || type === 'savings_withdraw') {
            sharedDB.updateAccountBalance(this.userId, fromAccId, accounts[fromAccId].balance + amount);
            tx.accountId = fromAccId;
        } else if (type === 'transfer') {
            const tFromId = this._txTransferFromId;
            const tToId = this._txTransferToId;
            sharedDB.updateAccountBalance(this.userId, tFromId, accounts[tFromId].balance - amount);
            sharedDB.updateAccountBalance(this.userId, tToId, accounts[tToId].balance + amount);
            tx.fromId = tFromId;
            tx.toId = tToId;
            tx.category = 'Fund Transfer';
        }

        sharedDB.addTransaction(this.userId, tx);
        await this.save();

        const kikayMsg = getKikayPhrase(type, amount, budgetPercent);
        e.target.reset();
        document.getElementById('transaction-date').valueAsDate = new Date();
        this.resetTxWizard();
        this.populateAccountDropdowns();
        this.showToast(kikayMsg);
        this.navigateTo('main-menu');
    }

    /* ================================================
       CREDIT DUE DATE NOTIFICATIONS
    ================================================ */
    async checkCreditDues() {
        const allTx = this.transactions();
        const now = new Date();
        const oneWeek = 7 * 24 * 60 * 60 * 1000;
        const upcoming = [];

        allTx.forEach(tx => {
            if (tx.creditDueDate) {
                const due = new Date(tx.creditDueDate);
                const diff = due.getTime() - now.getTime();
                if (diff > 0 && diff <= oneWeek) {
                    const days = Math.ceil(diff / (24 * 60 * 60 * 1000));
                    upcoming.push({ category: tx.category || 'Credit', amount: tx.amount, days, dueDate: tx.creditDueDate });
                }
            }
        });

        if (upcoming.length > 0) {
            let msg = 'Hey babe! You have credit payments due soon:\n\n';
            upcoming.forEach(u => {
                msg += `💳 ${u.category} — ${fmtPeso(u.amount)} (${u.days} day${u.days > 1 ? 's' : ''} left, due ${u.dueDate})\n`;
            });
            msg += '\nDon\'t forget to pay ha~ 💖';
            await CuteModal.alert('Credit Due Soon! 💳', msg);
        }
    }

    /* ================================================
       BUDGET CRUD — Step Wizard
    ================================================ */
    resetBudgetWizard() {
        document.getElementById('budget-step-type').classList.remove('hidden');
        document.getElementById('budget-step-group').classList.add('hidden');
        document.getElementById('budget-step-category').classList.add('hidden');
        document.getElementById('budget-step-form').classList.add('hidden');
    }

    budgetChooseType(type) {
        document.getElementById('budget-type').value = type;
        document.getElementById('budget-step-type').classList.add('hidden');
        document.getElementById('budget-step-group').classList.add('hidden');
        document.getElementById('budget-step-category').classList.add('hidden');
        document.getElementById('budget-step-form').classList.add('hidden');

        if (type === 'income') {
            // Income: show income categories directly
            const cats = sharedDB.getCategoryNames(this.userId, 'income');
            this._showBudgetCategoryPicker('Choose income source 💰', cats, 'Expected Income');
        } else if (type === 'expense') {
            // Expense: show Fixed / Variable first
            const groupEl = document.getElementById('budget-step-group');
            const groupTitle = document.getElementById('budget-step-group-title');
            const groupBtns = document.getElementById('budget-step-group-buttons');
            groupEl.classList.remove('hidden');
            groupTitle.textContent = 'Fixed or Variable? 💸';
            groupBtns.innerHTML = `
            <button class="step-choice-btn" onclick="app.budgetChooseGroup('expense', 'Fixed')">📌 Fixed</button>
            <button class="step-choice-btn" onclick="app.budgetChooseGroup('expense', 'Variable')">🔄 Variable</button>`;
        } else if (type === 'savings') {
            // Savings: show Personal / Shared / Not for Me
            const groupEl = document.getElementById('budget-step-group');
            const groupTitle = document.getElementById('budget-step-group-title');
            const groupBtns = document.getElementById('budget-step-group-buttons');
            groupEl.classList.remove('hidden');
            groupTitle.textContent = 'What type of savings? 🐷';
            groupBtns.innerHTML = `
            <button class="step-choice-btn" onclick="app.budgetChooseGroup('savings', 'Personal')">👤 Personal</button>
            <button class="step-choice-btn" onclick="app.budgetChooseGroup('savings', 'Shared')">👥 Shared</button>
            <button class="step-choice-btn" onclick="app.budgetChooseGroup('savings', 'Not for Me')">🎁 Not for Me</button>`;
        }
    }

    budgetChooseGroup(type, group) {
        document.getElementById('budget-step-group').classList.add('hidden');

        if (type === 'expense') {
            const allKinds = sharedDB.getCategories(this.userId, 'expense_kind');
            const cats = allKinds.filter(k => k.group === group).map(k => k.name);
            this._showBudgetCategoryPicker(`Choose ${group} expense 💸`, cats.length > 0 ? cats : allKinds.map(k => k.name), 'Expected Expense');
        } else if (type === 'savings') {
            const allSavings = sharedDB.getCategories(this.userId, 'savings');
            const cats = allSavings.filter(k => k.group === group).map(k => k.name);
            this._showBudgetCategoryPicker(`Choose ${group} savings 🐷`, cats.length > 0 ? cats : allSavings.map(k => k.name), 'Expected Savings');
        }
    }

    _showBudgetCategoryPicker(title, categories, amountLabel) {
        const catEl = document.getElementById('budget-step-category');
        const catTitle = document.getElementById('budget-step-category-title');
        const catBtns = document.getElementById('budget-step-category-buttons');
        catEl.classList.remove('hidden');
        catTitle.textContent = title;
        catBtns.innerHTML = '';
        this._budgetAmountLabel = amountLabel;

        categories.forEach(cat => {
            const safe = cat.replace(/'/g, "\\'");
            // Check if budget already exists and show amount
            const budget = this.budgets().find(b => b.category.toLowerCase() === cat.toLowerCase());
            const label = budget ? `${cat} (${fmtPeso(budget.amount)})` : cat;
            catBtns.innerHTML += `<button class="step-choice-btn" onclick="app.budgetSelectCategory('${safe}')">${label}</button>`;
        });
    }

    budgetSelectCategory(category) {
        document.getElementById('budget-step-category').classList.add('hidden');
        document.getElementById('budget-category').value = category;

        // Show amount form
        const formEl = document.getElementById('budget-step-form');
        formEl.classList.remove('hidden');

        const label = document.getElementById('budget-selected-label');
        const type = document.getElementById('budget-type').value;
        const emoji = type === 'income' ? '💰' : type === 'expense' ? '💸' : '🐷';
        label.textContent = `${emoji} ${category}`;

        const amountLabel = document.getElementById('budget-amount-label');
        amountLabel.textContent = `${this._budgetAmountLabel || 'Monthly Amount'} (₱)`;

        // Pre-fill existing budget amount
        const budget = this.budgets().find(b => b.category.toLowerCase() === category.toLowerCase());
        const amountInput = document.getElementById('budget-amount');
        amountInput.value = budget ? budget.amount.toFixed(2) : '';
        amountInput.focus();
    }

    async handleEditBudget(e) {
        e.preventDefault();
        const category = document.getElementById('budget-category').value.trim();
        const amount = parseFloat(document.getElementById('budget-amount').value);
        if (!category || amount <= 0) return;
        sharedDB.upsertBudget(this.userId, category, amount);
        await this.save();
        this.resetBudgetWizard();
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
        // Navigate to edit budget and directly show the amount form
        this.navigateTo('view-edit-budget');
        document.getElementById('budget-step-type').classList.add('hidden');
        document.getElementById('budget-category').value = budget.category;
        document.getElementById('budget-amount').value = budget.amount;
        document.getElementById('budget-selected-label').textContent = `✏️ ${budget.category}`;
        document.getElementById('budget-amount-label').textContent = 'Monthly Amount (₱)';
        document.getElementById('budget-step-form').classList.remove('hidden');
        document.getElementById('budget-amount').focus();
    }

    /* ================================================
       BEGINNING BALANCE
    ================================================ */
    renderBalanceInputs() {
        const container = document.getElementById('balance-inputs-container');
        if (!container) return;
        container.innerHTML = '';
        const debit = this.debitAccounts();
        const credit = this.creditAccounts();
        container.innerHTML += '<h4 style="color: var(--melody-pink-main); margin-bottom: 0.5rem;">💵 Debit Accounts</h4>';
        Object.entries(debit).forEach(([key, acc]) => {
            container.innerHTML += `
                <div class="form-group">
                    <label for="bal-${key}">${acc.name}</label>
                    <input type="number" id="bal-${key}" step="0.01" min="0" placeholder="0.00" value="${acc.balance.toFixed(2)}">
                </div>
            `;
        });
        if (Object.keys(credit).length > 0) {
            container.innerHTML += '<h4 style="color: #e91e63; margin: 1rem 0 0.5rem;">💳 Credit Accounts (Amount Owed)</h4>';
            Object.entries(credit).forEach(([key, acc]) => {
                container.innerHTML += `
                    <div class="form-group">
                        <label for="bal-${key}">${acc.name} (owed)</label>
                        <input type="number" id="bal-${key}" step="0.01" min="0" placeholder="0.00" value="${acc.balance.toFixed(2)}">
                    </div>
                `;
            });
        }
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
        const debitAccounts = this.debitAccounts();
        container.innerHTML += '<h4 style="color: var(--melody-pink-main); margin-bottom: 0.5rem;">💵 Debit Accounts</h4>';
        Object.entries(debitAccounts).forEach(([key, acc]) => {
            const safeName = acc.name.replace(/'/g, "\\\\'");
            container.innerHTML += `
                <li class="item-row">
                    <div class="item-details">
                        <strong>${acc.name}</strong>
                        <span>${fmtPeso(acc.balance)}</span>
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
        container.innerHTML += `
            <form class="add-cat-row" onsubmit="app.handleAddAccount(event, 'money'); return false;" style="margin-top: 0.5rem; margin-bottom: 1.5rem;">
                <input type="text" id="new-debit-name" placeholder="New debit account..." class="inline-input" required>
                <input type="number" id="new-debit-balance" placeholder="Balance" step="0.01" min="0" class="inline-input" style="max-width: 120px;">
                <button type="submit" class="add-btn"><i data-lucide="plus"></i></button>
            </form>
        `;
        const creditAccounts = this.creditAccounts();
        container.innerHTML += '<h4 style="color: #e91e63; margin: 0.5rem 0;">💳 Credit Accounts</h4>';
        Object.entries(creditAccounts).forEach(([key, acc]) => {
            const safeName = acc.name.replace(/'/g, "\\\\'");
            container.innerHTML += `
                <li class="item-row credit-account-row">
                    <div class="item-details">
                        <strong>${acc.name}</strong>
                        <span style="color: #e91e63;">${fmtPeso(acc.balance)} owed</span>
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
        container.innerHTML += `
            <form class="add-cat-row" onsubmit="app.handleAddAccount(event, 'credit'); return false;" style="margin-top: 0.5rem;">
                <input type="text" id="new-credit-name" placeholder="New credit account..." class="inline-input" required>
                <input type="number" id="new-credit-balance" placeholder="Owed" step="0.01" min="0" class="inline-input" style="max-width: 120px;">
                <button type="submit" class="add-btn"><i data-lucide="plus"></i></button>
            </form>
        `;
        lucide.createIcons();
    }

    async handleAddAccount(e, accountType) {
        e.preventDefault();
        const isCredit = accountType === 'credit';
        const nameInput = document.getElementById(isCredit ? 'new-credit-name' : 'new-debit-name');
        const balInput = document.getElementById(isCredit ? 'new-credit-balance' : 'new-debit-balance');
        const name = nameInput.value.trim();
        const balance = parseFloat(balInput.value) || 0;
        if (!name) return;
        const key = (isCredit ? 'cc_' : 'acc_') + Date.now();
        sharedDB.addAccount(this.userId, key, name, balance, accountType);
        await this.save();
        nameInput.value = ''; balInput.value = '';
        this.renderAccountManager();
        this.showToast(isCredit ? 'Credit account added! 💳' : 'Account added! 🏦');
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
       CREDIT PAYMENT VIEW
    ================================================ */
    renderCreditPaymentView() {
        const container = document.getElementById('credit-payment-list');
        if (!container) return;
        container.innerHTML = '';
        const creditAccs = this.creditAccounts();
        if (Object.keys(creditAccs).length === 0) {
            container.innerHTML = '<p style="text-align:center; color: var(--text-light);">No credit accounts yet! Add one in Settings 🌸</p>';
            return;
        }
        Object.entries(creditAccs).forEach(([id, acc]) => {
            const hasBalance = acc.balance > 0;
            container.innerHTML += `
                <div class="credit-payment-card ${hasBalance ? '' : 'credit-clear'}">
                    <div class="credit-payment-info">
                        <h4>💳 ${acc.name}</h4>
                        <p class="credit-owed">${hasBalance ? `Owed: ${fmtPeso(acc.balance)}` : '✅ No balance! Clear ka na babe~ 🎀'}</p>
                    </div>
                    ${hasBalance ? `
                        <div class="credit-payment-actions">
                            <button class="step-choice-btn" onclick="app.creditPayPartly('${id}')">💵 Pay Partly</button>
                            <button class="step-choice-btn" onclick="app.creditPayFull('${id}')">💖 Pay Full</button>
                        </div>
                    ` : ''}
                </div>
            `;
        });
        document.getElementById('credit-payment-form-card').classList.add('hidden');
    }

    creditPayPartly(creditId) {
        this._creditPayId = creditId;
        const creditAccs = this.creditAccounts();
        const acc = creditAccs[creditId];
        const formCard = document.getElementById('credit-payment-form-card');
        formCard.classList.remove('hidden');
        document.getElementById('credit-pay-label').textContent = `Paying: ${acc.name} (${fmtPeso(acc.balance)} owed)`;
        document.getElementById('credit-pay-amount').value = '';
        document.getElementById('credit-pay-amount').max = acc.balance;
        document.getElementById('credit-pay-amount').focus();
        const debitAccs = this.debitAccounts();
        const sel = document.getElementById('credit-pay-from');
        sel.innerHTML = '';
        Object.entries(debitAccs).forEach(([key, a]) => {
            sel.innerHTML += `<option value="${key}">${a.name} (${fmtPeso(a.balance)})</option>`;
        });
    }

    creditPayFull(creditId) {
        this._creditPayId = creditId;
        const creditAccs = this.creditAccounts();
        const acc = creditAccs[creditId];
        const formCard = document.getElementById('credit-payment-form-card');
        formCard.classList.remove('hidden');
        document.getElementById('credit-pay-label').textContent = `Full payment: ${acc.name} — ${fmtPeso(acc.balance)}`;
        document.getElementById('credit-pay-amount').value = acc.balance.toFixed(2);
        const debitAccs = this.debitAccounts();
        const sel = document.getElementById('credit-pay-from');
        sel.innerHTML = '';
        Object.entries(debitAccs).forEach(([key, a]) => {
            sel.innerHTML += `<option value="${key}">${a.name} (${fmtPeso(a.balance)})</option>`;
        });
    }

    async handleCreditPayment(e) {
        e.preventDefault();
        const creditId = this._creditPayId;
        const amount = parseFloat(document.getElementById('credit-pay-amount').value);
        const fromId = document.getElementById('credit-pay-from').value;
        const allAccs = this.accounts();
        if (!creditId || !amount || amount <= 0 || !fromId) return;
        const creditAcc = allAccs[creditId];
        const debitAcc = allAccs[fromId];
        if (amount > debitAcc.balance) {
            const ok = await CuteModal.confirm(
                'Kulang ang Balance! 😱',
                `Babe, ${fmtPeso(amount)} ang gusto mong bayaran pero ${fmtPeso(debitAcc.balance)} lang ang ${debitAcc.name}! Ituloy pa rin?`
            );
            if (!ok) return;
        }
        sharedDB.updateAccountBalance(this.userId, fromId, debitAcc.balance - amount);
        const newCreditBal = Math.max(0, creditAcc.balance - amount);
        sharedDB.updateAccountBalance(this.userId, creditId, newCreditBal);
        const now = new Date();
        const tx = {
            type: 'credit_payment',
            category: `Credit Payment: ${creditAcc.name}`,
            amount,
            date: now.toISOString(),
            note: `Paid ${fmtPeso(amount)} to ${creditAcc.name} from ${debitAcc.name}`,
            month: now.getMonth(),
            year: now.getFullYear(),
            fromId: fromId,
            toId: creditId,
            paymentMethod: 'credit_payment'
        };
        sharedDB.addTransaction(this.userId, tx);
        await this.save();
        const kikayMsg = getKikayPhrase('credit_payment', amount, null);
        this.showToast(kikayMsg);
        this.renderCreditPaymentView();
    }

    /* ================================================
   SETTINGS — Tab Switching & Transaction Account Management
================================================ */
    switchSettingsTab(tab) {
        document.getElementById('settings-money').classList.toggle('hidden', tab !== 'money');
        document.getElementById('settings-transaction').classList.toggle('hidden', tab !== 'transaction');
        document.getElementById('stab-money').classList.toggle('active', tab === 'money');
        document.getElementById('stab-transaction').classList.toggle('active', tab === 'transaction');
        if (tab === 'money') this.renderAccountManager();
        if (tab === 'transaction') this.switchTxAccountTab('income');
    }

    switchTxAccountTab(tab) {
        ['income', 'expense', 'savings'].forEach(t => {
            const el = document.getElementById('txatab-' + t);
            if (el) el.classList.toggle('active', t === tab);
        });
        this._currentTxAccountTab = tab;
        this.renderTxAccountContent(tab);
    }

    renderTxAccountContent(tab) {
        const container = document.getElementById('tx-account-content');
        if (!container) return;
        container.innerHTML = '';

        if (tab === 'income') {
            const items = sharedDB.getCategoryNames(this.userId, 'income');
            let html = '<div class="card"><h3>💰 Income Sources</h3><ul class="item-list">';
            items.forEach(cat => {
                const safe = cat.replace(/'/g, "\\'");
                html += `<li class="item-row compact-row"><span>${cat}</span><div class="item-actions">
                <button class="item-action edit-action" onclick="app.promptEditCategory('income','${safe}')"><i data-lucide="pencil"></i></button>
                <button class="item-action" onclick="app.deleteCategory('income','${safe}')"><i data-lucide="trash-2"></i></button>
            </div></li>`;
            });
            html += `</ul><div class="add-cat-row"><input type="text" id="add-cat-income" placeholder="New income source..." class="inline-input">
            <button class="add-btn" onclick="app.addCategory('income')"><i data-lucide="plus"></i></button></div></div>`;
            container.innerHTML = html;

        } else if (tab === 'expense') {
            // Show expense categories grouped by Fixed / Variable
            const items = sharedDB.getCategories(this.userId, 'expense_kind');
            const budgets = this.budgets();
            const groups = ['Fixed', 'Variable'];
            const groupIcons = { 'Fixed': '📌', 'Variable': '🔄' };
            let html = '';

            groups.forEach(group => {
                const groupItems = items.filter(c => c.group === group);
                html += `<div class="card category-group-card"><h3>${groupIcons[group]} ${group} Expenses</h3><ul class="item-list">`;
                groupItems.forEach(catObj => {
                    const cat = catObj.name;
                    const safe = cat.replace(/'/g, "\\'");
                    const budget = budgets.find(b => b.category.toLowerCase() === cat.toLowerCase());
                    const budgetText = budget ? ` — ${fmtPeso(budget.amount)}/mo` : '';
                    html += `<li class="item-row compact-row"><span>${cat}${budgetText}</span><div class="item-actions">
                    <button class="item-action edit-action" onclick="app.promptEditCategory('expense_kind','${safe}')"><i data-lucide="pencil"></i></button>
                    <button class="item-action" onclick="app.deleteCategory('expense_kind','${safe}')"><i data-lucide="trash-2"></i></button>
                </div></li>`;
                });
                html += `</ul><div class="add-cat-row"><input type="text" id="add-cat-expense_kind-${group}" placeholder="New ${group.toLowerCase()} expense..." class="inline-input">
                <button class="add-btn" onclick="app.addCategoryGrouped('expense_kind','${group}')"><i data-lucide="plus"></i></button></div></div>`;
            });

            // Show ungrouped items if any
            const ungrouped = items.filter(c => !c.group || !groups.includes(c.group));
            if (ungrouped.length > 0) {
                html += `<div class="card category-group-card"><h3>🏷️ Other Expenses</h3><ul class="item-list">`;
                ungrouped.forEach(catObj => {
                    const cat = catObj.name;
                    const safe = cat.replace(/'/g, "\\'");
                    html += `<li class="item-row compact-row"><span>${cat}</span><div class="item-actions">
                    <button class="item-action edit-action" onclick="app.promptEditCategory('expense_kind','${safe}')"><i data-lucide="pencil"></i></button>
                    <button class="item-action" onclick="app.deleteCategory('expense_kind','${safe}')"><i data-lucide="trash-2"></i></button>
                </div></li>`;
                });
                html += `</ul></div>`;
            }
            container.innerHTML = html;

        } else if (tab === 'savings') {
            // Show savings categories grouped by Personal / Shared / Not for Me
            const items = sharedDB.getCategories(this.userId, 'savings');
            const groups = ['Personal', 'Shared', 'Not for Me'];
            const groupIcons = { 'Personal': '👤', 'Shared': '👥', 'Not for Me': '🎁' };
            let html = '';

            groups.forEach(group => {
                const groupItems = items.filter(c => c.group === group);
                html += `<div class="card category-group-card"><h3>${groupIcons[group]} ${group}</h3><ul class="item-list">`;
                groupItems.forEach(catObj => {
                    const cat = catObj.name;
                    const safe = cat.replace(/'/g, "\\'");
                    html += `<li class="item-row compact-row"><span>${cat}</span><div class="item-actions">
                    <button class="item-action edit-action" onclick="app.promptEditCategory('savings','${safe}')"><i data-lucide="pencil"></i></button>
                    <button class="item-action" onclick="app.deleteCategory('savings','${safe}')"><i data-lucide="trash-2"></i></button>
                </div></li>`;
                });
                const safeGroup = group.replace(/'/g, "\\'");
                html += `</ul><div class="add-cat-row"><input type="text" id="add-cat-savings-${group.replace(/\s/g, '')}" placeholder="New ${group.toLowerCase()} savings..." class="inline-input">
                <button class="add-btn" onclick="app.addCategoryGrouped('savings','${safeGroup}')"><i data-lucide="plus"></i></button></div></div>`;
            });

            // Show ungrouped items if any
            const ungrouped = items.filter(c => !c.group || !groups.includes(c.group));
            if (ungrouped.length > 0) {
                html += `<div class="card category-group-card"><h3>🏷️ Other Savings</h3><ul class="item-list">`;
                ungrouped.forEach(catObj => {
                    const cat = catObj.name;
                    const safe = cat.replace(/'/g, "\\'");
                    html += `<li class="item-row compact-row"><span>${cat}</span><div class="item-actions">
                    <button class="item-action edit-action" onclick="app.promptEditCategory('savings','${safe}')"><i data-lucide="pencil"></i></button>
                    <button class="item-action" onclick="app.deleteCategory('savings','${safe}')"><i data-lucide="trash-2"></i></button>
                </div></li>`;
                });
                html += `</ul></div>`;
            }
            container.innerHTML = html;
        }
        lucide.createIcons();
    }

    async addCategory(type) {
        const input = document.getElementById(`add-cat-${type}`);
        const name = input.value.trim();
        if (!name) return;
        const existing = sharedDB.getCategoryNames(this.userId, type);
        if (existing.includes(name)) {
            await CuteModal.alert('Oops! 🎀', 'That category already exists!');
            return;
        }
        sharedDB.addCategory(this.userId, type, name);
        await this.save();
        input.value = '';
        this.renderTxAccountContent(this._currentTxAccountTab || 'income');
        this.showToast('Category added! 🌸');
    }

    async addCategoryGrouped(type, group) {
        const inputId = type === 'savings' ? `add-cat-savings-${group.replace(/\s/g, '')}` : `add-cat-${type}-${group}`;
        const input = document.getElementById(inputId);
        const name = input.value.trim();
        if (!name) return;
        const existing = sharedDB.getCategoryNames(this.userId, type);
        if (existing.includes(name)) {
            await CuteModal.alert('Oops! 🎀', 'That category already exists!');
            return;
        }
        sharedDB.addCategory(this.userId, type, name, group);
        await this.save();
        input.value = '';
        this.renderTxAccountContent(this._currentTxAccountTab || 'income');
        this.showToast('Category added! 🌸');
    }

    async promptEditCategory(type, oldName) {
        const newName = await CuteModal.prompt('Rename Category ✏️', 'Enter new category name:', oldName);
        if (newName && newName.trim()) {
            sharedDB.renameCategory(this.userId, type, oldName, newName.trim());
            await this.save();
            this.renderTxAccountContent(this._currentTxAccountTab || 'income');
            this.showToast('Category renamed! ✏️');
        }
    }

    async deleteCategory(type, name) {
        const ok = await CuteModal.confirm('Delete Category 🗑️', `Remove "${name}"?`);
        if (ok) {
            sharedDB.deleteCategoryByName(this.userId, type, name);
            await this.save();
            this.renderTxAccountContent(this._currentTxAccountTab || 'income');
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
                    <div class="balance-amount">${fmtPeso(acc.balance)}</div>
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
                        <span>${fmtPeso(b.amount)} / month</span>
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
        const periodEl = document.getElementById('dashboard-period');
        const period = periodEl ? periodEl.value : 'month';
        const currentMonth = now.getMonth();
        const currentYear = now.getFullYear();
        const allTx = this.transactions();
        const budgets = this.budgets();
        const chartView = this._chartView || 'category';

        // Filter transactions by period
        const filteredTx = allTx.filter(tx => {
            if (period === 'month') return tx.year === currentYear && tx.month === currentMonth;
            return tx.year === currentYear;
        });

        const periodLabel = period === 'month' ? 'This Month' : 'This Year';

        // ============ PROGRESS BARS ============
        const progressContainer = document.getElementById('category-progress-container');
        const progressTitle = document.getElementById('progress-title');
        if (progressContainer) {
            progressContainer.innerHTML = '';

            if (chartView === 'category') {
                if (progressTitle) progressTitle.textContent = `Category Breakdown (${periodLabel})`;
                const categorySpending = {};
                filteredTx.forEach(tx => {
                    if (tx.type === 'expense') {
                        if (!categorySpending[tx.category]) categorySpending[tx.category] = 0;
                        categorySpending[tx.category] += tx.amount;
                    }
                });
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
                                <span class="progress-amounts">${fmtPeso(spent)} / ${fmtPeso(b.amount)}</span>
                            </div>
                            <div class="progress-bar-bg">
                                <div class="progress-bar-fill ${isOver ? 'over-budget' : ''}" style="width: ${percent}%"></div>
                            </div>
                        </div>`;
                });
            } else if (chartView === 'fixvar') {
                if (progressTitle) progressTitle.textContent = `Fixed vs Variable (${periodLabel})`;
                let fixedTotal = 0, variableTotal = 0;
                filteredTx.forEach(tx => {
                    if (tx.type === 'expense') {
                        const sub = (tx.subType || tx.note || '').toLowerCase();
                        if (sub.includes('fixed')) fixedTotal += tx.amount;
                        else variableTotal += tx.amount;
                    }
                });
                const total = fixedTotal + variableTotal || 1;
                progressContainer.innerHTML = `
                    <div class="progress-item"><div class="progress-labels"><span class="progress-category">Fixed Expenses</span><span class="progress-amounts">${fmtPeso(fixedTotal)}</span></div>
                    <div class="progress-bar-bg"><div class="progress-bar-fill" style="width: ${(fixedTotal / total) * 100}%; background: #ec407a"></div></div></div>
                    <div class="progress-item"><div class="progress-labels"><span class="progress-category">Variable Expenses</span><span class="progress-amounts">${fmtPeso(variableTotal)}</span></div>
                    <div class="progress-bar-bg"><div class="progress-bar-fill" style="width: ${(variableTotal / total) * 100}%; background: #f472b6"></div></div></div>`;
            } else if (chartView === 'typecomp') {
                if (progressTitle) progressTitle.textContent = `Type Comparison (${periodLabel})`;
                let income = 0, expense = 0, savings = 0, debt = 0;
                filteredTx.forEach(tx => {
                    if (tx.type === 'income') income += tx.amount;
                    else if (tx.type === 'expense') expense += tx.amount;
                    else if (tx.type === 'savings') savings += tx.amount;
                    else if (tx.type === 'debt' || tx.type === 'debt_payment') debt += tx.amount;
                });
                const maxVal = Math.max(income, expense, savings, debt, 1);
                progressContainer.innerHTML = `
                    <div class="progress-item"><div class="progress-labels"><span class="progress-category">💰 Income</span><span class="progress-amounts">${fmtPeso(income)}</span></div>
                    <div class="progress-bar-bg"><div class="progress-bar-fill" style="width: ${(income / maxVal) * 100}%; background: #4ade80"></div></div></div>
                    <div class="progress-item"><div class="progress-labels"><span class="progress-category">💸 Expenses</span><span class="progress-amounts">${fmtPeso(expense)}</span></div>
                    <div class="progress-bar-bg"><div class="progress-bar-fill" style="width: ${(expense / maxVal) * 100}%; background: #ff69b4"></div></div></div>
                    <div class="progress-item"><div class="progress-labels"><span class="progress-category">🐷 Savings</span><span class="progress-amounts">${fmtPeso(savings)}</span></div>
                    <div class="progress-bar-bg"><div class="progress-bar-fill" style="width: ${(savings / maxVal) * 100}%; background: #60a5fa"></div></div></div>
                    <div class="progress-item"><div class="progress-labels"><span class="progress-category">💳 Debt</span><span class="progress-amounts">${fmtPeso(debt)}</span></div>
                    <div class="progress-bar-bg"><div class="progress-bar-fill" style="width: ${(debt / maxVal) * 100}%; background: #c084fc"></div></div></div>`;
            } else if (chartView === 'cashdebt') {
                if (progressTitle) progressTitle.textContent = `Cash vs Debt (${periodLabel})`;
                let cashExpense = 0, debtExpense = 0;
                filteredTx.forEach(tx => {
                    if (tx.type === 'expense') cashExpense += tx.amount;
                    else if (tx.type === 'debt') debtExpense += tx.amount;
                });
                const tot = cashExpense + debtExpense || 1;
                progressContainer.innerHTML = `
                    <div class="progress-item"><div class="progress-labels"><span class="progress-category">💵 Paid in Cash</span><span class="progress-amounts">${fmtPeso(cashExpense)}</span></div>
                    <div class="progress-bar-bg"><div class="progress-bar-fill" style="width: ${(cashExpense / tot) * 100}%; background: #4ade80"></div></div></div>
                    <div class="progress-item"><div class="progress-labels"><span class="progress-category">💳 Recorded as Debt</span><span class="progress-amounts">${fmtPeso(debtExpense)}</span></div>
                    <div class="progress-bar-bg"><div class="progress-bar-fill" style="width: ${(debtExpense / tot) * 100}%; background: #c084fc"></div></div></div>`;
            }
        }

        // ============ PIE CHART ============
        const pieCtx = document.getElementById('monthlyPieChart');
        const chart1Title = document.getElementById('chart1-title');
        if (pieCtx) {
            if (this.charts.monthlyPie) this.charts.monthlyPie.destroy();
            let labels = [], data = [], colors = [];

            if (chartView === 'category') {
                if (chart1Title) chart1Title.textContent = `Expense by Category (${periodLabel})`;
                const catSpend = {};
                filteredTx.forEach(tx => { if (tx.type === 'expense') { catSpend[tx.category] = (catSpend[tx.category] || 0) + tx.amount; } });
                labels = Object.keys(catSpend); data = Object.values(catSpend); colors = PIE_COLORS.slice(0, data.length);
            } else if (chartView === 'fixvar') {
                if (chart1Title) chart1Title.textContent = `Fixed vs Variable (${periodLabel})`;
                let f = 0, v = 0;
                filteredTx.forEach(tx => { if (tx.type === 'expense') { const s = (tx.subType || tx.note || '').toLowerCase(); if (s.includes('fixed')) f += tx.amount; else v += tx.amount; } });
                labels = ['Fixed', 'Variable']; data = [f, v]; colors = ['#ec407a', '#f472b6'];
            } else if (chartView === 'typecomp') {
                if (chart1Title) chart1Title.textContent = `Income vs Expense vs Savings vs Debt (${periodLabel})`;
                let inc = 0, exp = 0, sav = 0, dbt = 0;
                filteredTx.forEach(tx => { if (tx.type === 'income') inc += tx.amount; else if (tx.type === 'expense') exp += tx.amount; else if (tx.type === 'savings') sav += tx.amount; else if (tx.type === 'debt' || tx.type === 'debt_payment') dbt += tx.amount; });
                labels = ['Income', 'Expenses', 'Savings', 'Debt']; data = [inc, exp, sav, dbt]; colors = ['#4ade80', '#ff69b4', '#60a5fa', '#c084fc'];
            } else if (chartView === 'cashdebt') {
                if (chart1Title) chart1Title.textContent = `Cash vs Debt (${periodLabel})`;
                let cash = 0, debt = 0;
                filteredTx.forEach(tx => { if (tx.type === 'expense') cash += tx.amount; else if (tx.type === 'debt') debt += tx.amount; });
                labels = ['Paid in Cash', 'As Debt']; data = [cash, debt]; colors = ['#4ade80', '#c084fc'];
            }

            if (data.length > 0 && data.some(v => v > 0)) {
                this.charts.monthlyPie = new Chart(pieCtx, {
                    type: 'doughnut',
                    data: { labels, datasets: [{ data, backgroundColor: colors, borderWidth: 0, cutout: '70%' }] },
                    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'right', labels: { font: { family: 'Nunito' } } } } }
                });
            }
        }

        // ============ ANNUAL BAR CHART ============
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

    switchChartView(view) {
        this._chartView = view;
        document.querySelectorAll('.chart-tab').forEach(tab => {
            tab.classList.toggle('active', tab.dataset.view === view);
        });
        this.renderDashboard();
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
   SPARKLE TRAIL — Mouse sparkle effect
================================================ */
function initSparkleTrail() {
    let lastSparkle = 0;
    const sparkleColors = ['#ff69b4', '#ffb6c1', '#ffc0cb', '#f9a8d4', '#fbbf24', '#f472b6', '#ec4899', '#c084fc'];
    const shapes = ['circle', 'star'];

    document.addEventListener('mousemove', (e) => {
        const now = Date.now();
        if (now - lastSparkle < 50) return; // throttle
        lastSparkle = now;

        const sparkle = document.createElement('div');
        const shape = shapes[Math.floor(Math.random() * shapes.length)];
        sparkle.className = 'sparkle' + (shape === 'star' ? ' sparkle-star' : '');
        const size = Math.random() * 10 + 5;
        const color = sparkleColors[Math.floor(Math.random() * sparkleColors.length)];
        sparkle.style.cssText = `
            left: ${e.clientX - size / 2}px;
            top: ${e.clientY - size / 2}px;
            width: ${size}px;
            height: ${size}px;
            background: ${color};
            box-shadow: 0 0 ${size}px ${color}40;
        `;
        document.body.appendChild(sparkle);
        sparkle.addEventListener('animationend', () => sparkle.remove());
    });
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
    initSparkleTrail();
    lucide.createIcons();
    // Always start at login screen
    document.getElementById('login-screen').classList.remove('hidden');
    document.getElementById('app-wrapper').classList.add('hidden');
});
